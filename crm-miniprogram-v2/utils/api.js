// ============ 数据访问层 ============
// 两种模式：
//   USE_MOCK=true  → 内置演示数据（不联网、不鉴权）
//   USE_MOCK=false → 全部走 apiAuth 云函数（云函数内校验 openid 白名单，
//                    客户端不直连数据库，集合权限对客户端关闭）
// 页面只调用本文件，不直接碰 cloud / mock，便于切换数据源。

const config = require('./config');
const mock = require('./mock');
const fmt = require('./format');

const PAGE_SIZE = config.PAGE_SIZE;

function useMock() { return config.USE_MOCK; }

// 无权限跳转防抖标记
let redirecting = false;

// wx.cloud.callFunction 抛异常时，把微信原始错误翻译成能直接行动的原因。
// 之前只抛「网络异常，请稍后重试」，把「云函数没部署」和「代理/环境错误」混在一起，无法排查。
function describeCallError(err) {
  const raw = [err && err.errMsg, err && err.message, err && err.errCode, err && err.code]
    .filter((v) => v !== undefined && v !== null && v !== '')
    .join(' | ');
  const s = String(raw);
  // 云函数存在且已被调度，但进程异常退出（如 wx-server-sdk 云端依赖未装、顶层初始化崩溃）
  if (/FUNCTIONS_EXECUTE_FAIL|-504002|code exit unexpected|exit unexpected|functions execute fail/i.test(s)) {
    return '云函数 apiAuth 执行时异常退出（多为云端依赖未安装或部署中断），请到云开发控制台查看云函数日志';
  }
  if (/FunctionName|function.*not.*found|不存在|未部署|-501000|cloudfunction/i.test(s)) {
    return '云函数 apiAuth 在云端不存在（未部署或部署失败）';
  }
  if (/env|环境|Env|-501001|invalid.*env/i.test(s)) {
    return '云环境 ID 不正确或云开发未开通';
  }
  if (/timeout|ETIMEDOUT|ESOCKETTIMEDOUT|超时/i.test(s)) {
    return '调用超时，多为网络代理或云函数冷启动超时';
  }
  if (/ECONNREFUSED|ENOTFOUND|ECONNRESET|connect|502|网络|network/i.test(s)) {
    return '网络连接失败，多为开发者工具代理设置异常';
  }
  return raw ? '微信原始错误：' + raw : '微信未返回错误详情';
}

// 统一云函数调用：鉴权失败抛出带 code 的错误，供上层统一处理
async function call(action, params) {
  let res;
  try {
    res = await wx.cloud.callFunction({
      name: 'apiAuth',
      data: Object.assign({ action }, params || {}),
    });
  } catch (err) {
    // 原始错误打到控制台，便于在开发者工具里一眼看到真实原因
    console.error('[apiAuth] callFunction 失败', action, err);
    const e = new Error('网络异常，请稍后重试');
    e.code = 'NETWORK';
    e.raw = err;
    e.detail = describeCallError(err);
    throw e;
  }
  const r = res && res.result;
  if (!r || !r.ok) {
    const e = new Error((r && r.message) || '请求失败');
    e.code = (r && r.code) || 'ERROR';
    if (r && r.openid) e.openid = r.openid;
    // 云端函数已能正常返回（不再是进程崩溃）时，把它的具体 message 透传到诊断页。
    // NO_PERMISSION 用页面自带的 whitelist 指引，不覆盖。
    if (r && r.message && e.code !== 'NO_PERMISSION') e.detail = r.message;
    // 云端 build 标记：诊断页据此确认是否跑到最新部署版本。
    if (r && r.build) e.build = r.build;

    // 未授权：跳转无权限页（带 openid，便于申请加入白名单）。
    // 用全局标记防止多个并发请求重复跳转。
    if (e.code === 'NO_PERMISSION') {
      const app = getApp();
      if (app && app.globalData) {
        app.globalData.authState = 'denied';
        app.globalData.openid = e.openid || '';
      }
      if (!redirecting) {
        redirecting = true;
        const qs = [];
        if (e.openid) qs.push('openid=' + encodeURIComponent(e.openid));
        qs.push('code=' + encodeURIComponent(e.code || 'NO_PERMISSION'));
        if (e.detail) qs.push('detail=' + encodeURIComponent(String(e.detail).slice(0, 160)));
        if (e.build) qs.push('build=' + encodeURIComponent(e.build));
        const url = '/pages/noauth/noauth?' + qs.join('&');
        wx.reLaunch({ url, complete: () => { redirecting = false; } });
      }
    }
    throw e;
  }
  // 兼容两种云函数返回结构：
  // - 业务查询：{ ok: true, data: {...} }
  // - 鉴权类（checkAuth / getMyOpenid）：{ ok: true, openid, role, name }，无 data 包装
  if (r.data !== undefined) return r.data;
  return { openid: r.openid || '', role: r.role || '', name: r.name || '' };
}

function fail(err, fallback) {
  const e = new Error((err && err.message) || fallback || '数据加载失败');
  e.code = err && err.code;
  return e;
}

function slice(list, page) {
  const from = (page - 1) * PAGE_SIZE;
  return list.slice(from, from + PAGE_SIZE);
}

// 取产品首图：优先 image（单图，兼容主系统），否则解析 images（JSON 数组）
function firstImage(p) {
  if (p.image) return String(p.image);
  try {
    const arr = p.images ? JSON.parse(p.images) : [];
    if (Array.isArray(arr) && arr.length) return String(arr[0]);
  } catch (e) { /* images 非法时忽略 */ }
  return '';
}
function decorateProduct(p) {
  p.stockText = (Number(p.stock) || 0).toLocaleString('zh-CN');
  p.priceText = fmt.money(p.price, p.currency);
  // 已定未出 / 剩余库存：云函数返回这两个字段，MOCK 或旧数据缺字段时按 0 明细兜底
  p.reserved = Number(p.reserved) || 0;
  p.remaining = p.remaining === undefined || p.remaining === null
    ? (Number(p.stock) || 0) - p.reserved : Number(p.remaining);
  p.reservedText = p.reserved.toLocaleString('zh-CN');
  p.remainingText = p.remaining.toLocaleString('zh-CN');
  p.low = Number(p.stock_alert) > 0 && p.remaining <= Number(p.stock_alert);
  p.overSold = p.remaining < 0;
  p.thumb = firstImage(p);
  return p;
}
function decorateDoc(d) {
  d.typeName = mock.docTypeName(d.doc_type);
  d.amountText = fmt.money(d.total_amount, d.currency);
  return d;
}

// 询价单：明细可能是 JSON 字符串（云端）或数组（MOCK），统一解析并装饰展示字段。
// 明细字段只有 4 个：品名 name / 单价 price / 装箱数 packing_qty / 备注 note。
// 兼容历史数据（旧结构 name/model/spec/qty/unit/price）：装箱数取 qty，备注取 spec 或 model。
function normalizeInquiryItem(it) {
  if (!it || typeof it !== 'object') return null;
  return {
    name: String(it.name || ''),
    price: Number(it.price) || 0,
    packing_qty: it.packing_qty === undefined || it.packing_qty === null
      ? (Number(it.qty) || 0) : (Number(it.packing_qty) || 0),
    note: it.note === undefined || it.note === null
      ? String(it.spec || it.model || '') : String(it.note),
  };
}
function parseInquiryItems(raw) {
  let arr = [];
  if (Array.isArray(raw)) arr = raw;
  else {
    try {
      const v = raw ? JSON.parse(raw) : [];
      arr = Array.isArray(v) ? v : [];
    } catch (e) { return []; }
  }
  return arr.map(normalizeInquiryItem).filter((it) => it);
}
function decorateInquiry(q) {
  const items = parseInquiryItems(q.items);
  const packingTotal = items.reduce((s, it) => s + (Number(it.packing_qty) || 0), 0);
  // 明细只有单价、没有数量，合计口径改为「单价合计」
  const amount = items.reduce((s, it) => s + (Number(it.price) || 0), 0);
  items.forEach((it) => { it.priceText = fmt.money(it.price, q.currency); });
  q.itemCount = items.length;
  q.packingTotal = packingTotal;
  q.packingTotalText = packingTotal.toLocaleString('zh-CN');
  q.qtyTotal = packingTotal;              // 兼容旧 UI 字段别名
  q.qtyTotalText = q.packingTotalText;
  q.amount = amount;
  q.amountText = fmt.money(amount, q.currency);
  q.statusName = mock.inquiryStatusName(q.status);
  q.itemsPreview = items.slice(0, 3).map((it) => ({
    name: it.name, priceText: it.priceText, packing_qty: it.packing_qty, note: it.note,
  }));
  q.items = items; // 统一为数组，详情页直接用
  return q;
}

// 客户订单按状态分三组：待确认 / 已确认 / 已送货。
// 主系统实际状态为「草稿/已发送/已确认/已完成」，MOCK 里另有「待付款/执行中」，
// 这里按业务语义映射，未知状态统一归入「待确认」，避免订单丢失。
const ORDER_STATUS_GROUPS = {
  pending: ['草稿', '已发送', '待付款', '待确认'],
  confirmed: ['已确认', '执行中'],
  shipped: ['已完成', '已送货', '已发货'],
};
function groupDocuments(docs) {
  const groups = { pending: [], confirmed: [], shipped: [] };
  (docs || []).forEach((d) => {
    const s = String(d.status || '');
    let key = 'pending';
    Object.keys(ORDER_STATUS_GROUPS).forEach((k) => {
      if (ORDER_STATUS_GROUPS[k].indexOf(s) >= 0) key = k;
    });
    groups[key].push(decorateDoc(Object.assign({}, d)));
  });
  return groups;
}

// ---------------- 身份与鉴权 ----------------
// 免鉴权：拿自己的 openid（用于申请加入白名单）
async function getMyOpenid() {
  if (useMock()) return { openid: 'mock-openid', mock: true };
  return call('getMyOpenid');
}

// 校验当前用户是否已授权
async function checkAuth() {
  if (useMock()) return { ok: true, openid: 'mock-openid', role: 'admin', name: '演示用户', mock: true };
  return call('checkAuth');
}

// ---------------- 工作台 ----------------
async function getOverview() {
  if (useMock()) {
    const ov = mock.overview();
    ov.recentDocs = (ov.recentDocs || []).map(decorateDoc);
    return ov;
  }
  try {
    const ov = await call('getOverview');
    ov.recentDocs = (ov.recentDocs || []).map(decorateDoc);
    return ov;
  } catch (err) {
    console.error('[api.getOverview]', err);
    throw fail(err, '工作台数据加载失败');
  }
}

// ---------------- 客户 ----------------
async function listCustomers(opts) {
  const o = opts || {};
  const page = o.page || 1;
  if (useMock()) {
    let list = mock.customers.slice();
    const kw = String(o.kw || '').trim().toLowerCase();
    if (kw) {
      list = list.filter((c) => [c.company_name, c.name_en, c.country, c.contact_person, c.phone]
        .some((v) => String(v || '').toLowerCase().indexOf(kw) >= 0));
    }
    if (o.status) list = list.filter((c) => c.status === o.status);
    const paged = slice(list, page).map((c) => { c.thumb = firstImage(c); return c; });
    return { list: paged, total: list.length, page, pageSize: PAGE_SIZE };
  }
  try {
    const data = await call('listCustomers', { kw: o.kw || '', status: o.status || '', page });
    data.list = (data.list || []).map((c) => {
      c.thumb = firstImage(c); // 兼容 image 单图与 images JSON 数组
      return c;
    });
    // 列表缩略图换链：真机不解析 cloud:// src（与产品列表一致）
    const urlMap = await resolveFileURLs(data.list.map((c) => c.thumb));
    data.list.forEach((c) => { c.thumb = applyURL(c.thumb, urlMap); });
    return data;
  } catch (err) {
    console.error('[api.listCustomers]', err);
    throw fail(err, '客户列表加载失败');
  }
}

async function getCustomer(id) {
  const cid = Number(id);
  if (useMock()) {
    const customer = mock.customers.filter((c) => c.id === cid)[0];
    if (!customer) throw new Error('客户不存在');
    const documents = (mock.documents || []).filter((d) => Number(d.customer_id) === cid);
    return { customer, contacts: mock.contacts[cid] || [], activities: mock.activities[cid] || [], documents };
  }
  try {
    return await call('getCustomer', { id: cid });
  } catch (err) {
    console.error('[api.getCustomer]', err);
    throw fail(err, '客户详情加载失败');
  }
}

// ---------------- 产品 ----------------
async function listProducts(opts) {
  const o = opts || {};
  const page = o.page || 1;
  const cat = Number(o.category) || 0;
  if (useMock()) {
    let list = mock.products.slice();
    const kw = String(o.kw || '').trim().toLowerCase();
    if (kw) {
      list = list.filter((p) => [p.name, p.name_en, p.model, p.hs_code]
        .some((v) => String(v || '').toLowerCase().indexOf(kw) >= 0));
    }
    if (cat) list = list.filter((p) => Number(p.category_id) === cat);
    const paged = slice(list, page).map((p) => {
      const reserved = mockReserved(p.id);
      return decorateProduct(Object.assign({}, p, {
        reserved, remaining: (Number(p.stock) || 0) - reserved,
      }));
    });
    return { list: paged, total: list.length, page, pageSize: PAGE_SIZE };
  }
  try {
    const data = await call('listProducts', { kw: o.kw || '', page, category: cat });
    data.list = (data.list || []).map(decorateProduct);
    // 列表缩略图换链：真机不解析 cloud:// src
    const urlMap = await resolveFileURLs(data.list.map((p) => p.thumb));
    data.list.forEach((p) => { p.thumb = applyURL(p.thumb, urlMap); });
    return data;
  } catch (err) {
    console.error('[api.listProducts]', err);
    throw fail(err, '产品列表加载失败');
  }
}

async function getProduct(id) {
  const pid = Number(id);
  if (useMock()) {
    const product = mock.products.filter((p) => p.id === pid)[0];
    if (!product) throw new Error('产品不存在');
    const reservations = mockReservations.filter((r) => Number(r.product_id) === pid);
    const reserved = reservations.reduce((s, r) => s + (Number(r.qty) || 0), 0);
    return decorateProduct(Object.assign({}, product, {
      reservations, reserved, remaining: (Number(product.stock) || 0) - reserved,
    }));
  }
  try {
    const product = await call('getProduct', { id: pid });
    if (!product) throw new Error('产品不存在');
    return decorateProduct(product);
  } catch (err) {
    console.error('[api.getProduct]', err);
    throw fail(err, '产品详情加载失败');
  }
}

// ---------------- 单据 ----------------
async function listDocuments(opts) {
  const o = opts || {};
  const page = o.page || 1;
  if (useMock()) {
    let list = mock.documents.slice();
    const kw = String(o.kw || '').trim().toLowerCase();
    if (kw) {
      list = list.filter((d) => [d.doc_no, d.title, d.company_name]
        .some((v) => String(v || '').toLowerCase().indexOf(kw) >= 0));
    }
    if (o.type) list = list.filter((d) => d.doc_type === o.type);
    return { list: slice(list, page).map(decorateDoc), total: list.length, page, pageSize: PAGE_SIZE };
  }
  try {
    const data = await call('listDocuments', { kw: o.kw || '', type: o.type || '', page });
    data.list = (data.list || []).map(decorateDoc);
    return data;
  } catch (err) {
    console.error('[api.listDocuments]', err);
    throw fail(err, '单据列表加载失败');
  }
}

async function getDocument(id) {
  const did = Number(id);
  if (useMock()) {
    const document = mock.documents.filter((d) => d.id === did)[0];
    if (!document) throw new Error('单据不存在');
    return { document, items: mock.docItems[did] || [] };
  }
  try {
    const data = await call('getDocument', { id: did });
    if (!data.document) throw new Error('单据不存在');
    return data;
  } catch (err) {
    console.error('[api.getDocument]', err);
    throw fail(err, '单据详情加载失败');
  }
}

// 删除单据：明细随文档一起删除，不影响客户/产品
async function deleteDocument(id) {
  const did = Number(id);
  if (useMock()) {
    const idx = mock.documents.findIndex((d) => Number(d.id) === did);
    if (idx < 0) throw new Error('单据不存在');
    mock.documents.splice(idx, 1);
    return { id: did, removed: 1 };
  }
  try {
    return await call('deleteDocument', { id: did });
  } catch (err) {
    console.error('[api.deleteDocument]', err);
    throw fail(err, '单据删除失败');
  }
}

// 保存单据（新增/编辑）。图片为 fileID 数组（存 images JSON 字符串 + image 首图冗余），金额手动填写。
async function saveDocument(data) {
  const d = data || {};
  let images = Array.isArray(d.images) ? d.images : [];
  images = images.map((v) => String(v || '').trim()).filter((v) => v).slice(0, 9);
  const image = images[0] || '';
  const totalAmount = Number(d.total_amount) || 0;
  const customer = (d.customerName || (d.customer && d.customer.company_name) || '').trim();
  if (!String(d.title || '').trim()) throw new Error('单据标题不能为空');
  if (!Number(d.customer_id)) throw new Error('请绑定客户');

  if (useMock()) {
    const id = d.id ? Number(d.id) : 0;
    const prefixMap = { quotation: 'QT', pi: 'PI', logistics: 'LOG', so: 'SO', ci: 'CI', pl: 'PL', po: 'PO' };
    if (id) {
      const idx = mock.documents.findIndex((x) => Number(x.id) === id);
      if (idx < 0) throw new Error('单据不存在');
      const old = mock.documents[idx];
      mock.documents[idx] = Object.assign({}, old, {
        title: String(d.title).trim(), doc_type: d.doc_type || old.doc_type,
        status: d.status || old.status, customer_id: Number(d.customer_id),
        company_name: customer || old.company_name, currency: d.currency || old.currency,
        issue_date: d.issue_date || old.issue_date, total_amount: totalAmount,
        images: JSON.stringify(images), image,
      });
      mock.docItems[id] = [];
      return { id, updated: true };
    }
    const newId = mock.documents.reduce((m, x) => Math.max(m, Number(x.id) || 0), 3000) + 1;
    const docNo = String(d.doc_no || '').trim() ||
      ((prefixMap[d.doc_type] || 'DOC') + '-' + String(new Date().getFullYear()) + '-' + newId);
    mock.documents.unshift({
      id: newId, doc_no: docNo, doc_type: d.doc_type || 'quotation',
      title: String(d.title).trim(), status: d.status || '草稿',
      customer_id: Number(d.customer_id), company_name: customer,
      currency: d.currency || 'USD', issue_date: d.issue_date || '',
      total_amount: totalAmount, images: JSON.stringify(images), image,
      created_at: '', updated_at: '',
    });
    mock.docItems[newId] = [];
    return { id: newId, updated: false, doc_no: docNo };
  }
  try {
    return await call('saveDocument', {
      id: d.id || 0, title: d.title, doc_no: d.doc_no || '', doc_type: d.doc_type,
      status: d.status, customer_id: Number(d.customer_id),
      company_name: customer, currency: d.currency, issue_date: d.issue_date,
      total_amount: totalAmount, images: JSON.stringify(images), image,
    });
  } catch (err) {
    console.error('[api.saveDocument]', err);
    throw fail(err, '单据保存失败');
  }
}

// ---------------- 询价管理 ----------------
// 列表缩略图：取整单已上传图片的首图（image 冗余字段或 images[0]），统一换链后写 thumb
async function attachThumbs(list) {
  const ids = (list || []).map((q) => firstImage(q));
  const urlMap = await resolveFileURLs(ids);
  (list || []).forEach((q, i) => { q.thumb = urlMap[ids[i]] || ids[i]; });
}

async function listInquiries(opts) {
  const o = opts || {};
  const page = o.page || 1;
  const cat = Number(o.category) || 0;
  const country = String(o.country || '').trim();
  if (useMock()) {
    let list = mock.inquiries.slice();
    const kw = String(o.kw || '').trim().toLowerCase();
    if (kw) {
      list = list.filter((q) => {
        const itemText = (q.items || []).map((it) => [it.name, it.note].join(' ')).join(' ');
        return [q.factory, q.inquiry_no, q.contact, q.remark, itemText]
          .some((v) => String(v || '').toLowerCase().indexOf(kw) >= 0);
      });
    }
    if (cat) list = list.filter((q) => Number(q.category_id) === cat);
    if (country) list = list.filter((q) => q.export_country === country);
    const mockList = slice(list, page).map((q) => decorateInquiry(Object.assign({}, q)));
    await attachThumbs(mockList);
    return {
      list: mockList,
      total: list.length, page, pageSize: PAGE_SIZE,
    };
  }
  try {
    const data = await call('listInquiries', {
      kw: o.kw || '', page, category: cat, country,
    });
    data.list = (data.list || []).map((q) => decorateInquiry(q));
    await attachThumbs(data.list);
    return data;
  } catch (err) {
    console.error('[api.listInquiries]', err);
    throw fail(err, '询价列表加载失败');
  }
}

async function getInquiry(id) {
  const iid = Number(id);
  if (useMock()) {
    const q = mock.inquiries.filter((x) => x.id === iid)[0];
    if (!q) throw new Error('询价单不存在');
    return decorateInquiry(Object.assign({}, q));
  }
  try {
    const q = await call('getInquiry', { id: iid });
    if (!q) throw new Error('询价单不存在');
    return decorateInquiry(q);
  } catch (err) {
    console.error('[api.getInquiry]', err);
    throw fail(err, '询价详情加载失败');
  }
}

// 出口国家选项：MOCK 从客户 + 询价去重；真实走云函数
async function listCountries() {
  if (useMock()) {
    const set = {};
    (mock.customers || []).forEach((c) => { if (c.country) set[c.country] = true; });
    (mock.inquiries || []).forEach((q) => { if (q.export_country) set[q.export_country] = true; });
    return { list: Object.keys(set).sort((a, b) => a.localeCompare(b, 'zh-CN')) };
  }
  try {
    const data = await call('listCountries');
    return { list: data.list || [] };
  } catch (err) {
    console.error('[api.listCountries]', err);
    throw fail(err, '国家列表加载失败');
  }
}

async function saveInquiry(data) {
  const d = data || {};
  if (useMock()) {
    const factory = String(d.factory || '').trim();
    if (!factory) throw new Error('工厂名称不能为空');
    const items = Array.isArray(d.items) ? d.items : parseInquiryItems(d.items);
    if (!items.length) throw new Error('请至少填写一条询价产品');
    const now = new Date().toISOString().slice(0, 16).replace('T', ' ');
    if (d.id) {
      const idx = mock.inquiries.findIndex((q) => q.id === Number(d.id));
      if (idx >= 0) Object.assign(mock.inquiries[idx], d, { id: Number(d.id), updated_at: now });
      return { id: Number(d.id), updated: true };
    }
    const newId = mock.inquiries.reduce((m, q) => Math.max(m, Number(q.id) || 0), 4000) + 1;
    mock.inquiries.unshift(Object.assign({}, d, {
      id: newId, inquiry_no: d.inquiry_no || ('INQ-' + now.slice(0, 10).replace(/-/g, '') + '-' + newId),
      created_at: now, updated_at: now,
    }));
    return { id: newId, updated: false };
  }
  try {
    return await call('saveInquiry', d);
  } catch (err) {
    console.error('[api.saveInquiry]', err);
    throw fail(err, '询价单保存失败');
  }
}

async function deleteInquiry(id) {
  const iid = Number(id);
  if (useMock()) {
    const idx = mock.inquiries.findIndex((q) => Number(q.id) === iid);
    if (idx < 0) throw new Error('询价单不存在');
    mock.inquiries.splice(idx, 1);
    return { id: iid, removed: 1 };
  }
  try {
    return await call('deleteInquiry', { id: iid });
  } catch (err) {
    console.error('[api.deleteInquiry]', err);
    throw fail(err, '询价单删除失败');
  }
}

// ---------------- 写操作（客户/产品，均走 apiAuth 鉴权）----------------
// MOCK 模式：内存写入，刷新后失效；真实模式：云函数校验白名单后写库。
async function saveCustomer(data) {
  const d = data || {};
  if (useMock()) {
    if (!String(d.company_name || '').trim()) throw new Error('公司名称不能为空');
    if (d.id) {
      const idx = mock.customers.findIndex((c) => c.id === Number(d.id));
      if (idx >= 0) Object.assign(mock.customers[idx], d, { id: Number(d.id) });
      return { id: Number(d.id), updated: true };
    }
    const newId = mock.customers.reduce((m, c) => Math.max(m, Number(c.id) || 0), 1000) + 1;
    mock.customers.unshift(Object.assign({}, d, { id: newId, created_at: new Date().toISOString().slice(0, 16).replace('T', ' ') }));
    return { id: newId, updated: false };
  }
  try {
    return await call('saveCustomer', d);
  } catch (err) {
    console.error('[api.saveCustomer]', err);
    throw fail(err, '客户保存失败');
  }
}

async function saveProduct(data) {
  const d = data || {};
  if (useMock()) {
    if (!String(d.name || '').trim()) throw new Error('产品名称不能为空');
    if (d.id) {
      const idx = mock.products.findIndex((p) => p.id === Number(d.id));
      if (idx >= 0) Object.assign(mock.products[idx], d, { id: Number(d.id) });
      return { id: Number(d.id), updated: true };
    }
    const newId = mock.products.reduce((m, p) => Math.max(m, Number(p.id) || 0), 2000) + 1;
    mock.products.unshift(Object.assign({}, d, { id: newId }));
    return { id: newId, updated: false };
  }
  try {
    return await call('saveProduct', d);
  } catch (err) {
    console.error('[api.saveProduct]', err);
    throw fail(err, '产品保存失败');
  }
}

async function deleteProduct(id) {
  const pid = Number(id);
  if (useMock()) {
    const idx = mock.products.findIndex((p) => Number(p.id) === pid);
    if (idx < 0) throw new Error('产品不存在');
    mock.products.splice(idx, 1);
    return { id: pid, removed: 1 };
  }
  try {
    return await call('deleteProduct', { id: pid });
  } catch (err) {
    console.error('[api.deleteProduct]', err);
    throw fail(err, '产品删除失败');
  }
}

// 删除客户：级联清除联系人/跟进，保留单据（见云函数 deleteCustomer）
async function deleteCustomer(id) {
  const cid = Number(id);
  if (useMock()) {
    const idx = mock.customers.findIndex((c) => Number(c.id) === cid);
    if (idx < 0) throw new Error('客户不存在');
    mock.customers.splice(idx, 1);
    return { id: cid, removed: 1, contactsRemoved: 0, activitiesRemoved: 0 };
  }
  try {
    return await call('deleteCustomer', { id: cid });
  } catch (err) {
    console.error('[api.deleteCustomer]', err);
    throw fail(err, '客户删除失败');
  }
}

// 上传图片到云存储，返回 fileID（写入 products.images / customers.images）
// dir 可选：'product-images'（默认）或 'customer-images'，便于区分来源、管理。
async function uploadImage(filePath, dir) {
  if (useMock()) return filePath; // 演示模式直接用本地路径
  if (!wx.cloud || !wx.cloud.uploadFile) throw new Error('云存储不可用');
  const ext = (filePath.match(/\.([a-zA-Z0-9]+)$/) || [])[1] || 'jpg';
  const folder = dir || 'product-images';
  const cloudPath = folder + '/' + Date.now() + '-' + Math.floor(Math.random() * 100000) + '.' + ext;
  try {
    const res = await wx.cloud.uploadFile({ cloudPath, filePath });
    return res.fileID;
  } catch (err) {
    console.error('[api.uploadImage]', err);
    throw fail(err, '图片上传失败');
  }
}

// ---------------- 云存储图片换链 ----------------
// cloud:// fileID 在开发者工具/真机上都可能被 <image> 当成相对路径（拼成
// /__pageframe__/pages/xxx/cloud://...）而一直转圈。显示前统一换成 https。
// 数据库始终只存 fileID，换链结果仅用于本次渲染，不回写。
// 官方"全读情况下直接进行 id 转换"方案的通用化：兼容 env.bucket/path 与 bucket/path
function cloudToHttps(id) {
  const s = String(id || '');
  if (s.indexOf('cloud://') !== 0) return '';
  const body = s.slice(8);
  const slash = body.indexOf('/');
  if (slash < 0) return '';
  const host = body.slice(0, slash);
  const dot = host.indexOf('.');
  const bucket = dot >= 0 ? host.slice(dot + 1) : host;
  const path = body.slice(slash + 1);
  if (!bucket || !path) return '';
  return 'https://' + bucket + '.tcb.qcloud.la/' + path;
}

// 云开发 SDK 下载到本地临时路径：走当前用户身份鉴权，私有权限也能读，
// 且绕开公有读直链 403、downloadFile 合法域名校验与套餐升级限制。
const _downloaded = {};
async function downloadCloudImage(fileID) {
  if (_downloaded[fileID]) return _downloaded[fileID];
  if (!wx.cloud || !wx.cloud.downloadFile) return '';
  try {
    const res = await wx.cloud.downloadFile({ fileID });
    if (res.statusCode === 200 && res.tempFilePath) {
      _downloaded[fileID] = res.tempFilePath;
      return res.tempFilePath;
    }
  } catch (err) {
    console.warn('[api.downloadCloudImage]', err);
  }
  return '';
}

async function resolveFileURLs(ids) {
  const uniq = [];
  (ids || []).forEach((s) => {
    const v = typeof s === 'string' ? s : '';
    if (v.indexOf('cloud://') === 0 && uniq.indexOf(v) < 0) uniq.push(v);
  });
  const map = {};
  if (!uniq.length) return map;
  // 首选：SDK 下载成本地临时路径，最不依赖云端权限配置
  if (!useMock()) {
    await Promise.all(uniq.map(async (v) => {
      const p = await downloadCloudImage(v);
      if (p) map[v] = p;
    }));
  }
  // 次选：官方接口换临时链接（公有读时链接不过期，私有读带签名）
  const pending = uniq.filter((v) => !map[v]);
  if (pending.length && !useMock() && wx.cloud && wx.cloud.getTempFileURL) {
    try {
      // 官方限制：一次最多 50 个
      for (let i = 0; i < pending.length; i += 50) {
        const res = await wx.cloud.getTempFileURL({ fileList: pending.slice(i, i + 50) });
        (res.fileList || []).forEach((f) => {
          if (f.status === 0 && f.tempFileURL) map[f.fileID] = f.tempFileURL;
        });
      }
    } catch (err) {
      console.warn('[api.resolveFileURLs] 接口换链失败，改用公有读直链', err);
    }
  }
  // 末选：公有读直链（仅当文件确为「所有用户可读」时有效）
  uniq.forEach((v) => {
    if (!map[v]) {
      const u = cloudToHttps(v);
      if (u) map[v] = u;
    }
  });
  return map;
}

function applyURL(src, map) {
  return map[src] || src;
}

// ---------------- 产品目录（product_categories）----------------
// 对齐主系统 product_categories 初始 7 项；MOCK 模式下用内存数组供本地验证。
const DEFAULT_CATEGORIES = [
  { id: 1, name: '锁体', sort_order: 1 },
  { id: 2, name: '把手', sort_order: 2 },
  { id: 3, name: '锁芯', sort_order: 3 },
  { id: 4, name: '合页', sort_order: 4 },
  { id: 5, name: '智能锁', sort_order: 5 },
  { id: 6, name: '门吸', sort_order: 6 },
  { id: 7, name: '其他', sort_order: 7 },
];
let mockCategories = DEFAULT_CATEGORIES.map((c) => Object.assign({}, c));

async function listCategories() {
  if (useMock()) return { list: mockCategories.slice(), fallback: false };
  try {
    const data = await call('listCategories');
    return { list: data.list || [], fallback: !!data.fallback };
  } catch (err) {
    console.error('[api.listCategories]', err);
    throw fail(err, '目录加载失败');
  }
}

async function saveCategory(payload) {
  if (useMock()) {
    const name = String((payload && payload.name) || '').trim();
    if (!name) throw new Error('目录名称不能为空');
    const id = Number(payload.id) || 0;
    if (id) {
      const c = mockCategories.filter((x) => x.id === id)[0];
      if (c) c.name = name;
      return { id, updated: true };
    }
    const newId = Math.max(0, ...mockCategories.map((x) => x.id)) + 1;
    mockCategories.push({ id: newId, name, sort_order: mockCategories.length + 1 });
    return { id: newId, updated: false };
  }
  try {
    return await call('saveCategory', payload);
  } catch (err) {
    throw fail(err, '目录保存失败');
  }
}

async function deleteCategory(id) {
  if (useMock()) {
    mockCategories = mockCategories.filter((c) => c.id !== Number(id));
    return { id: Number(id) };
  }
  try {
    return await call('deleteCategory', { id: Number(id) });
  } catch (err) {
    throw fail(err, '目录删除失败');
  }
}

// ---------------- 客户已定未出明细（product_reservations）----------------
// MOCK 模式下用内存数组供本地验证；客户名为自由文本，可随时编辑。
let mockReservations = [];
function mockReserved(productId) {
  return mockReservations
    .filter((r) => Number(r.product_id) === Number(productId))
    .reduce((s, r) => s + (Number(r.qty) || 0), 0);
}

async function saveReservation(data) {
  const d = data || {};
  const productId = Number(d.product_id) || 0;
  if (useMock()) {
    const qty = Number(d.qty) || 0;
    if (!productId) throw new Error('缺少产品 id');
    if (qty <= 0) throw new Error('件数必须大于 0');
    if (d.id) {
      const r = mockReservations.filter((x) => x.id === Number(d.id))[0];
      if (!r) throw new Error('记录不存在');
      r.customer_name = String(d.customer_name || '').trim();
      r.qty = qty;
      return { id: Number(d.id), updated: true };
    }
    const newId = Math.max(0, ...mockReservations.map((x) => x.id)) + 1;
    mockReservations.push({
      id: newId, product_id: productId,
      customer_name: String(d.customer_name || '').trim(), qty,
    });
    return { id: newId, updated: false };
  }
  try {
    return await call('saveReservation', d);
  } catch (err) {
    console.error('[api.saveReservation]', err);
    throw fail(err, '明细保存失败');
  }
}

async function deleteReservation(id) {
  if (useMock()) {
    mockReservations = mockReservations.filter((r) => r.id !== Number(id));
    return { id: Number(id) };
  }
  try {
    return await call('deleteReservation', { id: Number(id) });
  } catch (err) {
    console.error('[api.deleteReservation]', err);
    throw fail(err, '明细删除失败');
  }
}

module.exports = {
  PAGE_SIZE,
  CUSTOMER_STATUS: mock.CUSTOMER_STATUS,
  DOC_TYPES: [
    { key: 'quotation', name: '报价单' }, { key: 'pi', name: '形式发票' },
    { key: 'logistics', name: '物流单' },
  ],
  INQUIRY_STATUS: mock.INQUIRY_STATUS,
  docTypeName: mock.docTypeName,
  inquiryStatusName: mock.inquiryStatusName,
  groupDocuments,
  money: fmt.money,
  qty: fmt.qty,
  getMyOpenid,
  checkAuth,
  getOverview,
  listCustomers,
  getCustomer,
  listProducts,
  getProduct,
  listDocuments,
  getDocument,
  deleteDocument,
  saveDocument,
  listInquiries,
  getInquiry,
  listCountries,
  saveInquiry,
  deleteInquiry,
  saveCustomer,
  saveProduct,
  deleteProduct,
  deleteCustomer,
  uploadImage,
  resolveFileURLs,
  listCategories,
  saveCategory,
  deleteCategory,
  saveReservation,
  deleteReservation,
};

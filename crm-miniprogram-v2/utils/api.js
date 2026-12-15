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

// 统一云函数调用：鉴权失败抛出带 code 的错误，供上层统一处理
async function call(action, params) {
  let res;
  try {
    res = await wx.cloud.callFunction({
      name: 'apiAuth',
      data: Object.assign({ action }, params || {}),
    });
  } catch (err) {
    const e = new Error('网络异常，请稍后重试');
    e.code = 'NETWORK';
    throw e;
  }
  const r = res && res.result;
  if (!r || !r.ok) {
    const e = new Error((r && r.message) || '请求失败');
    e.code = (r && r.code) || 'ERROR';
    if (r && r.openid) e.openid = r.openid;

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
        const url = '/pages/noauth/noauth' + (e.openid ? '?openid=' + encodeURIComponent(e.openid) : '');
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

function decorateProduct(p) {
  p.stockText = (Number(p.stock) || 0).toLocaleString('zh-CN');
  p.priceText = fmt.money(p.price, p.currency);
  p.low = Number(p.stock_alert) > 0 && Number(p.stock) <= Number(p.stock_alert);
  return p;
}
function decorateDoc(d) {
  d.typeName = mock.docTypeName(d.doc_type);
  d.amountText = fmt.money(d.total_amount, d.currency);
  return d;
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
    return { list: slice(list, page), total: list.length, page, pageSize: PAGE_SIZE };
  }
  try {
    return await call('listCustomers', { kw: o.kw || '', status: o.status || '', page });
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
    return { customer, contacts: mock.contacts[cid] || [], activities: mock.activities[cid] || [] };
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
  if (useMock()) {
    let list = mock.products.slice();
    const kw = String(o.kw || '').trim().toLowerCase();
    if (kw) {
      list = list.filter((p) => [p.name, p.name_en, p.model, p.hs_code]
        .some((v) => String(v || '').toLowerCase().indexOf(kw) >= 0));
    }
    return { list: slice(list, page).map(decorateProduct), total: list.length, page, pageSize: PAGE_SIZE };
  }
  try {
    const data = await call('listProducts', { kw: o.kw || '', page });
    data.list = (data.list || []).map(decorateProduct);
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
    return product;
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

// 上传图片到云存储，返回 fileID（写入 products.images）
async function uploadImage(filePath) {
  if (useMock()) return filePath; // 演示模式直接用本地路径
  if (!wx.cloud || !wx.cloud.uploadFile) throw new Error('云存储不可用');
  const ext = (filePath.match(/\.([a-zA-Z0-9]+)$/) || [])[1] || 'jpg';
  const cloudPath = 'product-images/' + Date.now() + '-' + Math.floor(Math.random() * 100000) + '.' + ext;
  try {
    const res = await wx.cloud.uploadFile({ cloudPath, filePath });
    return res.fileID;
  } catch (err) {
    console.error('[api.uploadImage]', err);
    throw fail(err, '图片上传失败');
  }
}

module.exports = {
  PAGE_SIZE,
  CUSTOMER_STATUS: mock.CUSTOMER_STATUS,
  DOC_TYPES: [
    { key: 'quotation', name: '报价单' }, { key: 'pi', name: '形式发票 PI' },
    { key: 'so', name: '销售合同' }, { key: 'ci', name: '商业发票 CI' },
    { key: 'pl', name: '装箱单' }, { key: 'po', name: '采购单' },
  ],
  docTypeName: mock.docTypeName,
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
  saveCustomer,
  saveProduct,
  uploadImage,
};

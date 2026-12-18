// 统一鉴权数据网关
// 设计原则：
//   1. 客户端不再直连数据库（集合权限设为「所有用户不可读写」），所有查询经本云函数。
//   2. 入口强制校验调用者 openid 是否在 whitelist 集合；不在白名单一律拒绝，不返回任何业务数据。
//   3. 云函数用管理员权限查库（不受客户端安全规则限制），因此即使发布上线，
//      非白名单用户也拿不到一条真实数据。
//   4. getMyOpenid 是唯一免鉴权 action：仅返回调用者自己的 openid，用于申请加入白名单，不泄露任何业务数据。
// 延迟到请求内再初始化。原来放在模块顶层时，一旦云端没装好 wx-server-sdk 或
// 环境初始化失败，进程会在模块加载阶段直接 145 退出，exports.main 的 try/catch 兜不住，
// 客户端只看到 -504002 / functions execute fail，拿不到任何具体原因。
// 改为在 main 的 try 内调用后，这类故障会变成结构化错误返回，便于一次定位。

// ===== 云端运行时兼容兜底（关键）=====
// 微信云函数默认 Node 运行时没有 Web Streams 全局（WritableStream / ReadableStream）。
// 间接依赖 sax 2.x 在模块加载时执行 `class SAXStream extends WritableStream`，
// 一旦云端装到该版本，进程启动即崩溃，报 -504002 / 145 / "WritableStream is not defined"。
// 本网关不真正使用流式写入 API，这里补一个最小占位实现，保证任何依赖版本都能加载。
// 放在最顶部、require('wx-server-sdk') 之前执行，确保覆盖整条依赖链。
if (typeof globalThis.WritableStream === 'undefined') {
  globalThis.WritableStream = class WritableStream {
    constructor() {}
    write() { return Promise.resolve(); }
    close() { return Promise.resolve(); }
    abort() { return Promise.resolve(); }
    get locked() { return false; }
    getWriter() {
      return {
        write() { return Promise.resolve(); },
        close() { return Promise.resolve(); },
        abort() { return Promise.resolve(); },
        releaseLock() {},
      };
    }
  };
}
if (typeof globalThis.ReadableStream === 'undefined') {
  globalThis.ReadableStream = class ReadableStream { constructor() {} };
}

const CF_BUILD = '20261218c'; // 版本标记：确认云端是否跑到本版本
let cloud, db, _;
function ensureCloud() {
  if (db) return true;
  cloud = require('wx-server-sdk');
  cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
  db = cloud.database();
  _ = db.command;
  return true;
}

const PAGE_SIZE = 20;
const WHITELIST = 'whitelist';
const RESERVATIONS = 'product_reservations'; // 客户已定未出明细
const INQUIRIES = 'inquiries'; // 询价管理（面向工厂询价，带品类/国家标签）

function pad(n) { return n < 10 ? '0' + n : '' + n; }
function dateStr(d) {
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
}
function monthStart() {
  const d = new Date();
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-01';
}
function daysAfter(n) {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return dateStr(d);
}

// 带上调用者本人的 openid：不泄露任何他人信息，但让客户端一次调用即可在
// 「访问受限」页显示身份标识，不必再单独调一次 getMyOpenid（云函数异常时那次调用也会失败）。
function deny(message, openid) {
  return {
    ok: false,
    code: 'NO_PERMISSION',
    message: message || '无访问权限，请联系管理员',
    openid: openid || '',
  };
}

// 校验白名单。whitelist 集合文档：{ _id: openid, openid, name, role, enabled }
// enabled !== false 才视为有效，方便临时停用某人而不删除记录。
async function checkMember(openid) {
  if (!openid) return null;
  try {
    const res = await db.collection(WHITELIST).doc(openid).get();
    const m = res.data;
    if (m && m.enabled !== false) return m;
    return null;
  } catch (e) {
    return null;
  }
}

// 分页拉全量（云函数端单次上限 100 条）
async function fetchAll(col, where, maxPages) {
  const limit = 100;
  const pages = maxPages || 50;
  const out = [];
  for (let i = 0; i < pages; i++) {
    const res = await col.where(where || {}).skip(i * limit).limit(limit).get();
    const rows = res.data || [];
    out.push.apply(out, rows);
    if (rows.length < limit) break;
  }
  return out;
}

// 汇总「客户已定未出」件数：{ product_id: 合计件数 }
// 集合未建时降级为空（剩余库存 = 总库存），与目录功能的降级策略一致。
async function reservationSummary(where) {
  const map = {};
  try {
    const rows = await fetchAll(db.collection(RESERVATIONS), where || {}, 10);
    rows.forEach((r) => {
      const pid = Number(r.product_id) || 0;
      if (pid) map[pid] = (map[pid] || 0) + (Number(r.qty) || 0);
    });
  } catch (e) {
    console.warn('[apiAuth] reservationSummary:', e && e.message);
  }
  return map;
}

async function attachCustomerNames(list) {
  const rows = list || [];
  const ids = [];
  rows.forEach((r) => { if (r.customer_id && ids.indexOf(Number(r.customer_id)) < 0) ids.push(Number(r.customer_id)); });
  if (!ids.length) return rows;
  try {
    const res = await db.collection('customers').where({ id: _.in(ids) })
      .field({ id: true, company_name: true }).limit(100).get();
    const map = {};
    (res.data || []).forEach((c) => { map[c.id] = c.company_name; });
    rows.forEach((r) => { r.company_name = map[Number(r.customer_id)] || ''; });
  } catch (e) { /* 补名称失败不影响主列表 */ }
  return rows;
}

// ---------------- 业务查询（鉴权通过后执行）----------------
async function getOverview() {
  const ms = monthStart();
  const today = dateStr(new Date());
  const tomorrow = daysAfter(1);

  const [totalCustomers, newCustomersMonth, monthDocs, activities, recentDocs, products] = await Promise.all([
    db.collection('customers').count(),
    db.collection('customers').where({ created_at: _.gte(ms) }).count(),
    fetchAll(db.collection('documents'), { issue_date: _.gte(ms) }),
    fetchAll(db.collection('activities'), { next_follow_date: _.lte(tomorrow) }),
    db.collection('documents').orderBy('id', 'desc').limit(8).get().then((r) => r.data || []),
    fetchAll(db.collection('products'), {}),
  ]);

  let docMonthAmount = 0;
  let docMonth = 0;
  monthDocs.forEach((d) => {
    if (d.status !== '已作废') { docMonthAmount += Number(d.total_amount) || 0; docMonth += 1; }
  });

  let upcoming = activities
    .filter((a) => !!a.next_follow_date && a.archived !== 1)
    .map((a) => { a.overdue = a.next_follow_date < today; return a; })
    .sort((a, b) => String(a.next_follow_date).localeCompare(String(b.next_follow_date)))
    .slice(0, 30);
  upcoming = await attachCustomerNames(upcoming);
  const recent = await attachCustomerNames(recentDocs);

  let lowStock = 0;
  products.forEach((p) => {
    const alert = Number(p.stock_alert) || 0;
    if (alert > 0 && (Number(p.stock) || 0) <= alert) lowStock += 1;
  });

  return {
    today,
    stats: {
      totalCustomers: totalCustomers.total,
      newCustomersMonth: newCustomersMonth.total,
      docMonth,
      docMonthAmount,
      lowStock,
      productCount: products.length,
    },
    upcoming,
    recentDocs: recent,
  };
}

async function listCustomers(o) {
  const page = o.page || 1;
  const kw = String(o.kw || '').trim();
  let where = {};
  if (kw) {
    where = _.or([
      { company_name: db.RegExp({ regexp: kw, options: 'i' }) },
      { name_en: db.RegExp({ regexp: kw, options: 'i' }) },
      { country: db.RegExp({ regexp: kw, options: 'i' }) },
    ]);
  }
  if (o.status) where = _.and([where, { status: o.status }]);
  const col = db.collection('customers');
  const count = await col.where(where).count();
  const res = await col.where(where).orderBy('id', 'desc')
    .skip((page - 1) * PAGE_SIZE).limit(PAGE_SIZE).get();
  return { list: res.data, total: count.total, page, pageSize: PAGE_SIZE };
}

async function getCustomer(id) {
  const cid = Number(id);
  const [c, contacts, activities, docs] = await Promise.all([
    db.collection('customers').where({ id: cid }).limit(1).get(),
    db.collection('contacts').where({ customer_id: cid }).orderBy('is_primary', 'desc').limit(100).get(),
    db.collection('activities').where({ customer_id: cid }).orderBy('activity_date', 'desc').limit(20).get(),
    // 客户详情的订单区：取该客户全部单据（最多 100 条），前端按状态分三组展示
    db.collection('documents').where({ customer_id: cid }).orderBy('id', 'desc').limit(100).get(),
  ]);
  return {
    customer: (c.data || [])[0] || null,
    contacts: contacts.data,
    activities: activities.data,
    documents: docs.data || [],
  };
}

async function listProducts(o) {
  const page = o.page || 1;
  const kw = String(o.kw || '').trim();
  const cat = Number(o.category) || 0;
  const conds = [];
  if (kw) {
    conds.push(_.or([
      { name: db.RegExp({ regexp: kw, options: 'i' }) },
      { name_en: db.RegExp({ regexp: kw, options: 'i' }) },
      { model: db.RegExp({ regexp: kw, options: 'i' }) },
    ]));
  }
  if (cat) conds.push({ category_id: cat });
  let where = {};
  if (conds.length === 1) where = conds[0];
  else if (conds.length > 1) where = _.and(conds);
  const col = db.collection('products');
  const count = await col.where(where).count();
  const res = await col.where(where).orderBy('id', 'desc')
    .skip((page - 1) * PAGE_SIZE).limit(PAGE_SIZE).get();
  // 只汇总本页产品的「客户已定未出」，算出剩余库存
  const ids = res.data.map((p) => Number(p.id)).filter(Boolean);
  const sum = ids.length ? await reservationSummary({ product_id: _.in(ids) }) : {};
  const list = res.data.map((p) => {
    const reserved = sum[Number(p.id)] || 0;
    return Object.assign({}, p, {
      reserved,
      remaining: (Number(p.stock) || 0) - reserved,
    });
  });
  return { list, total: count.total, page, pageSize: PAGE_SIZE };
}

async function getProduct(id) {
  const pid = Number(id);
  const res = await db.collection('products').where({ id: pid }).limit(1).get();
  const p = (res.data || [])[0] || null;
  if (!p) return null;
  // 明细（客户名可编辑）+ 合计
  let reservations = [];
  try {
    reservations = await fetchAll(db.collection(RESERVATIONS), { product_id: pid }, 3);
  } catch (e) { reservations = []; }
  reservations.sort((a, b) => Number(a.id) - Number(b.id));
  const reserved = reservations.reduce((s, r) => s + (Number(r.qty) || 0), 0);
  return Object.assign({}, p, {
    reserved,
    remaining: (Number(p.stock) || 0) - reserved,
    reservations,
  });
}

async function listDocuments(o) {
  const page = o.page || 1;
  const kw = String(o.kw || '').trim();
  let where = {};
  if (kw) {
    where = _.or([
      { doc_no: db.RegExp({ regexp: kw, options: 'i' }) },
      { title: db.RegExp({ regexp: kw, options: 'i' }) },
    ]);
  }
  if (o.type) where = _.and([where, { doc_type: o.type }]);
  const col = db.collection('documents');
  const count = await col.where(where).count();
  const res = await col.where(where).orderBy('id', 'desc')
    .skip((page - 1) * PAGE_SIZE).limit(PAGE_SIZE).get();
  let list = await attachCustomerNames(res.data);
  return { list, total: count.total, page, pageSize: PAGE_SIZE };
}

async function getDocument(id) {
  const did = Number(id);
  const res = await db.collection('documents').where({ id: did }).limit(1).get();
  const document = (res.data || [])[0] || null;
  if (!document) return { document: null, items: [] };
  let items = [];
  try { items = document.items ? JSON.parse(document.items) : []; } catch (e) { items = []; }
  if (!Array.isArray(items)) items = [];
  await attachCustomerNames([document]);
  return { document, items };
}

// 删除单据：按业务 id 删除单条 documents 记录。单据明细存在文档内 items 字段，
// 随文档一起删除，无独立明细集合。客户、产品等关联实体不受影响。
async function deleteDocument(event) {
  const id = Number(event.id) || 0;
  if (!id) return { error: '缺少单据 id' };
  const res = await db.collection('documents').where({ id }).remove();
  return { id, removed: (res.stats && res.stats.removed) || 0 };
}

// 单据可编辑字段白名单。images 为 JSON 数组字符串（云存储 fileID）；image 为首图冗余。
// customer_id 绑定客户，company_name 为冗余存储（列表展示免联表；客户改名不会回填，属预期）。
const DOC_TEXT_FIELDS = ['doc_no', 'doc_type', 'title', 'status', 'company_name',
  'currency', 'issue_date', 'images', 'image'];
const DOC_NUM_FIELDS = ['customer_id', 'total_amount'];
// 单据类型：报价单 / 形式发票 / 物流单（保留旧类型前缀以兼容历史数据）
const DOC_TYPE_PREFIX = {
  quotation: 'QT', pi: 'PI', logistics: 'LOG',
  so: 'SO', ci: 'CI', pl: 'PL', po: 'PO',
};
async function saveDocument(event) {
  const now = new Date();
  const stamp = dateStr(now) + ' ' + pad(now.getHours()) + ':' + pad(now.getMinutes());
  const payload = {};
  DOC_TEXT_FIELDS.forEach((k) => { payload[k] = str(event[k]); });
  DOC_NUM_FIELDS.forEach((k) => { payload[k] = num(event[k]); });
  // 图片：规范化为 fileID 数组（存 JSON 字符串），首图冗余存 image 便于列表缩略图
  let images = [];
  try { images = event.images ? (typeof event.images === 'string' ? JSON.parse(event.images) : event.images) : []; }
  catch (e) { images = []; }
  if (!Array.isArray(images)) images = [];
  images = images.map((v) => str(v)).filter((v) => v).slice(0, 9);
  payload.images = JSON.stringify(images);
  payload.image = images[0] || '';

  if (!payload.title) return { error: '单据标题不能为空' };
  if (!payload.customer_id) return { error: '请绑定客户' };
  if (!payload.doc_type) payload.doc_type = 'quotation';
  if (!payload.status) payload.status = '草稿';
  if (!payload.currency) payload.currency = 'USD';

  const id = event.id ? Number(event.id) : 0;
  if (id) {
    payload.updated_at = stamp;
    await db.collection('documents').where({ id }).update({ data: payload });
    return { id, updated: true };
  }
  const newId = await nextId('documents', 3001);
  payload.id = newId;
  const prefix = DOC_TYPE_PREFIX[payload.doc_type] || 'DOC';
  payload.doc_no = payload.doc_no || (prefix + '-' + dateStr(now).slice(0, 4) + '-' + newId);
  payload.created_at = stamp;
  payload.updated_at = stamp;
  await db.collection('documents').add({ data: payload });
  return { id: newId, updated: false, doc_no: payload.doc_no };
}

// ---------------- 询价管理（inquiries）----------------
// 面向工厂询价：一张询价单含工厂、明细（产品清单）、工厂报价、交期、货币，
// 整单打两个标签——品类 category_id（复用 product_categories）、出口国家 export_country。
// 明细存 JSON 字符串（与 documents.items 一致），字段只有品名/单价/装箱数/备注，读取时再 parse。
// 兼容历史数据（name/model/spec/qty/unit/price）：装箱数取 qty、备注取 spec 或 model，避免旧单明细丢失。
function normalizeInquiryItem(it) {
  if (!it || typeof it !== 'object') return null;
  return {
    name: str(it.name),
    price: num(it.price),
    packing_qty: it.packing_qty === undefined || it.packing_qty === null ? num(it.qty) : num(it.packing_qty),
    note: it.note === undefined || it.note === null ? str(it.spec || it.model) : str(it.note),
  };
}
function parseInquiryItems(raw) {
  try {
    const arr = raw ? (typeof raw === 'string' ? JSON.parse(raw) : raw) : [];
    if (!Array.isArray(arr)) return [];
    return arr.map(normalizeInquiryItem).filter((it) => it);
  } catch (e) { return []; }
}
function decorateInquiry(row) {
  const items = parseInquiryItems(row.items);
  const packingTotal = items.reduce((s, it) => s + (Number(it.packing_qty) || 0), 0);
  // 明细只有单价、没有数量，合计口径改为「单价合计」
  const amount = items.reduce((s, it) => s + (Number(it.price) || 0), 0);
  return Object.assign({}, row, {
    itemCount: items.length,
    packingTotal,
    qtyTotal: packingTotal, // 兼容旧前端字段别名
    amount,
  });
}

async function listInquiries(o) {
  const page = o.page || 1;
  const kw = String(o.kw || '').trim();
  const cat = Number(o.category) || 0;
  const country = String(o.country || '').trim();
  const conds = [];
  if (kw) {
    conds.push(_.or([
      { factory: db.RegExp({ regexp: kw, options: 'i' }) },
      { inquiry_no: db.RegExp({ regexp: kw, options: 'i' }) },
      { contact: db.RegExp({ regexp: kw, options: 'i' }) },
      { remark: db.RegExp({ regexp: kw, options: 'i' }) },
      // items 存 JSON 字符串，正则可命中里面的品名/备注
      { items: db.RegExp({ regexp: kw, options: 'i' }) },
    ]));
  }
  if (cat) conds.push({ category_id: cat });
  if (country) conds.push({ export_country: country });
  let where = {};
  if (conds.length === 1) where = conds[0];
  else if (conds.length > 1) where = _.and(conds);
  const col = db.collection(INQUIRIES);
  const count = await col.where(where).count();
  const res = await col.where(where).orderBy('id', 'desc')
    .skip((page - 1) * PAGE_SIZE).limit(PAGE_SIZE).get();
  const list = (res.data || []).map(decorateInquiry);
  return { list, total: count.total, page, pageSize: PAGE_SIZE };
}

async function getInquiry(id) {
  const iid = Number(id);
  const res = await db.collection(INQUIRIES).where({ id: iid }).limit(1).get();
  const row = (res.data || [])[0] || null;
  if (!row) return null;
  return Object.assign(decorateInquiry(row), { items: parseInquiryItems(row.items) });
}

// 出口国家选项：合并客户表 country（目标市场）与询价单已打的国家标签，去重。
// 客户集合查询失败时降级为仅询价单里已有的国家，不影响主流程。
async function listCountries() {
  const set = {};
  try {
    const res = await fetchAll(db.collection('customers'), {}, 30);
    res.forEach((c) => {
      const v = str(c.country);
      if (v) set[v] = true;
    });
  } catch (e) { console.warn('[apiAuth] listCountries customers:', e && e.message); }
  try {
    const res = await fetchAll(db.collection(INQUIRIES), {}, 30);
    res.forEach((r) => {
      const v = str(r.export_country);
      if (v) set[v] = true;
    });
  } catch (e) { console.warn('[apiAuth] listCountries inquiries:', e && e.message); }
  const countries = Object.keys(set).sort((a, b) => a.localeCompare(b, 'zh-CN'));
  return { list: countries };
}

// ---------------- 写操作（鉴权通过后执行，客户端禁直写）----------------
// 分配下一个业务 id：取当前最大 id + 1，空集合从起始值开始。
async function nextId(colName, start) {
  const base = start || 1;
  try {
    const res = await db.collection(colName).orderBy('id', 'desc').limit(1).get();
    const top = (res.data || [])[0];
    return top && Number(top.id) > 0 ? Number(top.id) + 1 : base;
  } catch (e) {
    return base;
  }
}

function str(v) { return v === undefined || v === null ? '' : String(v).trim(); }
function num(v) { const n = Number(v); return isNaN(n) ? 0 : n; }

// 客户可编辑字段白名单（只写这些，忽略无关字段，防越权篡改）
// images 为 JSON 数组字符串（云存储 fileID），与主系统单图 image 字段共存。
const CUSTOMER_FIELDS = ['company_name', 'name_en', 'country', 'contact_person', 'phone',
  'email', 'status', 'industry', 'source', 'address', 'website', 'fax', 'whatsapp', 'wechat', 'notes',
  'images', 'image'];
async function saveCustomer(event) {
  const now = new Date();
  const stamp = dateStr(now) + ' ' + pad(now.getHours()) + ':' + pad(now.getMinutes());
  const payload = {};
  CUSTOMER_FIELDS.forEach((k) => { payload[k] = str(event[k]); });
  if (!payload.company_name) return { error: '公司名称不能为空' };

  const id = event.id ? Number(event.id) : 0;
  if (id) {
    payload.updated_at = stamp;
    await db.collection('customers').where({ id }).update({ data: payload });
    return { id, updated: true };
  }
  const newId = await nextId('customers', 1001);
  payload.id = newId;
  payload.created_at = stamp;
  payload.updated_at = stamp;
  await db.collection('customers').add({ data: payload });
  return { id: newId, updated: false };
}

// 产品可编辑字段白名单。images 为 JSON 数组字符串，image 为兼容主系统的单图 URL。
const PRODUCT_FIELDS = ['name', 'name_en', 'model', 'hs_code', 'unit', 'currency', 'origin',
  'color', 'notes', 'material', 'finish', 'specs', 'description', 'images', 'image', 'status',
  'moq_unit'];
const PRODUCT_NUM_FIELDS = ['price', 'cost_price', 'stock', 'stock_alert', 'pcs_per_ctn',
  'volume', 'weight', 'ctn_count', 'moq', 'lead_time_days', 'sample_lead_time_days',
  'category_id'];
async function saveProduct(event) {
  const now = new Date();
  const stamp = dateStr(now) + ' ' + pad(now.getHours()) + ':' + pad(now.getMinutes());
  const payload = {};
  PRODUCT_FIELDS.forEach((k) => { payload[k] = str(event[k]); });
  PRODUCT_NUM_FIELDS.forEach((k) => { payload[k] = num(event[k]); });
  if (!payload.name) return { error: '产品名称不能为空' };

  const id = event.id ? Number(event.id) : 0;
  if (id) {
    payload.updated_at = stamp;
    await db.collection('products').where({ id }).update({ data: payload });
    return { id, updated: true };
  }
  const newId = await nextId('products', 2001);
  payload.id = newId;
  payload.created_at = stamp;
  payload.updated_at = stamp;
  await db.collection('products').add({ data: payload });
  return { id: newId, updated: false };
}

// ---------------- 产品目录（product_categories）----------------
// 集合不存在时降级到内置默认目录（对齐主系统 product_categories 初始 7 项），
// 保证列表页顶部始终有目录可显示；建集合后编辑可持久化。
const CATEGORIES = 'product_categories';
const DEFAULT_CATEGORIES = [
  { id: 1, name: '锁体', sort_order: 1 },
  { id: 2, name: '把手', sort_order: 2 },
  { id: 3, name: '锁芯', sort_order: 3 },
  { id: 4, name: '合页', sort_order: 4 },
  { id: 5, name: '智能锁', sort_order: 5 },
  { id: 6, name: '门吸', sort_order: 6 },
  { id: 7, name: '其他', sort_order: 7 },
];

function catStamp() {
  const n = new Date();
  return dateStr(n) + ' ' + pad(n.getHours()) + ':' + pad(n.getMinutes());
}

async function listCategories() {
  try {
    const res = await db.collection(CATEGORIES).orderBy('sort_order', 'asc').limit(100).get();
    const list = (res.data || []).map((c) => ({
      id: Number(c.id), name: str(c.name), sort_order: Number(c.sort_order) || 0,
    })).filter((c) => c.id && c.name).sort((a, b) => a.sort_order - b.sort_order);
    if (list.length) return { list, fallback: false };
  } catch (e) {
    console.warn('[apiAuth] listCategories fallback:', e && e.message);
  }
  return { list: DEFAULT_CATEGORIES.slice(), fallback: true };
}

async function saveCategory(event) {
  const name = str(event.name);
  if (!name) return { error: '目录名称不能为空' };
  const col = db.collection(CATEGORIES);
  const id = Number(event.id) || 0;
  const sortOrder = Number(event.sort_order) || 0;
  const stamp = catStamp();
  if (id) {
    await col.where({ id }).update({ data: { name, sort_order: sortOrder, updated_at: stamp } });
    return { id, updated: true };
  }
  const newId = await nextId(CATEGORIES, 1);
  await col.add({
    data: { id: newId, name, sort_order: sortOrder, parent_id: null, created_at: stamp, updated_at: stamp },
  });
  return { id: newId, updated: false };
}

async function deleteCategory(event) {
  const id = Number(event.id) || 0;
  if (!id) return { error: '缺少目录 id' };
  await db.collection(CATEGORIES).where({ id }).remove();
  // 清理产品上的悬空分类引用，改回未分类
  try {
    await db.collection('products').where({ category_id: id }).update({ data: { category_id: 0 } });
  } catch (e) {
    console.warn('[apiAuth] clear category_id:', e && e.message);
  }
  return { id };
}

// 删除产品：只删 products 记录，不动云存储图片（避免不可逆误删，与主系统行为一致）
async function deleteProduct(event) {
  const id = Number(event.id) || 0;
  if (!id) return { error: '缺少产品 id' };
  const res = await db.collection('products').where({ id }).remove();
  return { id, removed: (res.stats && res.stats.removed) || 0 };
}

// ---------------- 客户已定未出明细（product_reservations）----------------
// 每条 = 某产品被某客户订了 qty 件、尚未出货。客户名是可自由编辑的文本，
// 不关联 customers 集合（内部快速记账用）。
async function saveReservation(event) {
  const productId = Number(event.product_id) || 0;
  if (!productId) return { error: '缺少产品 id' };
  const customerName = str(event.customer_name);
  const qty = num(event.qty);
  if (qty <= 0) return { error: '件数必须大于 0' };
  const now = new Date();
  const stamp = dateStr(now) + ' ' + pad(now.getHours()) + ':' + pad(now.getMinutes());
  const rid = event.id ? Number(event.id) : 0;
  if (rid) {
    await db.collection(RESERVATIONS).where({ id: rid })
      .update({ data: { customer_name: customerName, qty, updated_at: stamp } });
    return { id: rid, updated: true };
  }
  const newId = await nextId(RESERVATIONS, 1);
  await db.collection(RESERVATIONS).add({
    data: { id: newId, product_id: productId, customer_name: customerName, qty, created_at: stamp, updated_at: stamp },
  });
  return { id: newId, updated: false };
}

async function deleteReservation(event) {
  const rid = Number(event.id) || 0;
  if (!rid) return { error: '缺少记录 id' };
  const res = await db.collection(RESERVATIONS).where({ id: rid }).remove();
  return { id: rid, removed: (res.stats && res.stats.removed) || 0 };
}

// 询价单字段白名单。items 为 JSON 字符串（明细：name/price/packing_qty/note）。
// 工厂报价即明细每行的 price（单价），装箱数 packing_qty、备注 note 按行填写；
// 整单金额为「单价合计」由明细汇总，避免冗余字段。
// images 为 JSON 数组字符串（云存储 fileID）；image 为首图冗余，便于列表缩略图。
const INQUIRY_TEXT_FIELDS = ['factory', 'contact', 'export_country', 'currency',
  'lead_time', 'status', 'remark', 'images', 'image'];
const INQUIRY_NUM_FIELDS = ['category_id'];
async function saveInquiry(event) {
  const now = new Date();
  const stamp = dateStr(now) + ' ' + pad(now.getHours()) + ':' + pad(now.getMinutes());
  const payload = {};
  INQUIRY_TEXT_FIELDS.forEach((k) => { payload[k] = str(event[k]); });
  INQUIRY_NUM_FIELDS.forEach((k) => { payload[k] = num(event[k]); });
  // 图片：规范化为 fileID 数组（存 JSON 字符串），首图冗余存 image
  let images = [];
  try { images = event.images ? (typeof event.images === 'string' ? JSON.parse(event.images) : event.images) : []; }
  catch (e) { images = []; }
  if (!Array.isArray(images)) images = [];
  images = images.map((v) => str(v)).filter((v) => v).slice(0, 9);
  payload.images = JSON.stringify(images);
  payload.image = images[0] || '';
  // 明细：规范化后转 JSON 字符串存储，丢弃空行
  let items = [];
  try { items = event.items ? (typeof event.items === 'string' ? JSON.parse(event.items) : event.items) : []; }
  catch (e) { items = []; }
  if (!Array.isArray(items)) items = [];
  items = items.map((it) => ({
    name: str(it.name), price: num(it.price),
    packing_qty: num(it.packing_qty), note: str(it.note),
  })).filter((it) => it.name);
  items = items.slice(0, 50); // 明细行数上限，防止超大 payload
  payload.items = JSON.stringify(items);

  if (!payload.factory) return { error: '工厂名称不能为空' };
  if (!items.length) return { error: '请至少填写一条询价产品' };
  payload.currency = payload.currency || 'USD';
  payload.status = payload.status || 'draft';

  const id = event.id ? Number(event.id) : 0;
  if (id) {
    payload.updated_at = stamp;
    await db.collection(INQUIRIES).where({ id }).update({ data: payload });
    return { id, updated: true };
  }
  const newId = await nextId(INQUIRIES, 4001);
  payload.id = newId;
  payload.inquiry_no = str(event.inquiry_no) || ('INQ-' + dateStr(now).replace(/-/g, '') + '-' + newId);
  payload.created_at = stamp;
  payload.updated_at = stamp;
  await db.collection(INQUIRIES).add({ data: payload });
  return { id: newId, updated: false, inquiry_no: payload.inquiry_no };
}

async function deleteInquiry(event) {
  const id = Number(event.id) || 0;
  if (!id) return { error: '缺少询价单 id' };
  const res = await db.collection(INQUIRIES).where({ id }).remove();
  return { id, removed: (res.stats && res.stats.removed) || 0 };
}

// 删除客户：级联清除依附于客户的联系人 / 跟进记录；
// 单据（documents）作为独立业务凭证保留，避免因删客户误删订单历史。
async function deleteCustomer(event) {
  const id = Number(event.id) || 0;
  if (!id) return { error: '缺少客户 id' };
  const [c, contacts, activities] = await Promise.all([
    db.collection('customers').where({ id }).remove(),
    db.collection('contacts').where({ customer_id: id }).remove(),
    db.collection('activities').where({ customer_id: id }).remove(),
  ]);
  const cnt = (r) => (r && r.stats && r.stats.removed) || 0;
  return {
    id,
    removed: cnt(c),
    contactsRemoved: cnt(contacts),
    activitiesRemoved: cnt(activities),
  };
}

// ---------------- 入口 ----------------
exports.main = async (event) => {
  const action = event && event.action;

  try {
    // 放在 try 内：依赖缺失 / 环境初始化异常会走下面的 catch 返回具体 message
    ensureCloud();
    const wxCtx = cloud.getWXContext();
    const openid = wxCtx.OPENID || '';

    // 唯一免鉴权：拿自己的 openid（不含任何业务数据）
    // build 字段用于确认云端是否跑到本版本（v2.1.15 兼容兜底）。
    if (action === 'getMyOpenid') {
      return { ok: true, openid, build: CF_BUILD };
    }

    const member = await checkMember(openid);
    if (!member) {
      return deny(undefined, openid);
    }

    switch (action) {
      case 'checkAuth':
        return { ok: true, openid, role: member.role || 'member', name: member.name || '' };
      case 'getOverview':
        return { ok: true, data: await getOverview() };
      case 'listCustomers':
        return { ok: true, data: await listCustomers(event) };
      case 'getCustomer':
        return { ok: true, data: await getCustomer(event.id) };
      case 'listProducts':
        return { ok: true, data: await listProducts(event) };
      case 'getProduct':
        return { ok: true, data: await getProduct(event.id) };
      case 'listDocuments':
        return { ok: true, data: await listDocuments(event) };
      case 'getDocument':
        return { ok: true, data: await getDocument(event.id) };
      case 'deleteDocument': {
        const result = await deleteDocument(event);
        if (result.error) return { ok: false, code: 'INVALID', message: result.error };
        return { ok: true, data: result };
      }
      case 'saveDocument': {
        const result = await saveDocument(event);
        if (result.error) return { ok: false, code: 'INVALID', message: result.error };
        return { ok: true, data: result };
      }
      case 'saveCustomer': {
        const result = await saveCustomer(event);
        if (result.error) return { ok: false, code: 'INVALID', message: result.error };
        return { ok: true, data: result };
      }
      case 'saveProduct': {
        const result = await saveProduct(event);
        if (result.error) return { ok: false, code: 'INVALID', message: result.error };
        return { ok: true, data: result };
      }
      case 'listCategories':
        return { ok: true, data: await listCategories() };
      case 'saveCategory': {
        const result = await saveCategory(event);
        if (result.error) return { ok: false, code: 'INVALID', message: result.error };
        return { ok: true, data: result };
      }
      case 'deleteCategory': {
        const result = await deleteCategory(event);
        if (result.error) return { ok: false, code: 'INVALID', message: result.error };
        return { ok: true, data: result };
      }
      case 'deleteProduct': {
        const result = await deleteProduct(event);
        if (result.error) return { ok: false, code: 'INVALID', message: result.error };
        return { ok: true, data: result };
      }
      case 'saveReservation': {
        const result = await saveReservation(event);
        if (result.error) return { ok: false, code: 'INVALID', message: result.error };
        return { ok: true, data: result };
      }
      case 'deleteReservation': {
        const result = await deleteReservation(event);
        if (result.error) return { ok: false, code: 'INVALID', message: result.error };
        return { ok: true, data: result };
      }
      case 'listInquiries':
        return { ok: true, data: await listInquiries(event) };
      case 'getInquiry':
        return { ok: true, data: await getInquiry(event.id) };
      case 'listCountries':
        return { ok: true, data: await listCountries() };
      case 'saveInquiry': {
        const result = await saveInquiry(event);
        if (result.error) return { ok: false, code: 'INVALID', message: result.error };
        return { ok: true, data: result };
      }
      case 'deleteInquiry': {
        const result = await deleteInquiry(event);
        if (result.error) return { ok: false, code: 'INVALID', message: result.error };
        return { ok: true, data: result };
      }
      case 'deleteCustomer': {
        const result = await deleteCustomer(event);
        if (result.error) return { ok: false, code: 'INVALID', message: result.error };
        return { ok: true, data: result };
      }
      default:
        return { ok: false, code: 'BAD_ACTION', message: '未知操作：' + action };
    }
  } catch (err) {
    console.error('[apiAuth]', action, err);
    return {
      ok: false,
      code: 'ERROR',
      build: CF_BUILD,
      message: ((err && err.message) || '服务异常') + '（build ' + CF_BUILD + '）',
    };
  }
};

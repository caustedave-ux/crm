// ============ MOCK 演示数据 ============
// ⚠️ 全部为虚构数据，公司/邮箱/电话均为 example 占位，不含任何真实客户信息。
// 用途：未配置云环境时，让页面有内容可看、可交互。正式上线前关闭 USE_MOCK。

const CUSTOMER_STATUS = ['潜在客户', '报价中', '意向客户', '合作客户'];

// 询价状态：draft 草稿 / sent 已发出 / quoted 已报价 / closed 已关闭
const INQUIRY_STATUS = [
  { key: 'draft', name: '草稿' },
  { key: 'sent', name: '已发出' },
  { key: 'quoted', name: '已报价' },
  { key: 'closed', name: '已关闭' },
];
const INQUIRY_STATUS_NAME = { draft: '草稿', sent: '已发出', quoted: '已报价', closed: '已关闭' };
function inquiryStatusName(key) { return INQUIRY_STATUS_NAME[key] || key || '草稿'; }

const customers = [
  { id: 1001, company_name: '示例贸易有限公司', name_en: 'Demo Trading Co., Ltd.', country: '美国', contact_person: 'John Smith', phone: '138-0000-1001', email: 'sales@example.com', status: '合作客户', industry: '建材', source: '展会', created_at: '2026-11-02 10:20' },
  { id: 1002, company_name: '远航进口有限公司', name_en: 'Ocean Import Ltd.', country: '德国', contact_person: 'Anna Muller', phone: '138-0000-1002', email: 'info@example.org', status: '报价中', industry: '五金', source: 'B2B平台', created_at: '2026-11-15 14:05' },
  { id: 1003, company_name: '星辰环球贸易', name_en: 'Star Global Trade', country: '英国', contact_person: 'David Brown', phone: '138-0000-1003', email: 'contact@example.net', status: '意向客户', industry: '家居', source: '官网咨询', created_at: '2026-12-01 09:30' },
  { id: 1004, company_name: '晨光供应链公司', name_en: 'Sunrise Supply Chain', country: '澳大利亚', contact_person: 'Lucy Wilson', phone: '138-0000-1004', email: 'hello@example.com', status: '潜在客户', industry: '电子', source: '转介绍', created_at: '2026-12-08 16:45' },
  { id: 1005, company_name: '绿洲国际集团', name_en: 'Oasis International', country: '阿联酋', contact_person: 'Ahmed Ali', phone: '138-0000-1005', email: 'trade@example.com', status: '报价中', industry: '建材', source: '展会', created_at: '2026-12-12 11:10' },
];

const contacts = {
  1001: [
    { id: 1, name: 'John Smith', position: '采购经理', phone: '138-0000-1001', email: 'sales@example.com', is_primary: 1 },
    { id: 2, name: 'Mary Smith', position: '财务总监', phone: '138-0000-1001', email: 'finance@example.com', is_primary: 0 },
  ],
  1002: [{ id: 3, name: 'Anna Muller', position: 'CEO', phone: '138-0000-1002', email: 'info@example.org', is_primary: 1 }],
  1003: [{ id: 4, name: 'David Brown', position: '采购主管', phone: '138-0000-1003', email: 'contact@example.net', is_primary: 1 }],
};

const activities = {
  1001: [
    { id: 1, type: '电话', subject: '确认第三季度订单交期', activity_date: '2026-12-10', next_follow_date: '2026-12-16', priority: '高', contact_person: 'John Smith' },
    { id: 2, type: '邮件', subject: '发送 PI 并确认付款方式', activity_date: '2026-12-05', next_follow_date: '2026-12-14', priority: '中', contact_person: 'John Smith' },
  ],
  1002: [{ id: 3, type: 'WhatsApp', subject: '报价单跟进', activity_date: '2026-12-11', next_follow_date: '2026-12-15', priority: '高', contact_person: 'Anna Muller' }],
};

const products = [
  { id: 2001, name: '铝合金门窗型材', name_en: 'Aluminum Window Profile', model: 'AL-6063', hs_code: '7604210000', unit: '吨', price: 2850, currency: 'USD', stock: 120, stock_alert: 20, origin: '中国', color: '银白', notes: '出口标准包装' },
  { id: 2002, name: '不锈钢把手', name_en: 'Stainless Steel Handle', model: 'SS-304', hs_code: '8302420000', unit: '件', price: 3.5, currency: 'USD', stock: 18, stock_alert: 50, origin: '中国', color: '拉丝', notes: '低库存预警' },
  { id: 2003, name: '钢化玻璃面板', name_en: 'Tempered Glass Panel', model: 'TG-12mm', hs_code: '7007190000', unit: '平方米', price: 45, currency: 'USD', stock: 560, stock_alert: 100, origin: '中国', color: '透明', notes: '' },
  { id: 2004, name: '智能门锁', name_en: 'Smart Door Lock', model: 'DL-2026', hs_code: '8301400000', unit: '套', price: 89, currency: 'USD', stock: 0, stock_alert: 30, origin: '中国', color: '黑色', notes: '缺货待补' },
];

const documents = [
  { id: 3001, doc_no: 'QT-2026-0012', doc_type: 'quotation', title: '美国客户门窗型材报价单', status: '已确认', customer_id: 1001, company_name: '示例贸易有限公司', total_amount: 28500, currency: 'USD', issue_date: '2026-12-02' },
  { id: 3002, doc_no: 'PI-2026-0008', doc_type: 'pi', title: '德国客户五金形式发票', status: '待付款', customer_id: 1002, company_name: '远航进口有限公司', total_amount: 8900, currency: 'USD', issue_date: '2026-12-08' },
  { id: 3003, doc_no: 'QT-2026-0013', doc_type: 'quotation', title: '阿联酋建材报价', status: '草稿', customer_id: 1005, company_name: '绿洲国际集团', total_amount: 15600, currency: 'USD', issue_date: '2026-12-12' },
  { id: 3004, doc_no: 'SO-2026-0005', doc_type: 'so', title: '英国客户销售合同', status: '执行中', customer_id: 1003, company_name: '星辰环球贸易', total_amount: 42000, currency: 'USD', issue_date: '2026-11-28' },
];

const docItems = {
  3001: [
    { name: '铝合金门窗型材', model: 'AL-6063', qty: 10, unit: '吨', price: 2850, amount: 28500 },
  ],
  3002: [
    { name: '不锈钢把手', model: 'SS-304', qty: 1000, unit: '件', price: 3.5, amount: 3500 },
    { name: '智能门锁', model: 'DL-2026', qty: 60, unit: '套', price: 89, amount: 5340 },
  ],
};

// 询价单（面向工厂询价，虚构数据）。整单打品类 category_id + 出口国家 export_country 两个标签。
// 工厂报价记在明细每行 price；交期 lead_time、货币 currency 为整单级。
const inquiries = [
  {
    id: 4001, inquiry_no: 'INQ-20261210-4001', factory: '永康五金制造厂', contact: '王经理 138-0000-2001',
    category_id: 1, export_country: '德国', currency: 'USD', lead_time: '25天', status: 'quoted',
    remark: '德国客户门窗项目，需 SGS 报告', created_at: '2026-12-10 09:20', updated_at: '2026-12-12 15:40',
    items: [
      { name: '铝合金门窗型材', model: 'AL-6063', spec: '6063-T5', qty: 1000, unit: '件', price: 2.85 },
      { name: '不锈钢合页', model: 'H-304', spec: '4寸', qty: 500, unit: '件', price: 1.2 },
    ],
  },
  {
    id: 4002, inquiry_no: 'INQ-20261212-4002', factory: '中山智能科技', contact: '李小姐 138-0000-2002',
    category_id: 5, export_country: '美国', currency: 'USD', lead_time: '30天', status: 'sent',
    remark: '智能锁样品单，含裸机报价', created_at: '2026-12-12 11:05', updated_at: '2026-12-12 11:05',
    items: [
      { name: '智能门锁', model: 'DL-2026', spec: '指纹+WiFi', qty: 200, unit: '套', price: 42 },
    ],
  },
  {
    id: 4003, inquiry_no: 'INQ-20261215-4003', factory: '佛山门配有限公司', contact: '陈总 138-0000-2003',
    category_id: 2, export_country: '阿联酋', currency: 'USD', lead_time: '20天', status: 'draft',
    remark: '待补充把手表面处理要求', created_at: '2026-12-15 16:30', updated_at: '2026-12-15 16:30',
    items: [
      { name: '不锈钢把手', model: 'SS-304', spec: '拉丝', qty: 3000, unit: '件', price: 1.9 },
      { name: '门吸', model: 'MS-01', spec: '强磁', qty: 1500, unit: '件', price: 0.8 },
    ],
  },
];

const DOC_TYPE_NAME = {
  quotation: '报价单', pi: '形式发票', logistics: '物流单',
  // 历史类型：兼容旧数据显示，不在新建 picker 中提供
  so: '销售合同', ci: '商业发票', pl: '装箱单', po: '采购单',
};
function docTypeName(key) { return DOC_TYPE_NAME[key] || key; }

function overview() {
  const todayStr = '2026-12-14';
  const upcoming = [];
  Object.keys(activities).forEach((cid) => {
    const c = customers.filter((x) => x.id === Number(cid))[0];
    activities[cid].forEach((a) => {
      if (a.next_follow_date) {
        upcoming.push(Object.assign({}, a, {
          company_name: c ? c.company_name : '',
          overdue: a.next_follow_date < todayStr,
        }));
      }
    });
  });
  upcoming.sort((a, b) => (a.next_follow_date || '').localeCompare(b.next_follow_date || ''));

  const lowStock = products.filter((p) => p.stock_alert > 0 && p.stock <= p.stock_alert).length;
  const recentDocs = documents.slice(0, 5);
  const docMonthAmount = documents
    .filter((d) => d.status !== '已作废' && (d.issue_date || '').startsWith('2026-12'))
    .reduce((s, d) => s + Number(d.total_amount || 0), 0);

  return {
    today: todayStr,
    stats: {
      totalCustomers: customers.length,
      newCustomersMonth: customers.filter((c) => c.created_at.startsWith('2026-12')).length,
      docMonth: documents.filter((d) => (d.issue_date || '').startsWith('2026-12')).length,
      docMonthAmount,
      lowStock,
      productCount: products.length,
    },
    upcoming: upcoming.slice(0, 8),
    recentDocs,
  };
}

module.exports = {
  CUSTOMER_STATUS,
  INQUIRY_STATUS,
  inquiryStatusName,
  inquiries,
  customers,
  contacts,
  activities,
  products,
  documents,
  docItems,
  docTypeName,
  overview,
};

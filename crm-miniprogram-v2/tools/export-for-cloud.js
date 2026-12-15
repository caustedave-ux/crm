// 导出电脑版 SQLite 数据 → 微信云开发可导入的 JSON 文件
// 用法：node tools/export-for-cloud.js [输出目录]
//   默认输出目录：crm-miniprogram-v2/tools/cloud-import/
//
// 产出：5 个 .json 文件（customers/contacts/activities/products/documents）
// 每个文件是一行一个 JSON 对象（JSON Lines），符合云开发控制台「导入 JSON」格式。
//
// 字段映射：对齐数据库/README.md 的集合设计。
// 注意：
//   1. 产品图片字段本地叫 image，云端设计叫 images（JSON 数组）——按约定不同步图片，这里不导出。
//   2. 数据为真实业务数据，导出文件含客户手机号/邮箱，仅用于导入私有云环境，
//      切勿提交到公开仓库（已写入 .gitignore）。
//   3. 日期字段保持原样（YYYY-MM-DD HH:mm:ss），云端统计按 YYYY-MM-DD 字符串比较仍正确。

const fs = require('fs');
const path = require('path');

const DB_PATH = path.resolve(__dirname, '../../data/crm.db');
const OUT_DIR = process.argv[2]
  ? path.resolve(process.argv[2])
  : path.join(__dirname, 'cloud-import');

const { DatabaseSync } = require('node:sqlite');

// 每张表要导出的字段（按云端集合设计裁剪，避免导入无关字段）
const EXPORT_FIELDS = {
  customers: [
    'id', 'company_name', 'name_en', 'country', 'address', 'website', 'source',
    'industry', 'status', 'level', 'notes', 'created_at', 'updated_at',
    'phone', 'fax', 'email', 'whatsapp', 'wechat', 'contact_person', 'contact_phone',
  ],
  contacts: [
    'id', 'customer_id', 'name', 'position', 'department', 'phone', 'mobile',
    'email', 'is_primary', 'notes', 'created_at',
  ],
  activities: [
    'id', 'customer_id', 'type', 'subject', 'content', 'contact_person',
    'activity_date', 'next_follow_date', 'next_follow_notes', 'priority',
    'archived', 'created_at',
  ],
  products: [
    'id', 'name', 'name_en', 'model', 'hs_code', 'unit', 'price', 'currency',
    'origin', 'notes', 'stock', 'stock_alert', 'cost_price', 'color',
    'category_id', 'material', 'moq', 'status', 'specs', 'description',
  ],
  documents: [
    'id', 'doc_no', 'doc_type', 'customer_id', 'title', 'issue_date',
    'valid_until', 'currency', 'status', 'subtotal', 'discount', 'total_amount',
    'items', 'remarks',
  ],
};

function normalizeRow(table, row) {
  const out = {};
  EXPORT_FIELDS[table].forEach((k) => {
    let v = row[k];
    if (v === undefined) v = null;
    // items 字段：本地是 JSON 字符串，云端也是字符串（详情页面 JSON.parse），保持原样
    out[k] = v;
  });
  // 云开发导入需要有 _id 或让系统自动生成；这里不指定，让云端自动生成 _id
  // 业务主键用 id 字段，与查询条件一致
  return out;
}

function main() {
  if (!fs.existsSync(DB_PATH)) {
    console.error('数据库不存在：' + DB_PATH);
    process.exit(1);
  }
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const db = new DatabaseSync(DB_PATH, { readOnly: true });
  const summary = [];

  Object.keys(EXPORT_FIELDS).forEach((table) => {
    const rows = db.prepare('SELECT * FROM ' + table + ' ORDER BY id ASC').all();
    const lines = rows.map((r) => JSON.stringify(normalizeRow(table, r)));
    const file = path.join(OUT_DIR, table + '.json');
    fs.writeFileSync(file, lines.join('\n') + (lines.length ? '\n' : ''), 'utf8');
    summary.push({ table, rows: rows.length, file });
  });

  db.close();

  console.log('导出完成，输出目录：' + OUT_DIR);
  summary.forEach((s) => console.log('  ' + s.table + '.json  ' + s.rows + ' 行'));
  console.log('');
  console.log('下一步：云开发控制台 → 数据库 → 选中集合 → 导入 → 选择对应 JSON 文件');
  console.log('注意：5 个集合都要分别导入；导入格式选 JSON，冲突处理选「Insert」');
}

main();

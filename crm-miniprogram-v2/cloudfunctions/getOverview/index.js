// 云函数：工作台聚合统计
// 口径对齐现有 CRM 的 api.getOverview：
//   - 客户总数 / 本月新增（created_at >= 月初）
//   - 本月单据数 / 金额（issue_date >= 月初，排除已作废）
//   - 低库存预警（stock_alert > 0 且 stock <= stock_alert）
//   - 待跟进（next_follow_date <= 明天，未归档）
//   - 最近单据（按 id 倒序 8 条）
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;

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

// 给含 customer_id 的行补客户名称（云集合无外键，批量回查）
async function attachCustomerNames(list) {
  const rows = list || [];
  const ids = [];
  rows.forEach((r) => { if (r.customer_id && ids.indexOf(r.customer_id) < 0) ids.push(Number(r.customer_id)); });
  if (!ids.length) return rows;
  const res = await db.collection('customers').where({ id: _.in(ids) }).field({ id: true, company_name: true }).limit(100).get();
  const map = {};
  (res.data || []).forEach((c) => { map[c.id] = c.company_name; });
  rows.forEach((r) => { r.company_name = map[Number(r.customer_id)] || ''; });
  return rows;
}

exports.main = async () => {
  try {
    const ms = monthStart();
    const today = dateStr(new Date());
    const tomorrow = daysAfter(1);

    const [totalCustomers, newCustomersMonth, monthDocsRes, upcomingRes, recentDocsRes, productsRes] = await Promise.all([
      db.collection('customers').count(),
      db.collection('customers').where({ created_at: _.gte(ms) }).count(),
      db.collection('documents').where({ issue_date: _.gte(ms) }).limit(1000).get(),
      // 注意：不同基础库/云 SDK 版本对 _.neq('').and(_.lte()) 链式写法支持不一致，
      // 这里用单一 lte 条件查询，空日期和已归档项在下方代码过滤，兼容性最稳。
      db.collection('activities')
        .where({
          next_follow_date: _.lte(tomorrow),
        })
        .orderBy('next_follow_date', 'asc').limit(50).get(),
      db.collection('documents').orderBy('id', 'desc').limit(8).get(),
      db.collection('products').field({ stock: true, stock_alert: true }).limit(1000).get(),
    ]);

    const monthDocs = monthDocsRes.data || [];
    let docMonthAmount = 0;
    monthDocs.forEach((d) => {
      if (d.status !== '已作废') docMonthAmount += Number(d.total_amount) || 0;
    });

    let upcoming = (upcomingRes.data || [])
      .filter((a) => !!a.next_follow_date && a.archived !== 1) // 排除空日期与已归档
      .slice(0, 30)
      .map((a) => {
        a.overdue = a.next_follow_date < today;
        return a;
      });
    upcoming = await attachCustomerNames(upcoming);

    const recentDocs = await attachCustomerNames(recentDocsRes.data || []);

    let lowStock = 0;
    (productsRes.data || []).forEach((p) => {
      const alert = Number(p.stock_alert) || 0;
      if (alert > 0 && (Number(p.stock) || 0) <= alert) lowStock += 1;
    });

    return {
      today,
      stats: {
        totalCustomers: totalCustomers.total,
        newCustomersMonth: newCustomersMonth.total,
        docMonth: monthDocs.length,
        docMonthAmount,
        lowStock,
        productCount: (productsRes.data || []).length,
      },
      upcoming,
      recentDocs,
    };
  } catch (err) {
    console.error('[getOverview]', err);
    return { error: err.message || '统计失败' };
  }
};

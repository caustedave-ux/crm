// ============ 格式化工具 ============
function pad(n) { return n < 10 ? '0' + n : '' + n; }

function today() {
  const d = new Date();
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
}

function monthStart() {
  const d = new Date();
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-01';
}

function daysAfter(n) {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
}

function qty(v) {
  const n = Number(v || 0);
  return n.toLocaleString('zh-CN', { maximumFractionDigits: 2 });
}

// 金额格式化：¥ + 千分位 + 最多 2 位小数
function money(v, currency) {
  const n = Number(v || 0);
  const symbol = currency === 'CNY' ? '¥' : (currency === 'USD' ? '$' : (currency || '') + ' ');
  return symbol + n.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function shortDate(s) {
  if (!s) return '—';
  return String(s).slice(0, 10);
}

function timeText(s) {
  if (!s) return '—';
  return String(s).slice(0, 16);
}

module.exports = { today, monthStart, daysAfter, qty, money, shortDate, timeText };

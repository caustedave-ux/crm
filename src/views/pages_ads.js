'use strict';

const { esc, todayStr } = require('../util');
const { page } = require('./layout');
const { pageHead } = require('./ui');
const { buildReport } = require('../adPerformance');

function pct(value) { return `${(Number(value || 0) * 100).toFixed(1)}%`; }
function rate(value, denominator) { return denominator ? pct(value) : '—'; }
function money(value) { return Number(value || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
function formatDate(value) { return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`; }

function adPerformancePage(ctx) {
  const today = todayStr();
  const defaultFrom = new Date(`${today}T12:00:00`);
  defaultFrom.setDate(defaultFrom.getDate() - 29);
  const from = /^\d{4}-\d{2}-\d{2}$/.test(String(ctx.query.from || '')) ? ctx.query.from : formatDate(defaultFrom);
  const to = /^\d{4}-\d{2}-\d{2}$/.test(String(ctx.query.to || '')) ? ctx.query.to : today;
  const report = buildReport(ctx.user.id, from, to);
  const total = report.totals;
  const effectiveRate = total.total ? total.effective / total.total : null;
  const precisionRate = total.effective ? total.precise / total.effective : null;
  const quoteRate = total.precise ? total.quoted / total.precise : null;
  const winRate = total.quoted ? total.won / total.quoted : null;
  const costSummary = Object.entries(total.spend).map(([currency, amount]) => `${esc(currency)} ${money(amount)} · 有效客户成本 ${total.effective ? esc(currency) + ' ' + money(amount / total.effective) : '暂无有效询盘'}`).join('；') || '尚未导入花费';
  const inbox = (source = '', tab = 'all') => '/ad-inbox?' + esc(new URLSearchParams({mode:'first', from, to, source, tab}).toString());
  const replyCell = (row, source = '') => `<a href="${inbox(source, 'returned')}">${row.returned}</a> / ${row.replied}
    <div class="small text-muted">${row.replied ? pct(row.returned / row.replied) : '—'}</div>`;
  const rows = report.rows.map(row => {
    const spend = Object.entries(row.spend).map(([currency, amount]) => `${esc(currency)} ${money(amount)}`).join('<br>') || '<span class="text-muted">未导入</span>';
    const cost = Object.entries(row.spend).map(([currency, amount]) => row.effective ? `${esc(currency)} ${money(amount / row.effective)}` : `${esc(currency)} —`).join('<br>') || '<span class="text-muted">—</span>';
    return `<tr>
      <td><strong>${esc(row.display_name || row.source_id)}</strong><div class="small text-muted">ID ${esc(row.source_id)}</div>${row.campaign_name ? `<div class="small text-muted">${esc(row.campaign_name)}${row.ad_set_name ? ' · ' + esc(row.ad_set_name) : ''}</div>` : ''}</td>
      <td><a href="${inbox(row.source_id)}" title="查看广告询盘">${row.total}</a></td>
      <td>${replyCell(row,row.source_id)}</td><td><a href="${inbox(row.source_id,'effective')}">${row.effective}</a><div class="small text-muted">${rate(row.effective, row.total)}</div></td>
      <td><a href="${inbox(row.source_id,'precise')}">${row.precise}</a><div class="small text-muted">${rate(row.precise, row.effective)}</div></td>
      <td><a href="${inbox(row.source_id,'quoted')}">${row.quoted}</a><div class="small text-muted">${rate(row.quoted, row.precise)}</div></td>
      <td><a href="${inbox(row.source_id,'won')}">${row.won}</a><div class="small text-muted">${rate(row.won, row.quoted)}</div></td>
      <td>${row.bound}<div class="small text-muted">${rate(row.bound, row.effective)}</div></td><td>${spend}</td><td>${cost}</td>
    </tr>`;
  }).join('');
  const cards = [
    ['广告会话', total.total, '所选首触日期内'],
    ['首日再回话', total.returned, `${total.replied ? pct(total.returned / total.replied) : '—'} · 首日已回 ${total.replied} 个会话`],
    ['有效询盘', total.effective, `${effectiveRate === null ? '—' : pct(effectiveRate)} · 有产品意向和采购细节`],
    ['精准客户', total.precise, `${precisionRate === null ? '—' : pct(precisionRate)} · AI 高精准且置信度 ≥82%`],
    ['正式报价', total.quoted, `${quoteRate === null ? '—' : pct(quoteRate)} · 精准客户中的报价转化`],
    ['成交客户', total.won, `${winRate === null ? '—' : pct(winRate)} · 正式报价中的成交转化`],
  ].map(([label, value, note],i) => `<div class="ad-kpi"><span>${label}</span><strong><a href="${inbox('', ['all','returned','effective','precise','quoted','won'][i])}">${value}</a></strong><small>${note}</small></div>`).join('');
  const exportQuery = `?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;
  const exportActions = `<a class="btn btn-sm btn-outline-secondary" href="/ad-performance/export.xlsx${exportQuery}" title="导出当前日期范围的广告效果和花费明细"><i class="bi bi-file-earmark-spreadsheet"></i> 导出统计 XLSX</a>
    <a class="btn btn-sm btn-outline-secondary" href="/ad-performance/export.csv${exportQuery}" title="导出当前日期范围的广告效果统计"><i class="bi bi-filetype-csv"></i> 导出统计 CSV</a>`;
  const content = `${pageHead('广告效果', '按 WhatsApp 首次广告归因统计客户转化与获客成本', exportActions)}
    <link rel="stylesheet" href="/static/css/ad-inbox.css">
    <style>
      .ad-filter{display:flex;align-items:end;gap:10px;flex-wrap:wrap;margin:0 0 16px}.ad-filter .form-label{font-size:12px;color:#c2b8d0;margin-bottom:4px}.ad-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(135px,1fr));gap:10px;margin-bottom:16px}.ad-kpi{border:1px solid #39314b;border-radius:6px;background:#1e1e2e;color:#f5effb;padding:12px;min-width:0}.ad-kpi span,.ad-kpi small{display:block;color:#c2b8d0;font-size:12px}.ad-kpi strong{display:block;font-size:24px;line-height:1.25;margin:5px 0;overflow-wrap:anywhere}.ad-kpi small{line-height:1.45}.ad-spend-form{display:flex;align-items:end;gap:10px;flex-wrap:wrap}.ad-table-wrap{overflow:auto}.ad-table{min-width:1030px}.ad-table th{white-space:nowrap}.ad-defs{font-size:13px;line-height:1.75}.ad-defs p{margin:0}.ad-empty{text-align:center;color:#697586;padding:28px}@media(max-width:900px){.ad-kpis{grid-template-columns:repeat(2,minmax(0,1fr))}}
    </style>
    <form method="get" action="/ad-performance" class="ad-filter" aria-label="筛选广告统计日期">
      <div><label class="form-label" for="adFrom">首触开始日期</label><input class="form-control" id="adFrom" type="date" name="from" value="${esc(from)}" required></div>
      <div><label class="form-label" for="adTo">首触结束日期</label><input class="form-control" id="adTo" type="date" name="to" value="${esc(to)}" required></div>
      <button class="btn btn-primary" type="submit"><i class="bi bi-funnel"></i> 筛选</button>
    </form>
    <div class="ad-kpis">${cards}</div>
    <p class="small text-muted">点击数字查看对应询盘。首日再回话率 = 客户在我方回复后再次来信的会话 ÷ 我方已回复的会话，两者均限首次广告来信起 24 小时内，含自动回复和媒体，未满 24 小时的记录仍会变化。</p>
    <section class="card neo-card mb-3"><div class="card-body py-3"><strong>广告花费与有效客户成本</strong><div class="mt-1">${costSummary}</div><div class="small text-muted mt-1">成本 = 所选首触日期范围内导入的广告花费 ÷ 有效询盘数。不同币种分别计算。</div></div></section>
    <section class="card neo-card mb-3"><div class="card-header"><div class="card-head-row"><h2 class="card-heading">导入 Meta 广告花费</h2><div class="card-actions"><a class="btn btn-sm btn-link" href="/ad-performance/spend.xlsx${exportQuery}">导出日花费 XLSX</a><a class="btn btn-sm btn-link" href="/ad-performance/spend.csv${exportQuery}">导出日花费 CSV</a></div></div></div><div class="card-body">
      <form method="post" action="/ad-performance/import" enctype="multipart/form-data" class="ad-spend-form">
        <input type="hidden" name="from" value="${esc(from)}"><input type="hidden" name="to" value="${esc(to)}">
        <div><label class="form-label" for="adSpendFile">CSV 或 XLSX 文件</label><input class="form-control" id="adSpendFile" type="file" name="file" accept=".csv,.xlsx" required></div>
        <button class="btn btn-outline-primary" type="submit"><i class="bi bi-upload"></i> 导入花费</button>
      </form>
      <div class="small text-muted mt-2">使用 Meta Ads Manager 按天导出的报表。需包含 Ad ID、Reporting starts、Reporting ends、Amount spent。开始与结束日期必须相同，币种可由 Currency 列或金额列表头提供。重复导入同一广告、日期和币种会更新金额。顶部导出统计会包含聊天效果数据，日花费尚未导入时会明确标记。</div>
    </div></section>
    <section class="card neo-card mb-3"><div class="card-header"><div class="card-head-row"><h2 class="card-heading">广告明细</h2><span class="text-muted small">${report.rows.length} 条广告</span></div></div><div class="card-body p-0 ad-table-wrap">
      <table class="table table-hover align-middle mb-0 ad-table"><thead><tr><th>广告</th><th>会话数</th><th>首日再回话 / 已回</th><th>有效询盘</th><th>精准客户</th><th>正式报价</th><th>成交</th><th>客户绑定</th><th>广告花费</th><th>有效客户成本</th></tr></thead>
        <tbody>${rows || '<tr><td colspan="10" class="ad-empty">所选首触日期范围内没有广告会话或已导入花费</td></tr>'}</tbody>
        ${rows ? `<tfoot><tr><th>合计</th><th>${total.total}</th><th>${replyCell(total)}</th><th>${total.effective}<div class="small text-muted">${rate(total.effective, total.total)}</div></th><th>${total.precise}<div class="small text-muted">${rate(total.precise, total.effective)}</div></th><th>${total.quoted}<div class="small text-muted">${rate(total.quoted, total.precise)}</div></th><th>${total.won}<div class="small text-muted">${rate(total.won, total.quoted)}</div></th><th>${total.bound}<div class="small text-muted">${rate(total.bound, total.effective)}</div></th><th>${Object.entries(total.spend).map(([currency, amount]) => `${esc(currency)} ${money(amount)}`).join('<br>') || '—'}</th><th>按币种分开显示</th></tr></tfoot>` : ''}
      </table></div></section>
    <section class="card neo-card"><div class="card-body ad-defs">
      <p><strong>统计口径</strong></p>
      <p>有效询盘需在广告首次触达后 7 天内的客户聊天记录中同时识别到门锁、执手等五金产品、采购意向和至少一项采购细节。</p>
      <p>精准客户取机器人资格库中标记为 high 且置信度不低于 82% 的有效询盘。正式报价以 CRM 报价记录或已发送的报价单为准。成交以成交报价、已确认或已完成的 PI/销售合同/商业发票，或已收款单据为准。</p>
      <p>仅统计有广告 ID 的广告会话，排除普通帖子和群聊。首触筛选沿用 CRM 首次归因日期，首日互动和 7 天有效询盘优先按匹配广告的实际来信时间计算。报价和成交在精准客户中按线索首触之后的记录计算，并要求 WhatsApp 会话绑定 CRM 客户。客户绑定覆盖率用于提示归因数据完整性。</p>
    </div></section>`;
  return page({ title: '广告效果', active: 'ads', user: ctx.user, content, flash: ctx.flash() });
}

module.exports = { adPerformancePage };

'use strict';

const { esc, todayStr, addDays } = require('../util');
const { get } = require('../db');
const { page } = require('./layout');
const { pageHead } = require('./ui');
const { loadLeads } = require('../adPerformance');

const tabs = {
  all: ['全部', () => true],
  pending: ['待回复', l => !!l.waitingSince],
  back: ['再来信待回', l => l.waitingSince && l.answered],
  unbound: ['有效待绑定', l => !l.restricted && l.effective && !l.bound],
  review: ['待核价', l => !l.restricted && l.effective && l.owned_id && !l.quoted && !l.won],
  returned: ['首日再回话', l => l.returned],
  effective: ['有效询盘', l => l.effective],
  precise: ['精准客户', l => l.precision],
  quoted: ['精准已报价', l => l.precision && l.quoted],
  won: ['精准已成交', l => l.precision && l.won],
};
const PAGE_SIZE = 25;
const styles = '<link rel="stylesheet" href="/static/css/ad-inbox.css">';
const scope = (from, to, mode) => new URLSearchParams({ from, to, mode });
const adName = l => l.display_name || l.ad_title || l.ad_source_id || '未回传广告 ID';
const dateTime = t => esc(String(t || '').slice(5,16));
function age(t) {
  const minutes = Math.max(0, Math.floor((Date.now() - Date.parse(t.replace(' ', 'T'))) / 60000));
  if (!Number.isFinite(minutes)) return '';
  if (minutes < 60) return minutes + ' 分钟';
  if (minutes < 1440) return Math.floor(minutes / 60) + ' 小时';
  return Math.floor(minutes / 1440) + ' 天';
}

function adInboxSummary(userId) {
  const today = todayStr();
  const from = addDays(today, -6);
  const leads = loadLeads(userId, from, today, true);
  const links = ['pending','back','unbound','review'].map(key => {
    const [name, match] = tabs[key];
    return `<a href="/ad-inbox?tab=${key}"><span>${name}</span><b>${leads.filter(match).length}</b></a>`;
  }).join('');
  return `${styles}<nav class="aiq-summary mb-3" aria-label="广告询盘">
    <a class="aiq-brand" href="/ad-inbox"><i class="bi bi-whatsapp"></i><span>广告询盘<small>近 7 天有来信 · ${leads.length} 人</small></span></a>
    ${links}<a href="/ad-performance">广告效果 <i class="bi bi-arrow-up-right"></i></a></nav>`;
}

function renderLead(l) {
  const msg = l.lastIn;
  const text = msg?.transcription || msg?.translated || msg?.text || (msg ? ({image:'[图片]',audio:'[语音]',video:'[视频]',document:'[文件]'})[msg.kind] || '[媒体消息]' : '暂无来信内容');
  const different = l.latestId && l.latestId !== l.ad_source_id;
  const name = l.company || l.name || l.phone || '未命名联系人';
  const stage = l.won ? '已成交' : l.quoted ? '已报价' : l.precision ? '精准客户' : l.effective ? '有效询盘' : '待了解';
  const status = l.restricted ? '暂停联系' : l.waitingSince ? '已等 ' + age(l.waitingSince) : msg ? '我方已回' : '暂无消息';
  const action = l.restricted ? '' : `<a class="btn btn-sm btn-outline-primary" href="/whatsapp/session?chat=${l.id}"><i class="bi bi-whatsapp me-1"></i>${l.waitingSince ? '去回复' : l.bound ? '看对话' : '查看并绑定'}</a>
    ${l.owned_id && !l.won ? `<a class="small" href="${l.quoted ? '/customers/' + l.owned_id + '/activities/new' : '/quotes/new?customer_id=' + l.owned_id}">${l.quoted ? '记跟进' : '新建报价'}</a>` : ''}`;
  return `<article class="aiq-row">
    <div><strong dir="auto">${esc(name)}</strong><small>${l.phone && name !== l.phone ? esc(l.phone) + ' · ' : ''}${l.owned_id ? `<a href="/customers/${l.owned_id}">客户档案</a>` : l.bound ? '已绑定' : '未绑定'}</small></div>
    <div><span class="aiq-clip" dir="auto" title="${esc((msg?.text || text).slice(0,500))}">${esc(text.slice(0,200))}</span>
      <small>${dateTime(msg?.ts)}${l.returned ? ' · 首日再回话' : ''}</small></div>
    <div><span class="aiq-clip" title="${esc(l.latestName || adName(l))}">${different ? '最近 · ' : ''}${esc(l.latestName || adName(l))}</span>
      <small>${esc(l.latestId || '无 ID')}${different ? ' · 首次 ' + esc(adName(l)) + ' (' + esc(l.ad_source_id) + ')' : ''}</small></div>
    <div><span class="aiq-status${l.waitingSince ? ' aiq-wait' : ''}">${status}</span><small>${stage}</small></div>
    <div class="aiq-actions">${action}</div>
  </article>`;
}

function adInboxPage(ctx) {
  const q = ctx.query;
  const today = todayStr();
  const mode = q.mode === 'first' ? 'first' : 'recent';
  const recent = mode === 'recent';
  const date = (s, fallback) => /^\d{4}-\d{2}-\d{2}$/.test(s) && addDays(s,0) === s ? s : fallback;
  const from = date(q.from, addDays(today, recent ? -6 : -29));
  const to = date(q.to, today);
  const tab = Object.hasOwn(tabs, q.tab) && !(recent && ['quoted','won'].includes(q.tab)) ? q.tab : 'all';
  const source = String(q.source || '');
  const search = String(q.q || '').trim().slice(0,100);
  const params = scope(from,to,mode);
  if (source) params.set('source',source);
  if (search) params.set('q',search);
  const url = (key, n=1) => `/ad-inbox?${esc(params.toString())}&amp;tab=${key}&amp;page=${n}`;
  const leads = from > to ? [] : loadLeads(ctx.user.id,from,to,recent);
  const sources = new Map();
  for (const l of leads) {
    const id = recent ? l.latestId : l.ad_source_id;
    if (id) sources.set(id, recent ? l.latestName : adName(l));
  }
  if (source && !sources.has(source)) sources.set(source, '当前范围无记录');
  const list = leads.filter(l => (!source || (recent ? l.latestId : l.ad_source_id) === source)
    && (!search || [l.name,l.phone,l.company,l.ad_source_id,adName(l),l.latestId,l.latestName,l.lastIn?.text,l.lastIn?.translated,l.lastIn?.transcription]
      .some(v => v && v.toLowerCase().includes(search.toLowerCase()))));
  const cutoff = Date.now() - 86400000;
  const isFresh = l => Date.parse(l.lastIn?.ts.replace(' ', 'T')) > cutoff;
  const results = list.filter(tabs[tab][1]).sort((a,b) => {
    if (!!a.waitingSince !== !!b.waitingSince) return a.waitingSince ? -1 : 1;
    if (a.waitingSince) return Number(isFresh(b)) - Number(isFresh(a)) || a.waitingSince.localeCompare(b.waitingSince) || a.id - b.id;
    return (b.lastIn?.ts || '').localeCompare(a.lastIn?.ts || '') || b.id - a.id;
  });
  const pages = Math.max(1, Math.ceil(results.length / PAGE_SIZE));
  const current = Math.max(1,Math.min(pages,parseInt(q.page,10) || 1));
  const rows = results.slice((current - 1)*PAGE_SIZE,current*PAGE_SIZE).map(renderLead).join('');
  const online = get('SELECT status FROM wa_accounts WHERE user_id=?',ctx.user.id)?.status === 'online';
  const content = styles + pageHead('广告询盘','Facebook / Meta 广告 · WhatsApp 一对一会话',
    `<a class="btn btn-outline-secondary" href="/ad-performance${recent ? '' : '?from=' + from + '&amp;to=' + to}">广告效果</a>
     <a class="btn btn-primary" href="/whatsapp/session"><i class="bi bi-whatsapp me-1"></i>收件箱</a>`) + `
    <section class="aiq-panel">
    <form class="aiq-filter" method="get" action="/ad-inbox">
      <input type="hidden" name="tab" value="${tab}">
      <label>日期口径<select name="mode" class="form-select"><option value="recent" ${recent?'selected':''}>最近来信</option><option value="first" ${recent?'':'selected'}>广告首触</option></select></label>
      <label>开始日期<input class="form-control" type="date" name="from" value="${from}" required></label>
      <label>结束日期<input class="form-control" type="date" name="to" value="${to}" required></label>
      <label class="aiq-source">${recent?'最近广告':'首次广告'}<select class="form-select" name="source"><option value="">全部广告</option>${[...sources].map(([id,title]) => `<option value="${esc(id)}" ${source===id?'selected':''}>${esc(title)} · ${esc(id)}</option>`).join('')}</select></label>
      <label class="aiq-source">搜索<input name="q" class="form-control" value="${esc(search)}" maxlength="100" placeholder="姓名、号码、广告、来信"></label>
      <button class="btn btn-primary">筛选</button><a class="btn btn-link" href="/ad-inbox">重置</a>
    </form>
    <nav class="aiq-tabs" aria-label="筛选询盘">${Object.entries(tabs).filter(([k]) => !recent || !['quoted','won'].includes(k)).map(([k,[label,pred]]) => `<a href="${url(k)}" ${tab===k?'aria-current="page"':''}>${label} <b>${list.filter(pred).length}</b></a>`).join('')}</nav>
    <div class="aiq-note">${online ? '' : '<a href="/settings">WhatsApp 未连接</a> · 仅显示已同步记录。'}${recent?'按最后来信日期筛选，同号合并，隐藏黑名单、禁联及识别到拒绝的联系人。':'按首次归因日期和广告 ID 统计，暂停联系的会话仅供复盘。'}近 24 小时有来信的待回复客户优先。等待时间从连续来信的第一条算起，自动回复也算已回。${tab==='review'?'待核价指已绑定本人客户、符合有效询盘规则且尚未查到对应报价的会话。':''}</div>
    <div class="aiq-row aiq-head"><div>联系人</div><div>最近来信</div><div>来源广告</div><div>接待进度</div><div>下一步</div></div>
    ${rows || `<div class="text-center p-5">${from>to?'开始日期不能晚于结束日期':'没有符合条件的询盘'} · <a href="/ad-inbox">查看近 7 天</a></div>`}
    <footer class="aiq-footer">共 ${results.length} 条 · 第 ${current} / ${pages} 页
      ${current>1?`<a href="${url(tab,current-1)}">上一页</a>`:''}${current<pages?`<a href="${url(tab,current+1)}">下一页</a>`:''}
    </footer></section>`;
  return page({title:'广告询盘', active:'ad-inbox', user:ctx.user, content, flash:ctx.flash()});
}

module.exports = { adInboxPage, adInboxSummary };

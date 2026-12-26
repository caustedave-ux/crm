'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { all, get, run, transaction } = require('./db');
const { readAdChats } = require('./adInbox');
const { nowStr } = require('./util');

const STATE_PATH = path.join(__dirname, '..', 'auto-reply', 'state.db');
const PRODUCT_HINTS = [
  'door lock', 'door handle', 'lock body', 'lock cylinder', 'lockset', 'mortise lock', 'smart lock',
  'serrure', 'poignée de porte', 'charnière', 'قفل باب', 'أقفال', 'مقبض باب', 'مقابض الأبواب',
  'groove wheel', 'track wheel', '滑轮', 'hinge', 'door hardware', 'lock hardware', 'handle set', 'cylinder', 'deadbolt', '门锁', '门把手', '锁体', '锁芯', '合页', '五金',
];
const INTENT_RE = /\b(price|pricing|quote|quotation|buy|purchase|supplier|manufacturer|catalog(?:ue)?|sample|available|order|cost|offer|product|products|interested|need|looking for)\b|\b(prix|devis|acheter|commande|tarif|cherche|voudrais|besoin)\b|سعر|أسعار|أريد|شراء|عرض سعر|价格|报价|采购|购买|供应商|厂家|目录|样品|下单|产品|想要|需要|询价/i;
const DETAIL_RES = [
  /[0-9٠-٩]+(?:[,.][0-9٠-٩]+)?\s*(?:pièces?\b|boîtes?\b|كرتون|كراتين|قطعة|قطع|箱|个|对)/i,
  /\b\d[\d,.]*\s*(?:pcs?|pieces?|sets?|pairs?|units?|cartons?|containers?|dozens?)\b/i,
  /\b(?:qty|quantity|order|volume|moq)\s*[:=]?\s*\d[\d,.]*/i,
  /\b(?:ship|shipping|deliver|delivery|destination)\s+(?:to\s+)?(?:usa|united states|uk|united kingdom|uae|saudi arabia|australia|canada|germany|france|italy|spain|brazil|mexico|india|pakistan|kenya|nigeria|ghana|south africa|philippines|indonesia|thailand|vietnam|singapore|malaysia|poland|turkey|egypt)\b|\bsend to (?:usa|united states|uk|united kingdom|uae|saudi arabia|australia|canada|germany|france|italy|spain|brazil|mexico|india|pakistan|kenya|nigeria|ghana|south africa|philippines|indonesia|thailand|vietnam|singapore|malaysia|poland|turkey|egypt)\b/i,
  /\b(?:for|in)\s+(?:my\s+)?(?:company|project|hotel|house|building|country|market)\b/i,
  /\b(?:deadline|lead time|delivery time|finish|material|model|size|standard|certificate|certification|imported from China|import from China)\b/i,
  /\b(?:usa|united states|uk|united kingdom|uae|saudi arabia|australia|canada|germany|france|italy|spain|brazil|mexico|india|pakistan|kenya|nigeria|ghana|south africa|philippines|indonesia|thailand|vietnam|singapore|malaysia|poland|turkey|egypt)\b/i,
  /数量|件|套|采购量|起订量|目的地|国家|交期|交货|颜色|材质|型号|尺寸|认证|项目|酒店|公司|从中国进口/i,
];

function dateOnly(value) {
  const s = String(value || '').trim();
  const m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  return m ? `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : '';
}

function parseAmount(value) {
  let text = String(value || '').replace(/[$€£¥￥\s]/g, '');
  if (text.includes(',') && text.includes('.')) text = text.replace(/,/g, '');
  else if (text.includes(',')) {
    const decimal = /,\d{1,2}$/.test(text);
    text = decimal ? text.replace(',', '.').replace(/,/g, '') : text.replace(/,/g, '');
  }
  return Number(text);
}

function qualifiesInquiry(messages, productNames = []) {
  const text = (Array.isArray(messages) ? messages : [messages]).map(x => String(x || '')).join('\n').toLowerCase();
  const product = PRODUCT_HINTS.some(hint => text.includes(hint.toLowerCase())) || productNames.some(name => {
    const n = String(name || '').trim().toLowerCase();
    return n.length >= 3 && text.includes(n);
  });
  const intent = INTENT_RE.test(text);
  const details = DETAIL_RES.some(re => re.test(text));
  return { effective: product && intent && details, product, intent, details };
}

function normalizeSpendRows(rows) {
  const grouped = new Map();
  const errors = [];
  const field = (row, aliases) => {
    for (const alias of aliases) {
      const key = Object.keys(row).find(k => k.trim().toLowerCase() === alias.toLowerCase())
        || Object.keys(row).find(k => k.trim().toLowerCase().startsWith(alias.toLowerCase()));
      if (key && String(row[key] ?? '').trim()) return { key, value: String(row[key]).trim() };
    }
    return { key: '', value: '' };
  };
  (rows || []).forEach((row, index) => {
    const id = field(row, ['Ad ID', '广告 ID', '广告ID', '广告编号', '广告识别码']);
    const start = field(row, ['Reporting starts', '报告开始时间', '报表开始时间', '报告期开始', '报表开始日期', '开始日期', '日期', 'Date']);
    const end = field(row, ['Reporting ends', '报告结束时间', '报表结束时间', '报告期结束', '报表结束日期', '结束日期']);
    const spend = field(row, ['Amount spent (USD)', 'Amount spent', '花费金额', '广告花费', '消耗金额', 'Spend']);
    const currencyCell = field(row, ['Currency', '币种', '货币']);
    const currencyInHeader = spend.key.match(/\(([^)]+)\)/);
    const currency = String(currencyCell.value || (currencyInHeader && currencyInHeader[1]) || 'USD').trim().toUpperCase();
    const date = dateOnly(start.value);
    const endDate = dateOnly(end.value || start.value);
    const amount = parseAmount(spend.value);
    if (!id.value || !/^\d+$/.test(id.value)) errors.push(`第 ${index + 2} 行广告 ID 缺失或无效`);
    else if (!date || !endDate || date !== endDate) errors.push(`第 ${index + 2} 行不是单日花费，请在 Meta 报表中按天导出`);
    else if (!spend.value || !Number.isFinite(amount) || amount < 0) errors.push(`第 ${index + 2} 行花费金额无效`);
    else if (!/^[A-Z]{3}$/.test(currency)) errors.push(`第 ${index + 2} 行币种无效`);
    else {
      const key = [id.value, date, currency].join('|');
      const current = grouped.get(key) || { source_id: id.value, spend_date: date, currency, amount: 0 };
      current.amount += amount;
      grouped.set(key, current);
    }
  });
  return { rows: [...grouped.values()], errors };
}

function readQualifications() {
  if (!fs.existsSync(STATE_PATH)) return new Map();
  let db;
  try {
    db = new DatabaseSync(STATE_PATH, { readOnly: true });
    return new Map(db.prepare('SELECT chat_key, precision, confidence, evidence FROM qualification').all().map(row => [row.chat_key, row]));
  } catch (_) {
    return new Map();
  } finally {
    if (db) db.close();
  }
}

function loadLeads(userId, from, to, recent = false) {
  const chats = readAdChats(userId, from, to, recent);
  if (!chats.length) return [];
  const productNames = all(`SELECT name_en AS name FROM products WHERE COALESCE(name_en,'')<>'' UNION SELECT name FROM products WHERE COALESCE(name,'')<>''`).map(r => String(r.name || '').toLowerCase());
  const qualifications = readQualifications();
  for (const item of chats) {
    item.effective = qualifiesInquiry(item.texts, productNames).effective;
    delete item.texts;
    const q = qualifications.get(`${item.account_id}:${item.jid}`);
    item.precision = item.effective && !!q && String(q.precision).toLowerCase() === 'high' && Number(q.confidence) >= 0.82;
    item.bound = !!item.customer_id;
    item.quoted = false;
    item.won = false;
  }
  const customerIds = [...new Set(chats.map(c => Number(c.customer_id)).filter(Boolean))];
  const quoteDates = new Map();
  const winDates = new Map();
  for (let offset = 0; offset < customerIds.length; offset += 400) {
    const batch = customerIds.slice(offset, offset + 400);
    const marks = batch.map(() => '?').join(',');
    for (const row of all(`SELECT customer_id,quote_date AS date FROM quote_history WHERE user_id=? AND customer_id IN (${marks}) AND status<>'已失效'
        UNION ALL SELECT customer_id,issue_date AS date FROM documents WHERE user_id=? AND customer_id IN (${marks}) AND doc_type='quotation' AND status NOT IN ('草稿','已作废')`, userId, ...batch, userId, ...batch)) {
      const key = Number(row.customer_id);
      if (row.date) quoteDates.set(key, [...(quoteDates.get(key) || []), dateOnly(row.date)]);
    }
    for (const row of all(`SELECT customer_id,issue_date AS date FROM documents WHERE user_id=? AND customer_id IN (${marks})
        AND doc_type IN ('pi','so','ci') AND status IN ('已确认','已完成')
        UNION ALL SELECT d.customer_id,COALESCE(NULLIF(pr.paid_at,''),d.issue_date) AS date FROM documents d JOIN (
          SELECT doc_id,SUM(amount) amount,MAX(paid_at) paid_at FROM payment_records GROUP BY doc_id HAVING SUM(amount)>0
        ) pr ON pr.doc_id=d.id WHERE d.user_id=? AND d.customer_id IN (${marks}) AND d.doc_type IN ('pi','so','ci') AND d.status<>'已作废'
        UNION ALL SELECT q.customer_id,q.quote_date AS date FROM quote_history q WHERE q.user_id=? AND q.customer_id IN (${marks}) AND q.status='已成交'`, userId, ...batch, userId, ...batch, userId, ...batch)) {
      const key = Number(row.customer_id);
      if (row.date) winDates.set(key, [...(winDates.get(key) || []), dateOnly(row.date)]);
    }
  }
  for (const lead of chats) {
    if (!lead.owned_id || (!recent && lead.customer_ad && lead.customer_ad !== lead.ad_source_id)) continue;
    const startDate = dateOnly(lead.ad_first_seen_at);
    lead.quoted = (quoteDates.get(Number(lead.customer_id)) || []).some(date => date && date >= startDate);
    lead.won = lead.quoted && (winDates.get(Number(lead.customer_id)) || []).some(date => date && date >= startDate);
  }

  return chats;
}

function buildReport(userId, from, to) {
  const groups = new Map();
  for (const chat of loadLeads(userId, from, to)) {
    if (!groups.has(chat.ad_source_id)) groups.set(chat.ad_source_id, { source_id: chat.ad_source_id, display_name: chat.display_name || chat.ad_title || chat.ad_source_id, campaign_name: chat.campaign_name || '', ad_set_name: chat.ad_set_name || '', leads: [] });
    groups.get(chat.ad_source_id).leads.push(chat);
  }

  const spend = all('SELECT source_id,spend_date,currency,amount FROM wa_ad_spend WHERE user_id=? AND spend_date>=? AND spend_date<=?', userId, from, to);
  for (const row of spend) {
    if (groups.has(row.source_id)) continue;
    const ad = get('SELECT display_name,campaign_name,ad_set_name FROM wa_ad_sources WHERE user_id=? AND source_id=?', userId, row.source_id) || {};
    groups.set(row.source_id, { source_id: row.source_id, display_name: ad.display_name || row.source_id, campaign_name: ad.campaign_name || '', ad_set_name: ad.ad_set_name || '', leads: [] });
  }
  const spendByAd = new Map();
  for (const row of spend) {
    const k = row.source_id;
    const values = spendByAd.get(k) || {};
    values[row.currency] = (values[row.currency] || 0) + Number(row.amount || 0);
    spendByAd.set(k, values);
  }
  const rows = [...groups.values()].map(group => {
    const leads = group.leads;
    const count = pred => leads.filter(pred).length;
    const total = leads.length;
    const effective = count(x => x.effective);
    const precise = count(x => x.precision);
    const replied = count(x => x.replied);
    const returned = count(x => x.returned);
    // 保持原表从精准客户到报价、成交的逐级漏斗。
    const quoted = count(x => x.precision && x.quoted);
    const won = count(x => x.precision && x.won);
    const bound = count(x => x.effective && x.bound);
    const quoteCurrencies = spendByAd.get(group.source_id) || {};
    return { ...group, leads: undefined, total, replied, returned, effective, precise, quoted, won, bound, spend: quoteCurrencies,
      effectiveRate: total ? effective / total : 0, precisionRate: effective ? precise / effective : 0,
      quoteRate: precise ? quoted / precise : 0, winRate: quoted ? won / quoted : 0,
      bindingRate: effective ? bound / effective : 0 };
  }).sort((a, b) => b.total - a.total || a.source_id.localeCompare(b.source_id));

  const totals = rows.reduce((sum, row) => {
    for (const k of ['total', 'replied', 'returned', 'effective', 'precise', 'quoted', 'won', 'bound']) sum[k] += row[k];
    for (const [currency, amount] of Object.entries(row.spend)) sum.spend[currency] = (sum.spend[currency] || 0) + amount;
    return sum;
  }, { total: 0, replied: 0, returned: 0, effective: 0, precise: 0, quoted: 0, won: 0, bound: 0, spend: {} });
  return { rows, totals, from, to };
}

function listSpend(userId, from, to) {
  return all(`SELECT s.spend_date,s.source_id,
      COALESCE(NULLIF(a.display_name,''),(
        SELECT NULLIF(c.ad_title,'') FROM wa_chats c JOIN wa_accounts w ON w.id=c.account_id
        WHERE w.user_id=s.user_id AND c.ad_source_id=s.source_id ORDER BY c.ad_first_seen_at,c.id LIMIT 1
      ),s.source_id) AS ad_name,
      COALESCE(a.campaign_name,'') AS campaign_name,COALESCE(a.ad_set_name,'') AS ad_set_name,
      s.currency,s.amount
    FROM wa_ad_spend s LEFT JOIN wa_ad_sources a ON a.user_id=s.user_id AND a.source_id=s.source_id
    WHERE s.user_id=? AND s.spend_date>=? AND s.spend_date<=?
    ORDER BY s.spend_date,s.source_id,s.currency`, userId, from, to);
}

function importSpend(userId, rows) {
  const parsed = normalizeSpendRows(rows);
  if (parsed.errors.length) return { ...parsed, imported: 0 };
  const timestamp = nowStr();
  transaction(() => {
    for (const row of parsed.rows) run(`INSERT INTO wa_ad_spend(user_id,source_id,spend_date,currency,amount,imported_at)
      VALUES(?,?,?,?,?,?) ON CONFLICT(user_id,source_id,spend_date,currency) DO UPDATE SET amount=excluded.amount,imported_at=excluded.imported_at`,
      userId, row.source_id, row.spend_date, row.currency, row.amount, timestamp);
  });
  return { rows: parsed.rows, errors: [], imported: parsed.rows.length };
}

module.exports = { loadLeads, buildReport, listSpend, importSpend, normalizeSpendRows, qualifiesInquiry, dateOnly, parseAmount };

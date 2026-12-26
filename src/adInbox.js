'use strict';

const { all } = require('./db');
const { contactPhone } = require('./waBlocklist');
const { blockedNumbers } = require('./waSiteLink');
const { isRefusal } = require('../auto-reply/logic');

const DAY = 86400000;
const time = ts => Date.parse(String(ts).replace(' ', 'T'));
const adSql = alias => `(${alias}.ad_source_type='ad' OR ${alias}.ad_ctwa_clid<>''
  OR (COALESCE(${alias}.ad_source_type,'')='' AND ${alias}.ad_source_id<>''))`;

// 使用相同账号内的号码合并 WhatsApp 的 LID 和手机号会话，避免跨地址回复后仍显示待回复。
function keyOf(chat) {
  return chat.account_id + ':' + (contactPhone(chat.jid, chat.phone) || chat.jid);
}

function summarize(chat, messages, names) {
  const first = messages.find(m => !m.from_me && m.is_ad && m.ad_source_id === chat.ad_source_id);
  const start = time(first?.ts || chat.ad_first_seen_at);
  const texts = [];
  let replied = false, returned = false, latestAd, lastIn, waitingSince, restricted = chat.restricted;
  let answered = false;
  for (const m of messages) {
    const elapsed = time(m.ts) - start;
    if (elapsed >= 0 && elapsed < DAY && !(elapsed === 0 && first && m.id < first.id)) {
      if (m.from_me) replied = true;
      else if (replied) returned = true;
    }
    if (m.from_me) {
      if (lastIn) answered = true;
      waitingSince = null;
      continue;
    }
    lastIn = m;
    if (!waitingSince) waitingSince = m.ts;
    if (m.is_ad) latestAd = m;
    if (elapsed >= 0 && elapsed <= 7 * DAY) texts.push(m.text, m.translated, m.transcription);
    if (isRefusal(String(m.text || '').trim().replace(/^please[\s,]+/i, '').replace(/[\s,]+please[.!]?$/i, ''))
        || /^\s*(?:stop|unsubscribe)[.!\s]*$/i.test(m.text)) restricted = true;
  }
  const latestId = latestAd?.ad_source_id || chat.ad_source_id;
  return { ...chat, texts, replied, returned, restricted, lastIn,
    answered, waitingSince: restricted ? null : waitingSince,
    latestId, latestName: names.get(latestId) || latestAd?.ad_title || latestId,
    latestAt: latestAd?.ts || chat.ad_first_seen_at };
}

function readAdChats(userId, from, to, recent = false) {
  const contacts = all(`SELECT c.id,c.account_id,c.jid,c.phone,c.name,c.customer_id,c.ad_source_id,c.ad_title,
      c.ad_first_seen_at,c.last_inbound_at,${adSql('c')} AS is_ad,
      a.display_name,a.campaign_name,a.ad_set_name,
      CASE WHEN cu.user_id=w.user_id THEN cu.company_name END AS company,
      CASE WHEN cu.user_id=w.user_id AND COALESCE(cu.in_pool,0)=0 THEN cu.id END AS owned_id,
      cu.ad_source_id AS customer_ad,
      COALESCE(cu.do_not_contact,0) AS restricted
    FROM wa_chats c JOIN wa_accounts w ON w.id=c.account_id
    LEFT JOIN customers cu ON cu.id=c.customer_id
    LEFT JOIN wa_ad_sources a ON a.user_id=w.user_id AND a.source_id=c.ad_source_id
    WHERE w.user_id=? AND COALESCE(c.is_group,0)=0
    ORDER BY c.ad_first_seen_at,c.id`, userId);
  const byJid = new Map();
  const selected = new Map();
  const within = ts => ts && ts.slice(0, 10) >= from && ts.slice(0, 10) <= to;
  const blocked = blockedNumbers(userId);
  const blockedJids = new Set();
  for (const row of all(`SELECT b.phone,b.jid FROM wa_blocklist b JOIN wa_accounts a
    ON a.id=b.account_id WHERE a.user_id=?`, userId)) {
    blockedJids.add(row.jid);
    if (row.phone) blocked.add(row.phone);
  }
  for (const chat of contacts) {
    const key = keyOf(chat);
    byJid.set(chat.jid, key);
    if (!chat.is_ad || (!recent && (!chat.ad_source_id || !within(chat.ad_first_seen_at)))) continue;
    if (!selected.has(key)) selected.set(key, { chats: [], messages: [] });
    selected.get(key).chats.push(chat);
  }
  if (!selected.size) return [];
  for (const c of contacts) {
    const entry = selected.get(byJid.get(c.jid));
    if (!entry) continue;
    if (c.restricted || blockedJids.has(c.jid) || blocked.has(c.phone) || blocked.has(contactPhone(c.jid, c.phone))) entry.restricted = true;
    if (c.customer_id) entry.bound = c;
    if (within(c.last_inbound_at)) entry.active = true;
  }
  // 限定在所选联系人，按时间和消息序号稳定排序，分批避免 SQLite 参数上限。
  const jids = [...byJid].filter(([,key]) => {
    const group = selected.get(key);
    return group && (!recent || (group.active && !group.restricted));
  }).map(([jid]) => jid);
  for (let i = 0; i < jids.length; i += 400) {
    const ids = jids.slice(i, i + 400);
    const messages = all(`SELECT m.id,m.chat_jid,m.ts,m.from_me,m.text,m.translated,m.transcription,m.kind,
      m.ad_source_id,m.ad_title,${adSql('m')} AS is_ad
      FROM wa_messages m JOIN wa_accounts w ON w.id=m.account_id
      WHERE w.user_id=? AND m.chat_jid IN (${ids.map(() => '?').join(',')}) AND m.ts<>''`, userId,...ids);
    for (const m of messages) selected.get(byJid.get(m.chat_jid)).messages.push(m);
  }
  const names = new Map(all('SELECT source_id,display_name FROM wa_ad_sources WHERE user_id=?', userId)
    .map(a => [a.source_id, a.display_name]));
  const leads = [];
  for (const group of selected.values()) {
    if (recent && (!group.active || group.restricted)) continue;
    group.messages.sort((a,b) => a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : a.id - b.id);
    for (const c of recent ? group.chats.slice(0,1) : group.chats) {
      const chat = { ...c, restricted: !!group.restricted };
      if (recent && !c.customer_id && group.bound) {
        for (const k of ['customer_id','company','owned_id','customer_ad']) chat[k] = group.bound[k];
      }
      const lead = summarize(chat, group.messages, names);
      if (!recent || (!lead.restricted && within(lead.lastIn?.ts))) leads.push(lead);
    }
  }
  return leads;
}

module.exports = { readAdChats, adSql };

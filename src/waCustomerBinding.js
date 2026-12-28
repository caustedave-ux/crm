'use strict';

const { contactJid, contactPhone } = require('./waBlocklist');

const BOUND_REASON = '已绑定客户，机器人不回复、不跟进';
const PINNED_REASON = '已置顶会话，机器人不回复、不跟进';
const BOT_OFF_REASON = '会话已关闭机器人自动回复';

// 传入刚从 CRM 读出的会话。按账号隔离，不能把 @lid 的内部编号当作手机号。
function isCustomerBound(db, chat) {
  if (Number(chat.customer_id) > 0) return true;
  if (Number(chat.is_group)) return false;
  const jid = contactJid(chat.jid);
  const phone = contactPhone(chat.jid, String(chat.phone || '').replace(/[\s()-]/g, ''));
  if (!jid && !phone) return false;
  const rows = db.prepare('SELECT jid,phone FROM wa_chats WHERE account_id=? AND customer_id>0 AND COALESCE(is_group,0)=0')
    .all(chat.account_id);
  return rows.some(row => (jid && jid === contactJid(row.jid)) ||
    (phone && phone === contactPhone(row.jid, String(row.phone || '').replace(/[\s()-]/g, ''))));
}

function isPinnedChat(db, chat) {
  if (!chat) return false;
  if (String(chat.pinned_at || '').trim() || String(chat.wa_pinned_at || '').trim()) return true;
  if (Number(chat.is_group)) return false;
  const jid = contactJid(chat.jid);
  const phone = contactPhone(chat.jid, String(chat.phone || '').replace(/[\s()-]/g, ''));
  const cid = Number(chat.customer_id) || 0;
  if (!jid && !phone && !cid) return false;
  const hasWaPinned = db.prepare('PRAGMA table_info(wa_chats)').all().some(c => c.name === 'wa_pinned_at');
  const pinExpr = hasWaPinned
    ? "(TRIM(COALESCE(pinned_at,''))<>'' OR TRIM(COALESCE(wa_pinned_at,''))<>'')"
    : "TRIM(COALESCE(pinned_at,''))<>''";
  const rows = db.prepare(`SELECT jid,phone,customer_id FROM wa_chats WHERE account_id=? AND COALESCE(is_group,0)=0 AND ${pinExpr}`)
    .all(chat.account_id);
  return rows.some(row => (cid > 0 && Number(row.customer_id) === cid)
    || (jid && jid === contactJid(row.jid))
    || (phone && phone === contactPhone(row.jid, String(row.phone || '').replace(/[\s()-]/g, ''))));
}

function isBotDisabled(db, chat) {
  if (!chat) return false;
  if (chat.bot_enabled !== undefined && chat.bot_enabled !== null && Number(chat.bot_enabled) === 0) return true;
  if (Number(chat.is_group)) return false;
  const hasCol = db.prepare('PRAGMA table_info(wa_chats)').all().some(c => c.name === 'bot_enabled');
  if (!hasCol) return false;
  const jid = contactJid(chat.jid);
  const phone = contactPhone(chat.jid, String(chat.phone || '').replace(/[\s()-]/g, ''));
  if (!jid && !phone) return false;
  const rows = db.prepare('SELECT jid,phone FROM wa_chats WHERE account_id=? AND COALESCE(is_group,0)=0 AND bot_enabled=0')
    .all(chat.account_id);
  return rows.some(row => (jid && jid === contactJid(row.jid)) ||
    (phone && phone === contactPhone(row.jid, String(row.phone || '').replace(/[\s()-]/g, ''))));
}

module.exports = { isCustomerBound, isPinnedChat, isBotDisabled, BOUND_REASON, PINNED_REASON, BOT_OFF_REASON };

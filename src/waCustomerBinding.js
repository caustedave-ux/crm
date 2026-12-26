'use strict';

const { contactJid, contactPhone } = require('./waBlocklist');

const BOUND_REASON = '已绑定客户，机器人不回复、不跟进';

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

module.exports = { isCustomerBound, BOUND_REASON };

'use strict';

const BLOCKED_ERROR = '此联系人已加入 WhatsApp 黑名单，请先解除拉黑';

function contactJid(value) {
  const match = /^(\d+)(?:_\d+)?(?::\d+)?@(s\.whatsapp\.net|c\.us|lid|hosted|hosted\.lid)$/.exec(String(value || ''));
  if (!match) return '';
  return match[1] + (['lid', 'hosted.lid'].includes(match[2]) ? '@lid' : '@s.whatsapp.net');
}

function contactPhone(jid, phone) {
  const normalized = contactJid(jid);
  if (!normalized) return '';
  if (normalized.endsWith('@s.whatsapp.net')) return normalized.split('@')[0];
  return /^\+?\d+$/.test(String(phone || '')) ? String(phone).replace(/^\+/, '') : '';
}

function blockedChatSql(alias = 'c') {
  return `(COALESCE(${alias}.is_group,0)=0 AND EXISTS (SELECT 1 FROM wa_blocklist b WHERE b.account_id=${alias}.account_id
    AND (b.jid=${alias}.jid OR (b.phone<>'' AND (b.phone=${alias}.phone OR ${alias}.jid=b.phone||'@s.whatsapp.net')))))`;
}

module.exports = { BLOCKED_ERROR, contactJid, contactPhone, blockedChatSql };

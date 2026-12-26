'use strict';
// ============ 每日自动回复统计（只读 state.db） ============
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const { todayStr } = require('./util');
const autoReplyControl = require('./autoReplyControl');

const STATE_PATH = path.join(__dirname, '..', 'auto-reply', 'state.db');

function emptyStats(status) {
  return {
    status,
    actions: {}, sentBatches: 0, customers: 0, messages: 0, files: 0, asks: 0, materialPackages: 0,
    skips: 0, holds: 0, unqualified: 0, errors: 0, dry: 0,
    qualified: 0, pending: 0, review: 0, done: 0, precisionHigh: 0, precisionUnknown: 0, precisionLow: 0,
    recent: [], limits: { batches: 150, customers: 120, materials: 20, files: 300 },
  };
}

function todayStats() {
  const status = autoReplyControl.status();
  const out = emptyStats(status);
  try {
    const config = autoReplyControl.readConfig();
    out.limits = {
      batches: Number(config.dailyLimit) || 0,
      customers: Number(config.dailyUniqueCustomers) || 0,
      materials: Number(config.qualify && config.qualify.dailyMaterialPackages) || 0,
      files: Number(config.qualify && config.qualify.dailyFiles) || 0,
    };
  } catch (e) {}
  if (!fs.existsSync(STATE_PATH)) return out;
  let db;
  try {
    db = new DatabaseSync(STATE_PATH, { readOnly: true });
    db.exec('PRAGMA busy_timeout=1500');
    const day = todayStr();
    const actions = db.prepare("SELECT action, COUNT(*) n FROM sent_log WHERE substr(at,1,10)=? GROUP BY action").all(day);
    for (const row of actions) out.actions[row.action] = Number(row.n) || 0;
    const sent = db.prepare(`SELECT COUNT(*) batches, COUNT(DISTINCT chat_key) customers,
      COALESCE(SUM(message_count),0) messages, COALESCE(SUM(file_count),0) files
      FROM sent_log WHERE action='sent' AND substr(at,1,10)=?`).get(day) || {};
    out.sentBatches = Number(sent.batches) || 0;
    out.customers = Number(sent.customers) || 0;
    out.messages = Number(sent.messages) || 0;
    out.files = Number(sent.files) || 0;
    const tags = db.prepare(`SELECT
      SUM(CASE WHEN reason LIKE '%qualify_ask%' THEN 1 ELSE 0 END) asks,
      SUM(CASE WHEN reason LIKE '%material:%' THEN 1 ELSE 0 END) materials
      FROM sent_log WHERE action='sent' AND substr(at,1,10)=?`).get(day) || {};
    out.asks = Number(tags.asks) || 0;
    out.materialPackages = Number(tags.materials) || 0;
    out.skips = Number(out.actions.skip) || 0;
    out.holds = Number(out.actions.hold) || 0;
    out.unqualified = Number(out.actions.unqualified) || 0;
    out.errors = Number(out.actions.error) || 0;
    out.dry = Number(out.actions.dry) || 0;
    const qual = db.prepare(`SELECT status, precision, COUNT(*) n FROM qualification
      WHERE substr(COALESCE(updated_at,''),1,10)=? GROUP BY status, precision`).all(day);
    for (const row of qual) {
      const n = Number(row.n) || 0;
      if (row.status === 'qualified') out.qualified += n;
      else if (row.status === 'pending') out.pending += n;
      else if (row.status === 'review') out.review += n;
      else if (row.status === 'done') out.done += n;
      if (row.precision === 'high') out.precisionHigh += n;
      else if (row.precision === 'low') out.precisionLow += n;
      else out.precisionUnknown += n;
    }
    out.recent = db.prepare(`SELECT chat_name, action, reason, draft, message_count, file_count, at
      FROM sent_log WHERE substr(at,1,10)=? ORDER BY id DESC LIMIT 10`).all(day);
  } catch (e) {
    out.error = e.message;
  } finally {
    try { if (db) db.close(); } catch (e) {}
  }
  return out;
}

function normalizeAuditDate(dateStr) {
  const s = String(dateStr || '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
}

function resolveDateRange(dateOrOpts) {
  const today = todayStr();
  if (typeof dateOrOpts === 'string' || !dateOrOpts) {
    const d = normalizeAuditDate(dateOrOpts) || today;
    return { from: d, to: d };
  }
  const single = normalizeAuditDate(dateOrOpts.date);
  let from = normalizeAuditDate(dateOrOpts.from) || single || today;
  let to = normalizeAuditDate(dateOrOpts.to) || single || from;
  if (from > to) { const tmp = from; from = to; to = tmp; }
  return { from, to };
}

function parseTsMs(ts) {
  const t = Date.parse(String(ts || '').trim().replace(' ', 'T'));
  return Number.isFinite(t) ? t : null;
}

function extractActionTag(reason) {
  const r = String(reason || '').trim();
  if (!r) return '';
  if (r.includes('campaign:')) {
    const m = /campaign:[^｜\s]+/.exec(r);
    return m ? m[0] : 'campaign';
  }
  const parts = r.split('｜');
  if (parts.length > 1) return parts[parts.length - 1].trim();
  return r.slice(0, 60);
}

const WELCOME_PREFIX = 'Welcome to CAUSTE hardware';

function dailyAudit(dateOrOpts, crmDb) {
  const { from, to } = resolveDateRange(dateOrOpts);
  const crm = crmDb || require('./db').db;
  const out = {
    date: from === to ? from : `${from}_${to}`,
    from,
    to,
    summary: { total: 0, ai: 0, human: 0, system: 0, failed: 0, pinned: 0, stateSentBatches: 0, stateSentMessages: 0, stateSentFiles: 0 },
    rows: [],
  };

  // 1) 读取 state.db 中日期范围内的 sent_log（用于精确映射 sender_type 与 action，及补充发送失败记录）
  const sentByChat = new Map();
  const failedSends = [];
  if (fs.existsSync(STATE_PATH)) {
    let st;
    try {
      st = new DatabaseSync(STATE_PATH, { readOnly: true });
      st.exec('PRAGMA busy_timeout=1500');
      const logs = st.prepare(`SELECT id, msg_db_id, chat_key, chat_name, action, reason, draft, message_count, file_count, at
        FROM sent_log WHERE substr(at,1,10)>=? AND substr(at,1,10)<=? ORDER BY id ASC`).all(from, to);
      for (const l of logs) {
        if (l.action === 'sent') {
          out.summary.stateSentBatches++;
          out.summary.stateSentMessages += Number(l.message_count) || 0;
          out.summary.stateSentFiles += Number(l.file_count) || 0;
          const arr = sentByChat.get(l.chat_key) || [];
          arr.push({ ...l, tsMs: parseTsMs(l.at), usedText: false, usedFiles: 0 });
          sentByChat.set(l.chat_key, arr);
        } else if (l.action === 'error' && /^全部发送失败/.test(String(l.reason || ''))) {
          failedSends.push(l);
        }
      }
    } catch (e) {
      out.stateError = e.message;
    } finally {
      try { if (st) st.close(); } catch (e) {}
    }
  }

  // 2) 读取主库 wa_messages 出站消息（from_me=1），每行一条实际发出的出站消息
  const chatMetaByKey = new Map();
  try {
    const hasAutoCol = crm.prepare('PRAGMA table_info(wa_messages)').all().some(c => c.name === 'is_auto_reply');
    const hasWaPinned = crm.prepare('PRAGMA table_info(wa_chats)').all().some(c => c.name === 'wa_pinned_at');
    const pinExpr = hasWaPinned
      ? "(TRIM(COALESCE(c.pinned_at,''))<>'' OR TRIM(COALESCE(c.wa_pinned_at,''))<>'')"
      : "TRIM(COALESCE(c.pinned_at,''))<>''";
    const msgs = crm.prepare(`
      SELECT m.id, m.account_id, m.chat_jid, m.kind, m.text, m.media_name, m.ts,
             ${hasAutoCol ? 'COALESCE(m.is_auto_reply,0)' : '0'} AS is_auto_reply,
             c.id AS conversation_id, c.customer_id, c.name AS chat_name, c.phone,
             COALESCE(cu.company_name, '') AS company_name,
             CASE WHEN ${pinExpr} THEN 1 ELSE 0 END AS is_pinned
      FROM wa_messages m
      LEFT JOIN wa_chats c ON c.account_id=m.account_id AND c.jid=m.chat_jid
      LEFT JOIN customers cu ON cu.id=c.customer_id
      WHERE m.from_me=1 AND substr(COALESCE(NULLIF(m.ts,''), m.created_at),1,10)>=?
        AND substr(COALESCE(NULLIF(m.ts,''), m.created_at),1,10)<=?
      ORDER BY m.ts ASC, m.id ASC
    `).all(from, to);

    for (const m of msgs) {
      const chatKey = m.account_id + ':' + m.chat_jid;
      const customerName = String(m.company_name || m.chat_name || m.phone || m.chat_jid || '').trim();
      chatMetaByKey.set(chatKey, {
        conversation_id: m.conversation_id || '',
        customer_id: m.customer_id || '',
        customer_name: customerName,
        is_pinned: Number(m.is_pinned) ? 1 : 0,
      });

      const origText = String(m.text || '');
      const cleanText = origText.replace(/\u200b/g, '').trim();
      const isFile = String(m.kind || 'text') !== 'text';
      const msgTs = parseTsMs(m.ts);

      // 与 sent_log 匹配：区分 ai / system / human 并补齐 action
      let matched = null;
      const candidates = sentByChat.get(chatKey) || [];
      if (isFile) {
        matched = candidates.find(l => Number(l.file_count) > l.usedFiles
          && msgTs !== null && l.tsMs !== null && Math.abs(msgTs - l.tsMs) <= 120000);
        if (matched) matched.usedFiles++;
      } else if (cleanText) {
        matched = candidates.find(l => !l.usedText && String(l.draft || '').trim() === cleanText
          && (msgTs === null || l.tsMs === null || Math.abs(msgTs - l.tsMs) <= 180000));
        if (matched) matched.usedText = true;
      }

      let senderType = 'human';
      let action = '';
      if (matched) {
        const tag = extractActionTag(matched.reason);
        senderType = tag.startsWith('campaign:') ? 'system' : 'ai';
        action = tag;
      } else if (Number(m.is_auto_reply) === 1) {
        senderType = 'ai';
        action = 'auto_reply';
      } else if (!isFile && cleanText.startsWith(WELCOME_PREFIX)) {
        senderType = 'system';
        action = 'welcome_greeting';
      }

      const row = {
        sent_at: String(m.ts || ''),
        conversation_id: m.conversation_id || '',
        customer_id: m.customer_id || '',
        customer_name: customerName,
        is_pinned: Number(m.is_pinned) ? 1 : 0,
        sender_type: senderType,
        action,
        message_text_original: origText,
        attachment_name: String(m.media_name || ''),
        result: '成功',
        error_reason: '',
      };
      out.rows.push(row);
      out.summary.total++;
      if (senderType === 'ai') out.summary.ai++;
      else if (senderType === 'system') out.summary.system++;
      else out.summary.human++;
      if (row.is_pinned) out.summary.pinned++;
    }

    // 3) 补充 sent_log 中全部发送失败的出站尝试（未入 wa_messages）
    for (const f of failedSends) {
      let meta = chatMetaByKey.get(f.chat_key);
      if (!meta && f.chat_key) {
        const sep = f.chat_key.indexOf(':');
        if (sep > 0) {
          const accId = Number(f.chat_key.slice(0, sep));
          const jid = f.chat_key.slice(sep + 1);
          const c = crm.prepare(`SELECT c.id, c.customer_id, c.name, c.phone, COALESCE(cu.company_name,'') AS company_name,
            CASE WHEN ${pinExpr} THEN 1 ELSE 0 END AS is_pinned
            FROM wa_chats c LEFT JOIN customers cu ON cu.id=c.customer_id
            WHERE c.account_id=? AND c.jid=?`).get(accId, jid);
          if (c) meta = { conversation_id: c.id, customer_id: c.customer_id || '', customer_name: c.company_name || c.name || c.phone || jid, is_pinned: Number(c.is_pinned) ? 1 : 0 };
        }
      }
      const row = {
        sent_at: String(f.at || ''),
        conversation_id: meta ? meta.conversation_id : '',
        customer_id: meta ? meta.customer_id : '',
        customer_name: (meta && meta.customer_name) || String(f.chat_name || f.chat_key || ''),
        is_pinned: meta ? meta.is_pinned : 0,
        sender_type: 'ai',
        action: 'send_failed',
        message_text_original: String(f.draft || ''),
        attachment_name: '',
        result: '失败',
        error_reason: String(f.reason || ''),
      };
      out.rows.push(row);
      out.summary.total++;
      out.summary.ai++;
      out.summary.failed++;
      if (row.is_pinned) out.summary.pinned++;
    }
    out.rows.sort((a, b) => String(a.sent_at).localeCompare(String(b.sent_at)));
  } catch (e) {
    out.error = e.message;
  }
  return out;
}

function csvCell(v) {
  let s = String(v == null ? '' : v).replace(/\r?\n/g, ' ');
  if (/^[=+@\-\t\r]/.test(s)) s = "'" + s;
  return /[",]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

function auditCsv(dateOrOpts, crmDb) {
  const audit = dailyAudit(dateOrOpts, crmDb);
  const header = [
    'sent_at', 'conversation_id', 'customer_id', 'customer_name', 'is_pinned',
    'sender_type', 'action', 'message_text_original', 'attachment_name', 'result', 'error_reason',
  ];
  const lines = [header.map(csvCell).join(',')];
  for (const r of audit.rows) {
    lines.push([
      r.sent_at, r.conversation_id, r.customer_id, r.customer_name, r.is_pinned,
      r.sender_type, r.action, r.message_text_original, r.attachment_name, r.result, r.error_reason,
    ].map(csvCell).join(','));
  }
  const tag = audit.from === audit.to ? audit.from : `${audit.from}_to_${audit.to}`;
  return { date: audit.date, from: audit.from, to: audit.to, filename: `auto-reply-audit-${tag}.csv`, csv: '\uFEFF' + lines.join('\r\n') };
}

module.exports = { todayStats, dailyAudit, auditCsv };

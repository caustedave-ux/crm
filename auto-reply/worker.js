'use strict';
// ============ 外贸客户自动回复工作台 · 常驻 worker ============
// 独立运行，不改动主系统任何代码。
// 数据来源：只读打开 ../data/crm.db 的 wa_messages / wa_chats
// 发送通道：带 session cookie 调主系统 /api/wa/draft 与 /whatsapp/send
// 本地状态：state.db（游标、冷却、额度、日志），不写主库

const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const logic = require('./logic');
const contextHelper = require('./context');
const { LOCATION_ERROR } = require('../src/waCompanyLocation');
const { BLOCKED_ERROR, blockedChatSql } = require('../src/waBlocklist');
const { isCustomerBound, isBotDisabled, BOUND_REASON, BOT_OFF_REASON } = require('../src/waCustomerBinding');
const deepChat = require('../src/deepChat');

const DIR = __dirname;
const CONFIG_PATH = path.join(DIR, 'config.json');
const STATE_PATH = path.join(DIR, 'state.db');
const PID_PATH = path.join(DIR, 'worker.pid');
const CRM_DB_PATH = path.resolve(DIR, '..', 'data', 'crm.db');
const FOLLOWUP_QUESTION_BLOCKED = '跟进草稿重复提问或询问国家';
const FACEBOOK_CLOSING_TAG = 'facebook_invitation';

const {openQueue,collectInbound}=require('./deliveryQueue');
let queue;
let cfg = loadConfig();
let state = null;
let crm = null;
let running = true;
let inTick = false;
let cookieUserId = 0; // session 解析出的 user_id
let testTransport = null; // 仅测试/演练模式注入：拦截所有真实 HTTP/WhatsApp 发送与日志写盘
let customMaterialsDir = '';

function pidAlive(pid) {
  const n = Number(pid) || 0;
  if (!n) return false;
  try { process.kill(n, 0); return true; } catch (e) { return false; }
}

function acquireWorkerPid() {
  try {
    if (fs.existsSync(PID_PATH)) {
      const oldPid = Number(fs.readFileSync(PID_PATH, 'utf8').trim()) || 0;
      if (oldPid && oldPid !== process.pid && pidAlive(oldPid)) {
        console.error('已有 auto-reply worker 正在运行，PID=' + oldPid);
        process.exit(0);
      }
    }
    if (fs.existsSync(PID_PATH)) {
      const stale=Number(fs.readFileSync(PID_PATH,'utf8'));
      if (pidAlive(stale)) process.exit(0);
      fs.unlinkSync(PID_PATH);
    }
    fs.writeFileSync(PID_PATH,String(process.pid),{flag:'wx'});
  } catch (e) { console.error('写入 worker.pid 失败：' + e.message); process.exit(1); }
}

function releaseWorkerPid() {
  try {
    if (!fs.existsSync(PID_PATH)) return;
    const pid = Number(fs.readFileSync(PID_PATH, 'utf8').trim()) || 0;
    if (pid === process.pid) fs.unlinkSync(PID_PATH);
  } catch (e) {}
}

function loadConfig() {
  return require('./runtime').loadMergedConfig(CONFIG_PATH);
}

function nowStr() {
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' +
    p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
}

function todayStr() { return nowStr().slice(0, 10); }

let logWriteCount = 0;
function log(level, msg) {
  if (testTransport && typeof testTransport.log === 'function') {
    testTransport.log(level, msg);
    return;
  }
  const line = '[' + nowStr() + '] [' + level + '] ' + msg;
  console.log(line);
  try {
    const logPath = path.join(DIR, cfg.logFile || 'auto-reply.log');
    if (logWriteCount % 100 === 0 && fs.existsSync(logPath) && fs.statSync(logPath).size > 5 * 1024 * 1024) {
      const backup = logPath + '.1';
      try { if (fs.existsSync(backup)) fs.unlinkSync(backup); } catch (e) {}
      try { fs.renameSync(logPath, backup); } catch (e) {}
    }
    logWriteCount++;
    fs.appendFileSync(logPath, line + '\n', 'utf8');
  } catch (e) { /* 日志写失败不影响主流程 */ }
}

function sleep(ms) { return testTransport ? Promise.resolve() : new Promise(r => setTimeout(r, ms)); }

/* ---------------- 本地状态库 ---------------- */
function initState() {
  state = new DatabaseSync(STATE_PATH);
  state.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA synchronous=NORMAL;
    PRAGMA busy_timeout=4000;
    CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE IF NOT EXISTS sent_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      msg_db_id INTEGER,
      chat_key TEXT,
      chat_name TEXT,
      action TEXT,
      reason TEXT,
      draft TEXT,
      message_count INTEGER DEFAULT 0,
      file_count INTEGER DEFAULT 0,
      at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_sent_log_chat ON sent_log(chat_key, at);
    CREATE INDEX IF NOT EXISTS idx_sent_log_at ON sent_log(at);
    CREATE TABLE IF NOT EXISTS qualification (
      chat_key TEXT PRIMARY KEY,
      status TEXT NOT NULL DEFAULT 'pending',
      precision TEXT DEFAULT '',
      purpose TEXT DEFAULT '',
      language TEXT DEFAULT '',
      evidence TEXT DEFAULT '',
      ask_rounds INTEGER DEFAULT 0,
      confidence REAL DEFAULT 0,
      signals TEXT DEFAULT '{}',
      risk_flags TEXT DEFAULT '[]',
      prompt_version TEXT DEFAULT '',
      priority TEXT DEFAULT 'normal',
      updated_at TEXT
    );
    CREATE TABLE IF NOT EXISTS followup (
      chat_key TEXT PRIMARY KEY,
      followups_sent INTEGER DEFAULT 0,
      last_followup_at TEXT DEFAULT '',
      last_followup_text TEXT DEFAULT '',
      closing_sent INTEGER DEFAULT 0,
      not_interested_until TEXT DEFAULT '',
      next_followup_at TEXT DEFAULT '',
      manual_requested INTEGER DEFAULT 0,
      target_msg_id INTEGER DEFAULT 0,
      updated_at TEXT
    );
  `);
  ensureStateColumn('qualification', 'confidence', 'REAL DEFAULT 0');
  ensureStateColumn('qualification', 'signals', "TEXT DEFAULT '{}'");
  ensureStateColumn('qualification', 'risk_flags', "TEXT DEFAULT '[]'");
  ensureStateColumn('qualification', 'prompt_version', "TEXT DEFAULT ''");
  ensureStateColumn('qualification', 'priority', "TEXT DEFAULT 'normal'");
  ensureStateColumn('followup', 'next_followup_at', "TEXT DEFAULT ''");
  ensureStateColumn('followup', 'manual_requested', 'INTEGER DEFAULT 0');
  ensureStateColumn('followup', 'target_msg_id', 'INTEGER DEFAULT 0');
  ensureStateColumn('sent_log', 'message_count', 'INTEGER DEFAULT 0');
  ensureStateColumn('sent_log', 'file_count', 'INTEGER DEFAULT 0');
}

function ensureStateColumn(table, column, definition) {
  try {
    const cols = state.prepare('PRAGMA table_info(' + table + ')').all();
    if (!cols.some(c => c.name === column)) state.exec('ALTER TABLE ' + table + ' ADD COLUMN ' + column + ' ' + definition);
  } catch (e) { log('WARN', '状态库升级字段失败 ' + table + '.' + column + '：' + e.message); }
}

/* ---------------- 资格状态存取 ---------------- */
function getQualification(chatKey) {
  const r = state.prepare('SELECT * FROM qualification WHERE chat_key=?').get(chatKey);
  return r || null;
}
function saveQualification(chatKey, data) {
  state.prepare(`INSERT INTO qualification(chat_key,status,precision,purpose,language,evidence,ask_rounds,confidence,signals,risk_flags,prompt_version,priority,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(chat_key) DO UPDATE SET
      status=excluded.status, precision=excluded.precision, purpose=excluded.purpose,
      language=excluded.language, evidence=excluded.evidence, ask_rounds=excluded.ask_rounds,
      confidence=excluded.confidence, signals=excluded.signals, risk_flags=excluded.risk_flags,
      prompt_version=excluded.prompt_version, priority=excluded.priority, updated_at=excluded.updated_at`).run(
    chatKey, data.status || 'pending', data.precision || '', data.purpose || '',
    data.language || '', data.evidence || '', Number(data.ask_rounds) || 0,
    Number(data.confidence) || 0, JSON.stringify(data.signals || {}), JSON.stringify(data.riskFlags || []),
    data.promptVersion || '', data.priority || 'normal', nowStr());
}

function metaGet(key, def) {
  const r = state.prepare('SELECT value FROM meta WHERE key=?').get(key);
  return r ? r.value : def;
}
function metaSet(key, value) {
  state.prepare('INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
    .run(key, String(value));
}

/* ---------------- 跟进状态存取（state.db，不写主库） ---------------- */
function getFollowup(chatKey) {
  const r = state.prepare('SELECT * FROM followup WHERE chat_key=?').get(chatKey);
  return r || null;
}
function saveFollowup(chatKey, data) {
  state.prepare(`INSERT INTO followup(chat_key,followups_sent,last_followup_at,last_followup_text,closing_sent,not_interested_until,next_followup_at,manual_requested,target_msg_id,updated_at)
    VALUES(?,?,?,?,?,?,?,0,0,?)
    ON CONFLICT(chat_key) DO UPDATE SET
      followups_sent=excluded.followups_sent, last_followup_at=excluded.last_followup_at,
      last_followup_text=excluded.last_followup_text, closing_sent=excluded.closing_sent,
      not_interested_until=excluded.not_interested_until, next_followup_at='',manual_requested=0,target_msg_id=0,updated_at=excluded.updated_at`).run(
    chatKey, Number(data.followupsSent) || 0, data.lastFollowupAt || '', data.lastFollowupText || '',
    data.closingSent ? 1 : 0, data.notInterestedUntil || '', '', nowStr());
}
/** 客户发来新消息 → 新一轮静默重新计，跟进次数清零；拒接抑制期保留 */
function resetFollowupEpisode(chatKey) {
  const cur = getFollowup(chatKey);
  saveFollowup(chatKey, {
    followupsSent: 0, lastFollowupAt: '', lastFollowupText: '', closingSent: false,
    notInterestedUntil: cur ? (cur.not_interested_until || '') : '',
  });
}
/** 客户明确说不感兴趣 → 14 天内不再跟进（只抑制跟进，不删记录、不影响回复新消息） */
function setNotInterested(chatKey, days) {
  const cur = getFollowup(chatKey) || {};
  const until = new Date(Date.now() + Math.max(1, Number(days) || 14) * 86400000);
  const p = n => String(n).padStart(2, '0');
  const untilStr = until.getFullYear() + '-' + p(until.getMonth() + 1) + '-' + p(until.getDate()) + ' ' +
    p(until.getHours()) + ':' + p(until.getMinutes()) + ':' + p(until.getSeconds());
  saveFollowup(chatKey, {
    followupsSent: Number(cur.followups_sent) || 0,
    lastFollowupAt: cur.last_followup_at || '',
    lastFollowupText: cur.last_followup_text || '',
    closingSent: !!cur.closing_sent,
    notInterestedUntil: untilStr,
  });
  return untilStr;
}

/* ---------------- 主库只读连接 ---------------- */
function initCrm() {
  if (!fs.existsSync(CRM_DB_PATH)) throw new Error('找不到主库：' + CRM_DB_PATH);
  crm = new DatabaseSync(CRM_DB_PATH, { readOnly: true });
  // 只读打开无需建表，这里只验证关键表可读
  crm.prepare('SELECT id FROM wa_messages LIMIT 1').get();
  crm.prepare('SELECT id, pinned_at FROM wa_chats LIMIT 1').get();
}

/* ---------------- HTTP 调用主系统 ---------------- */
function cookieHeader() {
  const sid = String(cfg.sessionCookie || '').trim();
  if (!sid) throw new Error('config.json 的 sessionCookie 为空，请先登录 CRM 并抓取 crm_sid');
  return 'crm_sid=' + encodeURIComponent(sid);
}

async function apiGet(urlPath) {
  if (testTransport) {
    if (typeof testTransport.apiGet === 'function') return testTransport.apiGet(urlPath);
    throw new Error('测试模式禁止真实 HTTP GET：' + urlPath);
  }
  const resp = await fetch(cfg.crmBaseUrl + urlPath, {
    method: 'GET',
    headers: { Cookie: cookieHeader(), Accept: 'application/json' },
    signal: AbortSignal.timeout(20000),
  });
  let body = null;
  try { body = await resp.json(); } catch (e) { body = null; }
  return { status: resp.status, body };
}

async function apiPostForm(urlPath, form) {
  if (testTransport) {
    if (typeof testTransport.apiPostForm === 'function') return testTransport.apiPostForm(urlPath, form);
    throw new Error('测试模式禁止真实 HTTP POST：' + urlPath);
  }
  const resp = await fetch(cfg.crmBaseUrl + urlPath, {
    method: 'POST',
    headers: {
      Cookie: cookieHeader(),
      'Content-Type': 'application/x-www-form-urlencoded',
      'X-Requested-With': 'XMLHttpRequest',
      Accept: 'application/json',
    },
    body: new URLSearchParams(form).toString(),
    signal: AbortSignal.timeout(30000),
  });
  let body = null;
  try { body = await resp.json(); } catch (e) { body = null; }
  return { status: resp.status, body };
}

/** 发送文本（v1 原有通道，抽出来复用） */
async function sendText(chatId, text) {
  if (testTransport) {
    if (typeof testTransport.sendText === 'function') return testTransport.sendText(chatId, text);
    throw new Error('测试模式禁止真实 WhatsApp 文本发送');
  }
  return apiPostForm('/whatsapp/send', { chat_id: chatId, text, auto_reply: '1' });
}

/** 用 multipart 发送一个文件（画册/报价/现货图），caption 作为附言 */
async function sendFile(chatId, absPath, caption) {
  if (testTransport) {
    if (typeof testTransport.sendFile === 'function') return testTransport.sendFile(chatId, absPath, caption);
    throw new Error('测试模式禁止真实 WhatsApp 文件发送');
  }
  const fd = new FormData();
  fd.append('chat_id', String(chatId));
  fd.append('auto_reply', '1');
  fd.append('text', String(caption || ''));
  const buf = fs.readFileSync(absPath);
  const filename = path.basename(absPath);
  fd.append('attachment', new Blob([buf], { type: mimeOf(filename) }), filename);
  const resp = await fetch(cfg.crmBaseUrl + '/whatsapp/send', {
    method: 'POST',
    headers: { Cookie: cookieHeader(), 'X-Requested-With': 'XMLHttpRequest', Accept: 'application/json' },
    body: fd,
    signal: AbortSignal.timeout(60000),
  });
  let body = null;
  try { body = await resp.json(); } catch (e) { body = null; }
  return { status: resp.status, body };
}

function mimeOf(filename) {
  const ext = path.extname(filename || '').toLowerCase();
  const map = {
    '.pdf': 'application/pdf', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
    '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif',
  };
  return map[ext] || 'application/octet-stream';
}

/** 启动时解析 cookie 对应的 user_id（通过 /api/wa/status 拿不到，退回配置或用 draft 探测） */
async function resolveUserId() {
  if (Number(cfg.botUserId) > 0) return Number(cfg.botUserId);
  // 读 sessions 表：用已知 token 反查 user_id（只读，权限最小）
  const sid = String(cfg.sessionCookie || '').trim();
  if (!sid) return 0;
  try {
    const r = crm.prepare('SELECT user_id FROM sessions WHERE token=?').get(sid);
    return r ? Number(r.user_id) : 0;
  } catch (e) { return 0; }
}

/* ---------------- 业务判定 ---------------- */
function getChat(accountId, jid) {
  return crm.prepare('SELECT * FROM wa_chats WHERE account_id=? AND jid=?').get(accountId, jid) || null;
}

function isBlockedChat(chat) {
  return !!crm.prepare(`SELECT 1 FROM wa_chats c WHERE c.id=? AND ${blockedChatSql()}`).get(chat.id);
}

let hasWaPinnedCol = null;
function chatTableHasWaPinned() {
  if (hasWaPinnedCol !== null) return hasWaPinnedCol;
  try {
    hasWaPinnedCol = crm.prepare('PRAGMA table_info(wa_chats)').all().some(c => c.name === 'wa_pinned_at');
  } catch (e) { hasWaPinnedCol = false; }
  return hasWaPinnedCol;
}

let hasAutoReplyCol = null;
function messageTableHasAutoReply() {
  if (hasAutoReplyCol !== null) return hasAutoReplyCol;
  try {
    hasAutoReplyCol = crm.prepare('PRAGMA table_info(wa_messages)').all().some(c => c.name === 'is_auto_reply');
  } catch (e) { hasAutoReplyCol = false; }
  return hasAutoReplyCol;
}

/** 关联会话置顶检查：同账号下同手机号（如 @lid 与 @s.whatsapp.net 双地址）或同一绑定客户的任意会话被 CRM 或 WhatsApp 置顶，均视为置顶 */
function isRelatedPinned(chat) {
  if (!chat) return false;
  const pinExpr = chatTableHasWaPinned()
    ? "(TRIM(COALESCE(pinned_at,''))<>'' OR TRIM(COALESCE(wa_pinned_at,''))<>'')"
    : "TRIM(COALESCE(pinned_at,''))<>''";
  const jidMatch = /^(\d+)(?::\d+)?@s\.whatsapp\.net$/.exec(String(chat.jid || ''));
  const phone = String(chat.phone || (jidMatch ? jidMatch[1] : '') || '').replace(/\D/g, '');
  const cid = Number(chat.customer_id) || 0;
  try {
    if (phone) {
      const r = crm.prepare(`SELECT 1 FROM wa_chats WHERE account_id=? AND COALESCE(is_group,0)=0
        AND (phone=? OR jid=?) AND ${pinExpr} LIMIT 1`).get(chat.account_id, phone, phone + '@s.whatsapp.net');
      if (r) return true;
    }
    if (cid > 0) {
      const r = crm.prepare(`SELECT 1 FROM wa_chats WHERE account_id=? AND customer_id=? AND ${pinExpr} LIMIT 1`)
        .get(chat.account_id, cid);
      if (r) return true;
    }
  } catch (e) {}
  return false;
}

function getLastMsg(accountId, jid) {
  return crm.prepare('SELECT from_me, text, kind, ts, id FROM wa_messages WHERE account_id=? AND chat_jid=? ORDER BY id DESC LIMIT 1')
    .get(accountId, jid) || null;
}

// WhatsApp 文件类消息入库时 text 是种类标签（见 src/wa.js storeMessage：无 caption 时取 KIND_LABEL），
// 不是空字符串，但同样比对不上 sent_log 里的草稿文本
const KIND_LABEL_TEXTS = new Set(['[图片]', '[视频]', '[语音]', '[文件]', '[贴纸]', '[位置]', '[名片]']);

/** 该会话最后一条客户消息（from_me=0），跟进轮次据此算静默时长 */
function getLastCustomerMsg(accountId, jid) {
  return crm.prepare('SELECT id, text, ts FROM wa_messages WHERE account_id=? AND chat_jid=? AND from_me=0 ORDER BY id DESC LIMIT 1')
    .get(accountId, jid) || null;
}

/**
 * 人工是否已接手该会话（新消息处理、发送前复查与跟进轮次共用）。
 * 规则：扫描会话历史中所有我方消息（from_me=1），逐条排除机器人自动回复与自动欢迎语：
 *  1. is_auto_reply=1（CRM/worker 自动回复通道发出）；
 *  2. last_out_id（worker 最近一次自动回复消息 ID）；
 *  3. WhatsApp Business 自动欢迎语（logic.isWelcome）；
 *  4. 兼容旧数据：文本与 sent_log 已发草稿匹配（120 秒内），或文件类消息（text 仅种类标签）
 *     且 sent_log 在前后 30 分钟内有机器人发文件记录。
 * 只要存在任意一条非上述机器人/自动欢迎语的我方消息，即判定人工已接手，AI 不再插话。
 */
function humanTookOver(chat, chatKey) {
  if (!chat || !crm) return false;
  let outs = [];
  try {
    const hasAuto = typeof messageTableHasAutoReply === 'function' ? messageTableHasAutoReply() : false;
    outs = crm.prepare(`SELECT id, from_me, text, kind, ts, ${hasAuto ? 'COALESCE(is_auto_reply,0)' : '0'} AS is_auto_reply
      FROM wa_messages WHERE account_id=? AND chat_jid=? AND from_me=1 ORDER BY id DESC LIMIT 30`)
      .all(chat.account_id, chat.jid);
  } catch (e) { return false; }
  if (!outs.length) return false;
  const ownId = Number(metaGet('last_out_id:' + chatKey, '0'));
  let sentRows = [];
  try {
    sentRows = state.prepare("SELECT draft, at, file_count FROM sent_log WHERE chat_key=? AND action='sent' ORDER BY id DESC LIMIT 30").all(chatKey);
  } catch (e) {}
  for (const m of outs) {
    if (Number(m.is_auto_reply) === 1) continue;
    if (ownId && Number(m.id) === ownId) continue;
    try {
      const prevIn = crm.prepare('SELECT ts FROM wa_messages WHERE account_id=? AND chat_jid=? AND from_me=0 AND id<? ORDER BY id DESC LIMIT 1')
        .get(chat.account_id, chat.jid, m.id);
      if (prevIn && logic.isWelcome(m, prevIn)) continue;
    } catch (e) {}
    const text = String(m.text || '');
    let matchedBot = false;
    if (text) {
      for (const d of sentRows) {
        const dt = String(d.draft || '');
        const msgAt = logic.parseTs(m.ts);
        const logAt = logic.parseTs(d.at);
        if (dt && dt === text && msgAt !== null && logAt !== null && Math.abs(msgAt - logAt) < 120000) {
          matchedBot = true;
          break;
        }
      }
    }
    if (matchedBot) continue;
    // 文件类消息走不到草稿比对：用 sent_log 的发件记录 + 时间 proximity 再认一次机器人
    const isFileLike = !text || KIND_LABEL_TEXTS.has(text) || String(m.kind || 'text') !== 'text';
    if (isFileLike) {
      const msgAt = logic.parseTs(m.ts);
      for (const d of sentRows) {
        const sentAt = logic.parseTs(d.at);
        const fileOk = String(m.kind || 'text') === 'text' || Number(d.file_count) > 0;
        if (fileOk && sentAt !== null && msgAt !== null && Math.abs(msgAt - sentAt) <= 30 * 60 * 1000) {
          matchedBot = true;
          break;
        }
      }
    }
    if (matchedBot) continue;
    return true;
  }
  return false;
}

function lastAutoReplyAt(chatKey) {
  return metaGet('last_reply:' + chatKey, '');
}

function sentToday() {
  const r = state.prepare("SELECT COUNT(*) AS n FROM sent_log WHERE action='sent' AND substr(at,1,10)=?").get(todayStr());
  return r ? Number(r.n) : 0;
}
function sentCustomersToday() {
  const r = state.prepare("SELECT COUNT(DISTINCT chat_key) AS n FROM sent_log WHERE action='sent' AND substr(at,1,10)=?").get(todayStr());
  return r ? Number(r.n) : 0;
}
function chatSentToday(chatKey) {
  const r = state.prepare("SELECT COUNT(*) AS n FROM sent_log WHERE action='sent' AND chat_key=? AND substr(at,1,10)=?").get(chatKey, todayStr());
  return r ? Number(r.n) : 0;
}
function materialPackagesToday() {
  const r = state.prepare("SELECT COUNT(*) AS n FROM sent_log WHERE action='sent' AND reason LIKE '%material:%' AND substr(at,1,10)=?").get(todayStr());
  return r ? Number(r.n) : 0;
}
function filesSentToday() {
  const r = state.prepare("SELECT COALESCE(SUM(file_count),0) AS n FROM sent_log WHERE action='sent' AND substr(at,1,10)=?").get(todayStr());
  return r ? Number(r.n) : 0;
}

function recordLog(row) {
  state.prepare(`INSERT INTO sent_log(msg_db_id,chat_key,chat_name,action,reason,draft,message_count,file_count,at)
    VALUES(?,?,?,?,?,?,?,?,?)`).run(
    row.msgDbId || 0, row.chatKey || '', row.chatName || '', row.action || '',
    row.reason || '', row.draft || '', Number(row.messageCount) || 0, Number(row.fileCount) || 0, row.at || nowStr());
}

function sentFacebookInvitation(chatKey) {
  return state.prepare("SELECT msg_db_id FROM sent_log WHERE chat_key=? AND action='sent' AND reason LIKE ? ORDER BY id DESC LIMIT 1")
    .get(chatKey, '%｜' + FACEBOOK_CLOSING_TAG);
}

/**
 * 客户给出具体需求或 AI 连续判定失败时给主系统写一条强弹窗通知（POST /api/notifications）。
 * 低精准、风险拦截、到上限仍未给具体需求的转人工不弹；
 * 额度/缺素材类 hold 也不弹（否则占 24 小时去重位，真正的转人工通知会被吞掉），只记日志。
 * 尽力而为：失败只记日志，绝不阻塞主流程。
 * 服务端 24 小时内同一会话同类未读通知只留一条，重复触发不会刷屏。
 */
async function notifyHandoff(chat, chatKey, reason, evidence, failed = false) {
  if (!chat) return;
  try {
    const nickname = String(chat.name || '').trim();
    const name = /[\p{L}\p{N}]/u.test(nickname) ? nickname : 'WhatsApp 会话 #' + chat.id;
    const body = [reason, evidence].filter(Boolean).join('｜').slice(0, 500);
    const r = await apiPostForm('/api/notifications', {
      type: failed ? 'ai_reply_failed' : 'qualified_handoff',
      title: (failed ? 'AI 判定失败，请人工回复：' : '客户给出具体需求：') + name,
      body,
      link: '/whatsapp/session?chat=' + encodeURIComponent(chat.id),
      chat_key: chatKey,
    });
    if (r.status === 200 && r.body && r.body.ok) {
      log('INFO', '已通知人工跟进 ' + name + (r.body.duplicate ? '（24小时内已有未读通知，未重复建）' : ''));
      return true;
    } else {
      log('WARN', '写通知失败 ' + name + '：HTTP ' + r.status);
    }
  } catch (e) {
    log('WARN', '写通知异常：' + (e && e.message));
  }
}

/* ---------------- 单个会话处理 ---------------- */
/**
 * 游标已与队列同步提交。返回 true 表示完成，false 表示失败，wait/review 保留待办。
 */
async function processChat(item) {
  const chatKey = item.account_id + ':' + item.chat_jid;
  const msgId = item.last_customer_id;
  const chat = getChat(item.account_id, item.chat_jid);

  // 会话不存在 / 属于其他账号 → 跳过
  if (!chat) {
    recordLog({ msgDbId: msgId, chatKey, action: 'skip', reason: '会话不存在' });
    return true;
  }
  if (isBlockedChat(chat)) return true;
  // 只处理 session 对应账号名下的会话（避免越权发送）
  if (cookieUserId && !ownsChat(chat)) {
    recordLog({ msgDbId: msgId, chatKey, chatName: chat.name, action: 'skip', reason: '会话不属于当前登录账号' });
    return true;
  }
  if (isCustomerBound(crm, chat)) {
    recordLog({ msgDbId: msgId, chatKey, chatName: chat.name, action: 'skip', reason: BOUND_REASON });
    return true;
  }
  if (typeof isBotDisabled === 'function' && isBotDisabled(crm, chat)) {
    recordLog({ msgDbId: msgId, chatKey, chatName: chat.name, action: 'skip', reason: BOT_OFF_REASON });
    return true;
  }
  // 客户发来新消息 → 新一轮静默重新计；明确说不感兴趣 → 14 天内不再跟进
  resetFollowupEpisode(chatKey);
  if (logic.isRefusal(item.text || '')) setNotInterested(chatKey, 14);
  // 群聊跳过
  if (cfg.skipGroups && Number(chat.is_group) === 1) {
    recordLog({ msgDbId: msgId, chatKey, chatName: chat.name, action: 'skip', reason: '群聊不自动回复' });
    return true;
  }

  if (logic.isPinned(chat) || isRelatedPinned(chat) || afterCustomer(chat,msgId)) {
    recordLog({msgDbId:msgId,chatKey,chatName:chat.name,action:'skip',reason:'置顶、人工接手或已有更新消息'});
    return true;
  }
  if (typeof humanTookOver === 'function' && humanTookOver(chat, chatKey)) {
    recordLog({ msgDbId: msgId, chatKey, chatName: chat.name, action: 'skip', reason: '人工已接手会话，跳过自动回复' });
    log('INFO', (chat.name || item.chat_jid) + ' 人工已接手会话，跳过自动回复');
    return true;
  }
  await updateDeepChatStage(item,chat,chatKey);
  if (cookieUserId && cfg.enabled && !crm.prepare("SELECT 1 FROM sessions WHERE token=? AND user_id=? AND expires_at>=?").get(cfg.sessionCookie,cookieUserId,nowStr())) {
    return {review:'登录已过期，请管理员重新登录并开启自动回复'};
  }
  if (item.timestamp===null || Date.now()-item.timestamp>86400000) return {review:'历史或超过 24 小时的消息，仅供人工处理'};
  if (item.mediaOnly && item.kind==='audio') {
    const elapsed = Date.now() - item.created;
    if (elapsed < 90000) {
      const step = elapsed < 15000 ? 15000 : (elapsed < 45000 ? 25000 : 90000 - elapsed);
      return { wait: Math.min(item.created + 90000, Date.now() + step), reason: '等待语音转写' };
    }
    return {review:'语音暂未转写，请人工收听'};
  }
  if (item.mediaOnly && !cfg.qualify?.enabled) return {review:'请人工查看附件'};
  if (item.mediaOnly && Date.now()-item.created<30000) return {wait:item.created+30000,reason:'等待附件说明'};

  const customerText = item.text || '';
  // v2 下普通价格/报价词作为判定信号；投诉、退款、律师、付款争议仍必须人工处理
  const hitSensitive = logic.isSensitive(customerText, cfg.sensitiveWords);
  if (logic.HARD_STOP_RE.test(customerText) || logic.PAYMENT_SECURITY_RE.test(customerText)) {
    // HARD_STOP 模式里的词（如 defect/damaged）不一定在 sensitiveWords 里，日志要写实际命中的模式
    const hardHit = (customerText.match(logic.HARD_STOP_RE) || [])[0] || hitSensitive.join('、') || '高风险内容';
    recordLog({ msgDbId: msgId, chatKey, chatName: chat.name, action: 'hold', reason: (logic.PAYMENT_SECURITY_RE.test(customerText) ? '付款安全疑虑转人工：' : '命中高风险词，转人工：') + hardHit });
    log('WARN', (chat.name || item.chat_jid) + ' 命中高风险词（' + hardHit + '），未调用 AI、未发送');
    return true;
  }
  if (logic.isRefusal(item.text)) return true;
  const batchQuotaHit = logic.quotaExceeded(sentToday(), cfg.dailyLimit);
  const customerLimit = Number(cfg.dailyUniqueCustomers) || 0;
  const customerQuotaHit = !chatSentToday(chatKey) && customerLimit > 0 && sentCustomersToday() >= customerLimit;
  let quotaReason = '';
  if (batchQuotaHit) quotaReason = '今日自动回复批次已达上限 ' + cfg.dailyLimit;
  else if (customerQuotaHit) quotaReason = '今日自动覆盖客户数已达上限 ' + customerLimit;

  if (!(cfg.qualify && cfg.qualify.enabled)) {
    const decision = logic.chooseDecision({
      pinned: false,
      human: false,
      cooling: false,
      quota: false,
      sensitive: hitSensitive.filter(w => !/^(价格|报价|多少钱|price|discount|quote|quotation)$/i.test(w)),
    });
    if (decision.action !== 'send') {
      recordLog({ msgDbId: msgId, chatKey, chatName: chat.name, action: decision.action, reason: decision.reason });
      log('INFO', '跳过 ' + (chat.name || item.chat_jid) + '：' + decision.reason);
      return true;
    }
  }

  if (quotaReason) {
    const reset=new Date();
    reset.setHours(24,0,5,0);
    return {wait:reset.getTime(),reason:quotaReason,quota:true};
  }
  const until=logic.parseTs(lastAutoReplyAt(chatKey))+Number(cfg.cooldownMinutes)*60000;
  if (until>Date.now() && !answeredQuestion(chatKey)) return {wait:until,reason:'冷却结束后重新检查'};
  const pause=Number(metaGet('ai_pause_until','0'));
  if (pause>Date.now()) return {wait:pause,reason:'AI 暂停，稍后重试'};

  // ============ v2 资格判定模式 ============
  if (cfg.qualify && cfg.qualify.enabled) {
    return processQualified(item, chat, chatKey, msgId, customerText, hitSensitive);
  }

  // ============ v1 简单回复模式（保留） ============
  if (!cfg.enabled) {
    const draft = await draftOf(chat.id);
    recordLog({ msgDbId: msgId, chatKey, chatName: chat.name, action: 'dry', reason: '观察模式未发送', draft: draft.text || draft.error || '' });
    log('OBSERVE', (chat.name || item.chat_jid) + ' → ' + (draft.text || draft.error || '(无草稿)').slice(0, 120));
    return true;
  }

  const draft = await draftOf(chat.id);
  if (draft.locationBlocked) {
    recordLog({ msgDbId: msgId, chatKey, chatName: chat.name, action: 'hold', reason: LOCATION_ERROR });
    log('WARN', LOCATION_ERROR + '，已拦截自动回复');
    return true;
  }
  if (!draft.ok) {
    recordLog({ msgDbId: msgId, chatKey, chatName: chat.name, action: 'error', reason: '草稿生成失败：' + (draft.error || '') });
    log('ERROR', '草稿生成失败 ' + (chat.name || item.chat_jid) + '：' + (draft.error || ''));
    return false;
  }
  const delivered = await deliver(chat, chatKey, msgId, [{ type: 'text', text: draft.text }], draft.text);
  return !!(delivered && (delivered.sent || delivered.dry || delivered.skipped));
}

async function updateDeepChatStage(item,chat,chatKey) {
  if (!chat || logic.isPinned(chat) || isRelatedPinned(chat) || Number(chat.is_group)) return null;
  const messages=crm.prepare('SELECT from_me,text,transcription FROM wa_messages WHERE account_id=? AND chat_jid=? ORDER BY id DESC LIMIT 500').all(chat.account_id,chat.jid).reverse();
  let products=[];
  try { products=crm.prepare("SELECT name,name_en,model,hs_code FROM products WHERE COALESCE(status,'在售')<>'下架' LIMIT 1000").all(); } catch(e) {}
  const stage=deepChat.analyze(messages,products);
  metaSet('deep_chat_stage:'+chatKey,JSON.stringify({stage:stage.stage,items:stage.items,count:stage.count,updatedAt:nowStr()}));
  if (!stage.complete || metaGet('deep_chat_notified:'+chatKey,'')) return stage;
  // 零售终端自用、低于 MOQ 200 或无货代仓低优先级客户，绝不触发“深聊完成待报价”强提醒
  const existingQual = typeof getQualification === 'function' ? getQualification(chatKey) : null;
  if (existingQual && existingQual.priority === 'low') return stage;
  const inboundText = messages.filter(m => Number(m.from_me) === 0).map(m => String(m.text || m.transcription || '')).join('\n');
  if (typeof logic.isRetailOrBelowMoq === 'function' && logic.isRetailOrBelowMoq(null, existingQual, { customerText: item?.text || inboundText }).retailOrBelowMoq) return stage;
  if (logic.FORWARDER_NONE_RE && logic.FORWARDER_NONE_RE.test(inboundText) && !(logic.FORWARDER_PROVIDED_RE && logic.FORWARDER_PROVIDED_RE.test(inboundText))) return stage;
  const user=crm.prepare('SELECT user_id FROM wa_accounts WHERE id=?').get(chat.account_id);
  const target=Number(user?.user_id)||cookieUserId;
  if (target!==cookieUserId) return stage;
  const result=await apiPostForm('/api/notifications',{type:'deep_chat_complete',title:'深聊完成待报价 · '+(chat.name||('会话 #'+chat.id)),
    body:'已确认 '+stage.count+'/5 项且包含具体产品，请人工核对后进入报价。',
    link:'/whatsapp/session?chat='+chat.id,chat_key:chatKey}).catch(()=>null);
  if (result?.body?.ok) metaSet('deep_chat_notified:'+chatKey,nowStr());
  return stage;
}

/** v2 核心：资格判定 → 按状态发素材/追问/放弃。返回值同 processChat：true=已处理完，false=瞬时失败需重试 */
async function processQualified(item, chat, chatKey, msgId, customerText, hitSensitive) {
  const name = chat.name || item.chat_jid;
  const q = getQualification(chatKey);
  let verdict = null;
  let decision = null;
  let offTopicClosing = false;
  let allowedContext = null;

  const requestedPurpose = logic.normalizePurpose(customerText);
  const hasSpecificQuestion = /[?？؟]/.test(customerText) || String(customerText || '').trim().length > 40;
  if (!item.mediaOnly && logic.isQualified(q) && logic.parseTs(q.updated_at)>Date.now()-86400000 &&
      requestedPurpose === 'stock' && !hasSpecificQuestion) {
    // 已精准且客户仅发出简短现货请求：直接走素材分发，不重复调 AI；若客户提出具体报价/产品问题则仍交由 AI 回答
    decision = { action: 'send_material', purpose: 'stock', precision: 'high', confidence: Number(q.confidence) || 1,
      riskFlags: (() => { try { return JSON.parse(q.risk_flags || '[]'); } catch (e) { return []; } })(),
      reason: '已判定精准，检查素材是否已发送' };
    verdict = { language: q.language, reply: '', precision: 'high', purpose: 'stock' };
  } else {
    // 调 AI 判定
    const context = buildJudgeContext(item, chat, hitSensitive, q);
    allowedContext = logic.extractAllowedContext ? logic.extractAllowedContext(context.businessContext) : { allowedUrls: [], allowedPrices: [] };
    try {
      const contactRows = crm.prepare("SELECT value FROM settings WHERE key IN ('company.tel','company.wechat')").all();
      const phones = contactRows.map(r => String(r.value || '').trim()).filter(Boolean);
      if (phones.length) allowedContext.allowedPhones = phones;
    } catch (e) {}
    // 沿用同一消息最多三轮判定的上限；只用本会话、本条消息的失败记录提示重试。
    const priorErrors = state.prepare(`SELECT reason FROM sent_log WHERE msg_db_id=? AND chat_key=?
      AND action='error' AND reason LIKE '资格判定失败：%' ORDER BY id DESC LIMIT 2`).all(msgId, chatKey);
    const judge = await require('./qualify').judge(context, priorErrors[0]?.reason);
    const latest = getChat(chat.account_id, chat.jid);
    if (!latest || isCustomerBound(crm, latest) || (typeof isBotDisabled === 'function' && isBotDisabled(crm, latest))) {
      recordLog({ msgDbId: msgId, chatKey, chatName: name, action: 'skip', reason: !latest ? '会话不存在' : (isCustomerBound(crm, latest) ? BOUND_REASON : BOT_OFF_REASON) });
      return true;
    }
    if (judge.locationBlocked) {
      const ackLang = logic.detectFallbackLanguage
        ? logic.detectFallbackLanguage(customerText, judge.language || (q && q.language))
        : logic.normalizeReplyLanguage(judge.language || (q && q.language));
      const springAsk = !!(logic.isSpringFestivalInquiry && logic.isSpringFestivalInquiry(customerText));
      const docAsk = !!(logic.isCustomsDocInquiry && logic.isCustomsDocInquiry(customerText));
      const holdKind = docAsk ? 'document' : 'default';
      if ((springAsk || docAsk) && !chat.customer_id) {
        const ackText = logic.holdAckReply
          ? logic.holdAckReply(ackLang, holdKind, { includeSpringFestival: springAsk })
          : 'Thanks, let me confirm this for you and reply shortly.';
        await deliver(chat, chatKey, msgId, [{ type: 'text', text: ackText }], ackText, 'hold_ack', { allowedContext });
        recordLog({ msgDbId: msgId, chatKey, chatName: name, action: 'hold', reason: LOCATION_ERROR + '（已发安全承接语并转人工）', draft: ackText });
        if (cfg.enabled && typeof notifyHandoff === 'function') {
          await notifyHandoff(chat, chatKey, docAsk ? '客户问询清关/认证文件，转人工确认支持情况' : LOCATION_ERROR, customerText.slice(0, 200));
        }
        return { review: LOCATION_ERROR, notified: true };
      }
      recordLog({ msgDbId: msgId, chatKey, chatName: name, action: 'hold', reason: LOCATION_ERROR });
      log('WARN', LOCATION_ERROR + '，已拦截自动回复');
      return true;
    }
    if (judge.ok) metaSet('ai_errors',0);
    if (!judge.ok) {
      if (judge.formatFailed) {
        const fallbackLang = logic.detectFallbackLanguage
          ? logic.detectFallbackLanguage(customerText, q && q.language)
          : logic.normalizeReplyLanguage(q && q.language);
        const fallbackText = logic.safeFallbackReply
          ? logic.safeFallbackReply(fallbackLang)
          : 'Thanks for your message. I have passed your request to our sales specialist, who will reply to you shortly.';
        log('WARN', '资格判定 JSON/格式连续失败，发送安全兜底并转人工 ' + name + '：' + judge.error);
        const delivered = await deliver(chat, chatKey, msgId, [{ type: 'text', text: fallbackText }], fallbackText, 'json_fallback', { allowedContext });
        recordLog({
          msgDbId: msgId,
          chatKey,
          chatName: name,
          action: 'hold',
          reason: 'AI JSON解析失败重试后已发安全兜底并转人工：' + judge.error,
          draft: fallbackText,
          messageCount: delivered && delivered.sent ? 1 : 0,
        });
        const notified = cfg.enabled && typeof notifyHandoff === 'function'
          && await notifyHandoff(chat, chatKey, 'AI JSON解析失败已发安全兜底：' + judge.error, '已向客户发送安全兜底回复，请人工及时接手', true);
        return { review: 'AI JSON解析失败，已发安全兜底并转人工', notified };
      }
      const consecutive=Number(metaGet('ai_errors','0'))+1;
      metaSet('ai_errors',consecutive);
      if (consecutive>=3) {
        metaSet('ai_pause_until',Date.now()+120000);
        metaSet('ai_errors',0);
      }
      const failures = priorErrors.length;
      if (failures >= 2) {
        recordLog({ msgDbId: msgId, chatKey, chatName: name, action: 'hold', reason: 'AI 连续判定失败，转人工：' + judge.error });
        const notified=cfg.enabled && typeof notifyHandoff === 'function' && await notifyHandoff(chat, chatKey, judge.error, '连续三次判定失败，未向客户发送消息', true);
        return {review:'AI 连续三次判定失败，需人工处理',notified};
      }
      recordLog({ msgDbId: msgId, chatKey, chatName: name, action: 'error', reason: '资格判定失败：' + judge.error });
      log('ERROR', '资格判定失败 ' + name + '：' + judge.error);
      return false;
    }
    verdict = judge.verdict;
    // 绑定状态来自 CRM，不采用模型推测；透传客户原话、业务上下文与货代仓首问状态供硬规则与优先级判定。
    decision = logic.decideQualification(verdict, q, cfg.qualify, {
      customerBound: !!chat.customer_id,
      customerText,
      businessContext: context.businessContext || '',
      previousQuestions: context.previousQuestions || [],
      forwarderAsked: !!context.forwarderAsked,
    });
    const mergedSignals = {
      ...(verdict.signals || {}),
      forwarderWarehouse: decision.forwarderWarehouse || 'unknown',
      forwarderAsked: !!(context.forwarderAsked || decision.forwarderAsked),
      priority: decision.priority || 'normal',
      lowPriorityReason: decision.lowPriorityReason || '',
      retailOrBelowMoq: !!decision.retailOrBelowMoq,
      orderQuantityPcs: decision.orderQuantityPcs || null,
    };
    verdict.signals = mergedSignals;
    offTopicClosing = logic.shouldCloseOffTopic(verdict, decision, q)
      && !logic.isRefusal(customerText) && (getFollowup(chatKey)?.not_interested_until || '') <= nowStr();
    // 保存判定状态；ask 分支的轮次先不加（M7：回复为空或发送失败不计轮数，成功发出追问后才加 1）
    saveQualification(chatKey, {
      status: offTopicClosing ? 'pending' : decision.status,
      precision: decision.precision,
      purpose: decision.purpose,
      language: verdict.language,
      evidence: verdict.evidence,
      ask_rounds: decision.action === 'ask' ? (q && q.ask_rounds) || 0 : (decision.ask_rounds !== undefined ? decision.ask_rounds : (q && q.ask_rounds) || 0),
      confidence: decision.confidence,
      signals: mergedSignals,
      riskFlags: decision.riskFlags || verdict.riskFlags,
      promptVersion: judge.promptVersion,
      priority: decision.priority || 'normal',
    });
    // 敏感词作为判定附注写入证据
    if (hitSensitive.length) {
      log('INFO', name + ' 命中敏感词（供判定参考）：' + hitSensitive.join('、'));
    }
    log('JUDGE', name + ' → 精准度=' + decision.precision + ' 优先级=' + (decision.priority || 'normal') + ' 货代仓=' + (decision.forwarderWarehouse || 'unknown') + ' 置信度=' + Number(decision.confidence || 0).toFixed(2) + ' 目的=' + decision.purpose + ' 风险=' + ((decision.riskFlags || verdict.riskFlags || []).join(',') || '无') + ' AI尝试=' + (judge.attempts || 1) + ' 依据=' + verdict.evidence);
    // AI 判定客户明确无采购意向 → 14 天内不再跟进
    if ((decision.riskFlags || verdict.riskFlags || []).includes('no_purchase_intent')) {
      setNotInterested(chatKey, 14);
      log('INFO', name + ' 明确无采购意向，14 天内不再跟进');
    }
  }

  // 根据决策分流
  const sends = [];
  if (decision.action === 'unqualified') {
    recordLog({ msgDbId: msgId, chatKey, chatName: name, action: 'unqualified', reason: decision.reason + '｜' + verdict.evidence, draft: verdict.reply });
    log('INFO', name + '：' + decision.reason + '，不发消息');
    return true;
  }
  if (offTopicClosing) {
    const markClosed = () => state.prepare("UPDATE qualification SET status='done',updated_at=? WHERE chat_key=?").run(nowStr(), chatKey);
    if (sentFacebookInvitation(chatKey)) {
      markClosed();
      return true;
    }
    const invitation = logic.facebookInvitation(verdict.language);
    const delivered = await deliver(chat, chatKey, msgId, [{ type: 'text', text: invitation }], invitation, FACEBOOK_CLOSING_TAG);
    if (delivered?.sent) markClosed();
    return !!(delivered && (delivered.sent || delivered.dry || delivered.skipped));
  }
  if (decision.action === 'hold') {
    const ackLang = logic.detectFallbackLanguage
      ? logic.detectFallbackLanguage(customerText, (verdict && verdict.language) || (q && q.language))
      : logic.normalizeReplyLanguage((verdict && verdict.language) || (q && q.language));
    const shouldSendAck = !decision.skipHoldAck && !chat.customer_id && !(decision.riskFlags || []).includes('abuse');
    const includeSpringFestival = !!(logic.isSpringFestivalInquiry && logic.isSpringFestivalInquiry(customerText));
    const ackText = shouldSendAck
      ? (logic.holdAckReply ? logic.holdAckReply(ackLang, decision.holdKind, { includeSpringFestival }) : 'Thanks, let me confirm this for you and reply shortly.')
      : '';
    let delivered = null;
    if (ackText) {
      delivered = await deliver(chat, chatKey, msgId, [{ type: 'text', text: ackText }], ackText, 'hold_ack', { allowedContext });
    }
    recordLog({
      msgDbId: msgId,
      chatKey,
      chatName: name,
      action: 'hold',
      reason: decision.reason + '｜' + verdict.evidence,
      draft: ackText || verdict.reply,
      messageCount: 0,
    });
    log('WARN', name + '：' + decision.reason);
    // 客户给出具体需求/文件问询/无数据参数/型号数量齐报价才弹强通知（decision.notify 为真）；低精准/风险/挖满 6 轮仍不明的不弹
    const canNotify = !(delivered && delivered.skipped && !delivered.held) && typeof notifyHandoff === 'function';
    const notified = canNotify && decision.notify && cfg.enabled && await notifyHandoff(chat, chatKey, decision.reason, verdict.evidence);
    return { review: decision.reason, notified };
  }
  if (decision.action === 'ask') {
    if (verdict.suppressed) {
      if (decision.retailOrBelowMoq && !chat.customer_id && logic.retailMoqReiterateReply) {
        const fbLang = logic.detectFallbackLanguage
          ? logic.detectFallbackLanguage(customerText, (verdict && verdict.language) || (q && q.language))
          : logic.normalizeReplyLanguage((verdict && verdict.language) || (q && q.language));
        const fallbackRetail = logic.retailMoqReiterateReply(fbLang);
        const deliverAllowed = { ...(allowedContext || {}), allowedPrices: [] };
        const d = await deliver(chat, chatKey, msgId, [{ type: 'text', text: fallbackRetail }], fallbackRetail, 'qualify_ask_low_priority', { allowedContext: deliverAllowed });
        return !!(d && (d.sent || d.dry || d.skipped));
      }
      recordLog({ msgDbId: msgId, chatKey, chatName: name, action: 'skip', reason: '回复草稿重复提问或询问国家' });
      return {review:'草稿重复提问，需人工接手'};
    }
    if (!verdict.reply) {
      recordLog({ msgDbId: msgId, chatKey, chatName: name, action: 'error', reason: 'AI 未生成追问文本' });
      return false;
    }
    sends.push({ type: 'text', text: verdict.reply });
    const askTag = decision.priority === 'low' ? 'qualify_ask_low_priority' : 'qualify_ask';
    const deliverAllowed = decision.retailOrBelowMoq
      ? { ...(allowedContext || {}), allowedPrices: [] }
      : allowedContext;
    const delivered = await deliver(chat, chatKey, msgId, sends, verdict.reply, askTag, { allowedContext: deliverAllowed });
    // 只有成功发出追问才计轮数（M7）：回复为空、发送失败都不耗轮数；成功发出首问后同时标记 forwarderAsked=true
    if (delivered && delivered.sent) {
      try {
        const askedNow = !!(logic.isForwarderFirstAsk && logic.isForwarderFirstAsk(verdict.reply));
        if (askedNow) {
          const curRow = getQualification(chatKey);
          let sig = {};
          try { sig = JSON.parse((curRow && curRow.signals) || '{}'); } catch (e) {}
          sig.forwarderAsked = true;
          state.prepare('UPDATE qualification SET ask_rounds=ask_rounds+1, signals=?, updated_at=? WHERE chat_key=?')
            .run(JSON.stringify(sig), nowStr(), chatKey);
        } else {
          state.prepare('UPDATE qualification SET ask_rounds=ask_rounds+1, updated_at=? WHERE chat_key=?').run(nowStr(), chatKey);
        }
      } catch (e) { log('WARN', '追问轮次+1 失败 ' + name + '：' + (e && e.message)); }
    }
    return !!(delivered && (delivered.sent || delivered.dry || delivered.skipped));
  }
  // send_material：按目的准备素材（现货场景传客户需求文本，优先匹配现货发图池中最相关产品图）
  const material = prepareMaterial(decision.purpose, customerText);
  // 额度/缺素材类 hold 不走“客户给出具体需求”类型的强通知（M3）：不调 notifyHandoff，
  // 否则会占 24 小时去重位并顶着转人工标题弹窗，之后真正的转人工通知会被服务端去重吞掉；
  // AI 已生成的回复有就照常发给客户，不丢弃。
  const holdWithReply = async (reason) => {
    const ackLang = logic.detectFallbackLanguage
      ? logic.detectFallbackLanguage(customerText, (verdict && verdict.language) || (q && q.language))
      : logic.normalizeReplyLanguage((verdict && verdict.language) || (q && q.language));
    const replyText = verdict.reply || (logic.holdAckReply
      ? logic.holdAckReply(ackLang, decision.purpose === 'quote' ? 'quote' : 'default')
      : 'Thanks, let me confirm this for you and reply shortly.');
    const d = replyText
      ? await deliver(chat, chatKey, msgId, [{ type: 'text', text: replyText }], replyText, 'qualify_hold_reply', { allowedContext })
      : null;
    recordLog({ msgDbId: msgId, chatKey, chatName: name, action: 'hold', reason, draft: replyText, messageCount: 0 });
    log('WARN', name + '：' + reason);
    return !!(d && (d.sent || d.dry || d.skipped)) || !replyText;
  };
  if (cfg.qualify.sendMaterialPackage && material.fallback && !material.files.length) {
    return holdWithReply('客户要报价但 materials 中没有报价文件，转人工补正式报价');
  }
  const safeFiles = (cfg.qualify.sendMaterialPackage && material.files.length)
    ? material.files.filter(f => !(logic.isBlockedCatalogOrPriceFile && logic.isBlockedCatalogOrPriceFile(f)))
    : [];
  // 要目录且已判 high，但全目录文件被硬规则拦截（safeFiles 为空）且客户已报批发采购量时：
  // 严禁静默跳过转人工；发送“精选 3–5 款 + 核价”承接语并触发转人工强提醒。
  if (decision.purpose === 'catalog' && safeFiles.length === 0
      && verdict.signals && verdict.signals.quantityGiven
      && !decision.retailOrBelowMoq && decision.priority !== 'low') {
    const ackLang = logic.detectFallbackLanguage
      ? logic.detectFallbackLanguage(customerText, (verdict && verdict.language) || (q && q.language))
      : logic.normalizeReplyLanguage((verdict && verdict.language) || (q && q.language));
    const includeSpringFestival = !!(logic.isSpringFestivalInquiry && logic.isSpringFestivalInquiry(customerText));
    const ackText = logic.holdAckReply
      ? logic.holdAckReply(ackLang, 'curated_catalog', { includeSpringFestival })
      : 'Thanks, I have noted your market positioning and order quantity. Our sales specialist is selecting 3–5 matching models and preparing the quotation for you shortly.';
    const d = await deliver(chat, chatKey, msgId, [{ type: 'text', text: ackText }], ackText, 'hold_ack', { allowedContext });
    recordLog({
      msgDbId: msgId,
      chatKey,
      chatName: name,
      action: 'hold',
      reason: '客户已报批发采购量，不发全目录，转人工精选3-5款并报价｜' + (verdict.evidence || ''),
      draft: ackText,
      messageCount: 0,
    });
    const canNotify = !(d && d.skipped && !d.held) && typeof notifyHandoff === 'function';
    const notified = canNotify && cfg.enabled && await notifyHandoff(chat, chatKey, '客户已报批发采购量，请人工精选3-5款并报价', verdict.evidence);
    return { review: '客户已报批发采购量，请人工精选3-5款并报价', notified };
  }
  const materialLimit = Number(cfg.qualify.dailyMaterialPackages) || 0;
  if (safeFiles.length && materialLimit > 0 && materialPackagesToday() >= materialLimit) {
    return holdWithReply('今日素材包数量已达上限 ' + materialLimit + '，转人工处理');
  }
  const plannedFileCount = safeFiles.length;
  const fileLimit = Number(cfg.qualify.dailyFiles) || 0;
  if (plannedFileCount && fileLimit > 0 && filesSentToday() + plannedFileCount > fileLimit) {
    return holdWithReply('今日文件发送额度不足：计划 ' + plannedFileCount + ' 个，已发 ' + filesSentToday() + '，上限 ' + fileLimit);
  }
  const materialKey = 'material_sent:' + chatKey + ':' + material.kind;
  const resendHours = Math.max(1, Number(cfg.qualify.materialResendHours) || 168);
  if (logic.isCoolingDown(metaGet(materialKey, ''), Date.now(), resendHours * 60)) {
    recordLog({ msgDbId: msgId, chatKey, chatName: name, action: 'skip', reason: '已在 ' + resendHours + ' 小时内发送过 ' + material.kind + ' 素材，避免重复刷屏' });
    log('INFO', name + '：重复素材已抑制（' + material.kind + '）');
    return {review:'已发送过相同素材，未重复发送，请查看客户新问题'};
  }
  for (const f of safeFiles) sends.push({ type: 'file', path: f });
  const caption = verdict.reply || materialCaption(decision.purpose, material);
  if (caption) sends.push({ type: 'text', text: caption });
  if (!sends.length) {
    return holdWithReply('判定精准但无可用素材（materials 目录为空），待人工补素材');
  }
  const delivered = await deliver(chat, chatKey, msgId, sends, caption, 'material:' + material.kind, { allowedContext });
  // 只有全部文件都发成功才置去重 key（M8）：部分失败不置 key，下次可重试/补发，
  // 否则 168 小时内同一素材被去重抑制，剩余文件永远发不出去
  if (delivered && delivered.sent) {
    const allFilesOk = !plannedFileCount || Number(delivered.sentFiles || 0) >= plannedFileCount;
    if (allFilesOk) metaSet(materialKey, nowStr());
    else log('WARN', name + '：素材包部分文件发送失败（成功 ' + Number(delivered.sentFiles || 0) + '/' + plannedFileCount + '），未置去重，下次可补发');
  }
  return !!(delivered && (delivered.sent || delivered.dry || delivered.skipped));
}

function materialCaption(purpose, material) {
  if (material.fallback) return 'We are preparing the formal quotation and will send it to you shortly. Here is our product information for your reference first.';
  return '';
}

/** 组装给 AI 的判定上下文：客户档案 + 最近对话 + 客户关注产品 */
function buildJudgeContext(item, chat, hitSensitive, existingQual) {
  let profile = chat.name || chat.phone || '未绑定客户';
  let uid = Number(cookieUserId) || 0;
  if (!uid) {
    try { const a = crm.prepare('SELECT user_id FROM wa_accounts WHERE id=?').get(chat.account_id); uid = a ? Number(a.user_id) : 0; } catch (e) {}
  }
  if (chat.customer_id) {
    try {
      const cu = crm.prepare('SELECT company_name,name_en,country,industry,status,source,contact_person,notes FROM customers WHERE id=?').get(chat.customer_id);
      if (cu) {
        profile = [cu.company_name, cu.name_en, cu.country, cu.industry, cu.source, cu.status, cu.contact_person]
          .filter(Boolean).join(' / ') || profile;
        if (cu.notes) profile += '｜客户备注：' + String(cu.notes).slice(0, 500);
      }
    } catch (e) {}
    try {
      const qs = crm.prepare(`SELECT product_name_en, product_name, MAX(quote_date) AS d
        FROM quote_history WHERE customer_id=? GROUP BY product_name_en, product_name ORDER BY d DESC LIMIT 5`).all(chat.customer_id);
      if (qs.length) profile += '｜历史报价产品：' + qs.map(x => (x.product_name_en || x.product_name)).join(', ');
    } catch (e) {}
    try {
      const ds = crm.prepare(`SELECT COUNT(*) n, MAX(issue_date) last_date,
        SUM(CASE WHEN status IN ('已确认','已完成') THEN 1 ELSE 0 END) confirmed
        FROM documents WHERE customer_id=? AND user_id=? AND doc_type IN ('pi','so','ci')`).get(chat.customer_id, uid);
      if (ds && Number(ds.n) > 0) profile += '｜历史商业单据：' + Number(ds.n) + ' 张，已确认/完成 ' + (Number(ds.confirmed) || 0) + ' 张，最近 ' + (ds.last_date || '未知');
    } catch (e) {}
    try {
      const ps = crm.prepare(`SELECT COUNT(*) n, COALESCE(SUM(pr.amount),0) total, MAX(pr.paid_at) last_paid
        FROM payment_records pr JOIN documents d ON d.id=pr.doc_id
        WHERE d.customer_id=? AND d.user_id=?`).get(chat.customer_id, uid);
      if (ps && Number(ps.n) > 0) profile += '｜历史收款：' + Number(ps.n) + ' 笔，合计 ' + Number(ps.total || 0) + '，最近 ' + (ps.last_paid || '未知');
    } catch (e) {}
  } else {
    profile += '｜尚未绑定CRM客户，不能使用历史成交/收款作硬证据';
  }
  const adBits = [];
  if (chat.ad_title) adBits.push('标题=' + String(chat.ad_title).slice(0, 200));
  if (chat.ad_body) adBits.push('广告正文=' + String(chat.ad_body).slice(0, 700));
  if (chat.ad_source_id) adBits.push('广告ID=' + String(chat.ad_source_id));
  if (adBits.length) profile += '｜存在 Meta 广告归因，不能据此核验客户身份';
  if (hitSensitive && hitSensitive.length) profile += '｜客户消息命中词：' + hitSensitive.join('、');
  let transcript = '';
  let hasOutgoing = false;
  let previousQuestions = [];
  let previousReplies = [];
  let customerQueryParts = [item.text || '', chat.ad_title || '', chat.ad_body || ''];
  const recentCustomerLines = [];
  try {
    const rows = crm.prepare(`SELECT from_me, kind, text, translated, transcription FROM wa_messages
      WHERE account_id=? AND chat_jid=? ORDER BY id DESC LIMIT 20`).all(item.account_id, item.chat_jid).reverse();
    transcript = rows.map(m => {
      const fromMe = Number(m.from_me) === 1;
      const kind = String(m.kind || 'text');
      let body = String(m.text || '').trim();
      if (kind === 'image' && (!body || body === '[图片]')) body = '[客户发来产品图片]';
      else if (kind === 'image') body = '[图片附言] ' + body;
      else if (kind === 'audio' && (m.transcription || m.translated) && !/([a-zA-Z\u4e00-\u9fff])\1{4,}/.test(m.translated)) {
        body = '[语音转写] ' + String(m.transcription || m.translated).trim();
      }
      if (!fromMe && item.mediaOnly && m===rows.at(-1)) body=item.text;
      if (!fromMe && body && !KIND_LABEL_TEXTS.has(body)) {
        customerQueryParts.push(body);
        if (!/^\[客户/.test(body)) recentCustomerLines.push(body);
      }
      if (fromMe && body) previousReplies.push(body.slice(0, 220));
      return (fromMe ? '我方' : '客户') + '：' + body.slice(0, 500);
    }).join('\n');
    hasOutgoing = !!crm.prepare('SELECT 1 FROM wa_messages WHERE account_id=? AND chat_jid=? AND from_me=1 LIMIT 1')
      .get(item.account_id, item.chat_jid);
    if (hasOutgoing) {
      const asked = crm.prepare(`SELECT text FROM wa_messages WHERE account_id=? AND chat_jid=? AND from_me=1
        AND (instr(text,'?')>0 OR instr(text,'？')>0 OR instr(text,'؟')>0) ORDER BY id DESC LIMIT 40`)
        .all(item.account_id, item.chat_jid);
      previousQuestions = [...new Set(asked.flatMap(row => row.text.match(/[^.!?\n。！？؟]+[?？؟]/g) || [])
        .map(question => question.trim().slice(-280)))].slice(0, 40);
    }
  } catch (e) { transcript = '客户最新消息：' + item.text; }

  let knownFacts = '';
  let prevSignals = {};
  if (existingQual) {
    const bits = [];
    if (existingQual.purpose && existingQual.purpose !== 'other') bits.push('已知目的=' + existingQual.purpose);
    if (Number(existingQual.ask_rounds) > 0) bits.push('已追问轮数=' + existingQual.ask_rounds);
    try {
      const s = JSON.parse(existingQual.signals || '{}');
      prevSignals = s && typeof s === 'object' ? s : {};
      if (s.buyerRole && s.buyerRole !== 'unknown') bits.push('已确认客户角色=' + s.buyerRole);
      if (s.productSpecific) bits.push('产品已具体');
      if (s.destinationGiven) bits.push('目的地已给');
      if (s.quantityGiven) bits.push('数量已给');
      if (s.importExperience && s.importExperience !== 'unknown') bits.push('中国采购经验=' + s.importExperience);
      if (s.forwarderWarehouse === 'provided') bits.push('货代仓筛选=已提供货代仓（正常优先级，无需重问）');
      else if (s.forwarderWarehouse === 'none') bits.push('货代仓筛选=无货代仓（已降为低优先级，严禁反复追问进口经验或货代仓）');
      else if (s.forwarderWarehouse === 'evaded') bits.push('货代仓筛选=回避未答（已降为低优先级，严禁反复追问进口经验或货代仓）');
      else if (s.forwarderAsked) bits.push('货代仓首问=已问过（严禁重复追问进口经验或货代仓）');
      if (s.retailOrBelowMoq) bits.push('零售/低于MOQ200筛选=低优先级（仅确认是否批发/进口批量，不走正式批发报价转人工）');
      if (Number(s.orderQuantityPcs) > 0) bits.push('历史提及数量=' + Number(s.orderQuantityPcs) + ' pcs');
    } catch (e) {}
    if (existingQual.evidence) bits.push('上轮依据=' + String(existingQual.evidence).slice(0, 200));
    knownFacts = bits.join('；');
  }
  const customerOnlyText = recentCustomerLines.concat(item.text || '').filter(Boolean).join('\n');
  const positioningHint = contextHelper && contextHelper.detectPositioningHint
    ? contextHelper.detectPositioningHint(customerOnlyText)
    : '';
  if (positioningHint) {
    knownFacts = [knownFacts, '已确认市场定位=' + positioningHint + '（严禁再次反问高端或大众定位）'].filter(Boolean).join('；');
  }
  const prevForwarder = ['provided', 'none', 'evaded', 'unknown'].includes(String(prevSignals.forwarderWarehouse || ''))
    ? String(prevSignals.forwarderWarehouse) : 'unknown';
  const forwarderAsked = !!(prevSignals.forwarderAsked || (logic.hasAskedForwarderQuestion && logic.hasAskedForwarderQuestion(previousQuestions)));
  const customerProvidedForwarder = !!(logic.hasForwarderMention && logic.hasForwarderMention(customerOnlyText));
  const customerNoForwarder = !!(logic.FORWARDER_NONE_RE && logic.FORWARDER_NONE_RE.test(customerOnlyText));
  const curQtyPcs = logic.extractOrderQuantityPcs ? logic.extractOrderQuantityPcs(item.text || '') : null;
  const customerBelowMoq = curQtyPcs !== null && curQtyPcs < (logic.MOQ_MIN_PCS || 200);
  const customerIsEndUser = !!(logic.isEndUserText && logic.isEndUserText(item.text || ''));
  const upgradedToWholesale = curQtyPcs !== null && curQtyPcs >= (logic.MOQ_MIN_PCS || 200) && !customerIsEndUser;
  const retailLowPriority = !upgradedToWholesale && (customerBelowMoq || customerIsEndUser || !!prevSignals.retailOrBelowMoq);
  const needsRetailMoqReply = (customerBelowMoq || customerIsEndUser)
    && !(logic.hasAskedRetailMoqQuestion && logic.hasAskedRetailMoqQuestion(previousQuestions));
  const needsForwarderFirstAsk = !needsRetailMoqReply && !retailLowPriority && !forwarderAsked && prevForwarder === 'unknown'
    && !customerProvidedForwarder && !customerNoForwarder
    && !(existingQual && existingQual.status === 'qualified');
  const forwarderLowPriority = prevForwarder === 'none' || prevForwarder === 'evaded';
  const businessContext = contextHelper.formatBusinessContext(crm, customerQueryParts.filter(Boolean).join(' '));
  return {
    customerText: item.text,
    recentCustomerText: recentCustomerLines.slice(-3).join('\n') || item.text,
    adContext: adBits.join('\n'),
    transcript,
    customerProfile: profile,
    numberRegion: logic.phoneNumberRegion(chat),
    hasOutgoing,
    previousQuestions,
    previousReplies: previousReplies.slice(-5),
    knownFacts,
    businessContext,
    positioningGiven: !!positioningHint,
    needsRetailMoqReply,
    retailLowPriority,
    needsForwarderFirstAsk,
    forwarderAsked,
    forwarderLowPriority,
  };
}

/** 统一投递：观察模式只记不发；真实模式逐条发送并二次确认
 * 唯一发送出口：v1 回复、v2 追问、v2 素材包、跟进轮次全部走这里。
 * opts.skipHumanCheck=true 仅跟进轮次用（跟进前已单独做人工接手判断；最后一条
 * 我方消息可能是上轮自动追问，不能按“人工已回”拦截）。置顶检查永远不跳过。
 */
async function deliver(chat, chatKey, msgId, sends, summary, tag, opts) {
  if (!cfg.enabled) {
    recordLog({ msgDbId: msgId, chatKey, chatName: chat.name, action: 'dry', reason: '观察模式未发送' + (tag ? '｜' + tag : ''), draft: summary });
    log('OBSERVE', (chat.name || item_jid(chat)) + ' → [' + (tag || 'msg') + '] ' + String(summary || '').slice(0, 120));
    return { sent: false, dry: true };
  }
  // 发送前二次确认，不采用生成草稿时的绑定状态。
  function skipBound() {
    recordLog({ msgDbId: msgId, chatKey, chatName: chat.name, action: 'skip', reason: BOUND_REASON });
    return { sent: false, skipped: true };
  }
  const freshChat = getChat(chat.account_id, chat.jid);
  if (!freshChat || isBlockedChat(freshChat)) return { sent: false, skipped: true };
  if (isCustomerBound(crm, freshChat)) return skipBound();
  if (typeof isBotDisabled === 'function' && isBotDisabled(crm, freshChat)) {
    recordLog({ msgDbId: msgId, chatKey, chatName: chat.name, action: 'skip', reason: BOT_OFF_REASON });
    return { sent: false, skipped: true };
  }
  if (logic.isPinned(freshChat) || isRelatedPinned(freshChat)) {
    recordLog({ msgDbId: msgId, chatKey, chatName: chat.name, action: 'skip', reason: '发送前被置顶，放弃' });
    log('INFO', (chat.name || chat.jid) + ' 发送前被置顶，放弃');
    return { sent: false, skipped: true };
  }
  const freshLast = getLastMsg(chat.account_id, chat.jid);
  const humanActive = typeof humanTookOver === 'function' && humanTookOver(chat, chatKey);
  if (humanActive) {
    recordLog({ msgDbId: msgId, chatKey, chatName: chat.name, action: 'skip', reason: '发送前检测到人工已接手，放弃' });
    return { skipped: true };
  }
  if (freshLast && (opts?.skipHumanCheck
      ? (Number(getLastCustomerMsg(chat.account_id,chat.jid)?.id)!==Number(msgId))
      : afterCustomer(chat,msgId))) return {skipped:true};
  const unsafeText = sends.filter(s => s.type === 'text').map(s => logic.unsafeDraft(s.text, opts?.allowedContext)).find(Boolean);
  const unsafeFile = sends.filter(s => s.type === 'file')
    .map(s => (logic.isBlockedCatalogOrPriceFile && logic.isBlockedCatalogOrPriceFile(s.path)) ? '含全目录/价目表文件，禁止自动发送' : '')
    .find(Boolean);
  const unsafe = unsafeText || unsafeFile;
  if (unsafe && tag !== FACEBOOK_CLOSING_TAG) {
    recordLog({ msgDbId: msgId, chatKey, chatName: chat.name, action: 'hold', reason: unsafe + '，已拦截并转人工', draft: summary });
    log('WARN', (chat.name || chat.jid) + ' 发送出口硬拦截：' + unsafe + '，转人工');
    if (cfg.enabled && typeof notifyHandoff === 'function') {
      const note = opts?.skipHumanCheck ? '跟进草稿已拦截' : '自动回复命中发送出口拦截，请人工跟进';
      await notifyHandoff(chat, chatKey, unsafe, note, !!opts?.skipHumanCheck);
    }
    return { skipped: true, held: true, reason: unsafe };
  }
  const job=queue?.get(chatKey);
  if (job && job.last_customer_id!==msgId) return {skipped:true};
  if (job && job.last_customer_id===msgId) queue.sending(job);
  let expected=freshLast?.id;
  const changed=()=>getLastMsg(chat.account_id,chat.jid)?.id!==expected;
  let sentCount = 0, sentTexts = 0, sentFiles = 0, lastErr = '';
  for (let i = 0; i < sends.length; i++) {
    // 多条素材包逐条发：每条发送前都重新读库查置顶，客户中途被置顶就停下不再发
    if (i > 0) {
      const recheck = getChat(chat.account_id, chat.jid);
      if (!recheck || isBlockedChat(recheck)) break;
      if (isCustomerBound(crm, recheck)) {
        if (!sentCount) return skipBound();
        lastErr = BOUND_REASON;
        break;
      }
      if (typeof isBotDisabled === 'function' && isBotDisabled(crm, recheck)) {
        if (!sentCount) return { sent: false, skipped: true };
        lastErr = BOT_OFF_REASON;
        break;
      }
      if (logic.isPinned(recheck) || isRelatedPinned(recheck)) {
        recordLog({ msgDbId: msgId, chatKey, chatName: chat.name, action: 'skip', reason: '素材包发送中被置顶，剩余 ' + (sends.length - i) + ' 条放弃' });
        log('INFO', (chat.name || chat.jid) + ' 素材包发送中被置顶，剩余放弃');
        break;
      }
    }
    if (changed()) {
      if (!sentCount) return {skipped:true};
      break;
    }
    const s = sends[i];
    let r = s.type === 'file' ? await sendFile(chat.id, s.path, '') : await sendText(chat.id, s.text);
    if (r.body?.error === BLOCKED_ERROR) {
      if (!sentCount) return {skipped:true};
      break;
    }
    let ok = r.status === 200 && r.body && r.body.ok === true;
    if (!ok && /发送太快|rate.?limit/i.test(String((r.body && r.body.error) || ''))) {
      await sleep(1500);
      const retryChat = getChat(chat.account_id, chat.jid);
      if (!retryChat || isBlockedChat(retryChat) || logic.isPinned(retryChat) || isRelatedPinned(retryChat) || (typeof isBotDisabled === 'function' && isBotDisabled(crm, retryChat))) {
        if (!sentCount) return { sent: false, skipped: true };
        break;
      }
      if (isCustomerBound(crm, retryChat)) {
        if (!sentCount) return skipBound();
        lastErr = BOUND_REASON;
        break;
      }
      if (changed() || (!sentCount && !opts?.skipHumanCheck && afterCustomer(chat,msgId))) {
        if (!sentCount) return {skipped:true};
        break;
      }
      r = s.type === 'file' ? await sendFile(chat.id, s.path, '') : await sendText(chat.id, s.text);
      ok = r.status === 200 && r.body && r.body.ok === true;
    }
    if (r.body?.error === BOUND_REASON) {
      if (!sentCount) return skipBound();
      lastErr = BOUND_REASON;
      break;
    }
    if (ok) {
      sentCount++;
      if (r.body.message_id) {
        expected=Number(r.body.message_id);
        metaSet('last_out_id:'+chatKey,expected);
      }
      if (s.type === 'file') sentFiles++;
      else sentTexts++;
    }
    else { lastErr = (r.body && r.body.error) || ('HTTP ' + r.status); break; }
    if (i < sends.length - 1) await sleep(s.type === 'file' ? 650 : 350);
  }
  if (sentCount > 0) {
    metaSet('last_reply:' + chatKey, nowStr());
    recordLog({ msgDbId: msgId, chatKey, chatName: chat.name, action: 'sent', reason: '成功 ' + sentCount + '/' + sends.length + (tag ? '｜' + tag : ''), draft: summary, messageCount: sentTexts, fileCount: sentFiles });
    log('SENT', (chat.name || chat.jid) + ' → ' + sentCount + ' 条' + (lastErr ? '（部分失败：' + lastErr + '）' : ''));
    return { sent: true, sentCount, sentTexts, sentFiles, error: lastErr };
  } else {
    recordLog({ msgDbId: msgId, chatKey, chatName: chat.name, action: 'error', reason: '全部发送失败：' + lastErr });
    log('ERROR', '发送失败 ' + (chat.name || chat.jid) + '：' + lastErr);
    if (job && /发送太快|rate.?limit|未连接|未登录|离线|尚未就绪|未就绪|HTTP (401|429)/i.test(lastErr)) queue.wait(job,Date.now(),'发送失败');
    return { sent: false, sentCount: 0, sentTexts: 0, sentFiles: 0, error: lastErr };
  }
}

function item_jid(chat) { return chat.jid || chat.phone || ''; }

function ownsChat(chat) {
  try {
    const r = crm.prepare('SELECT user_id FROM wa_accounts WHERE id=?').get(chat.account_id);
    return !!(r && Number(r.user_id) === cookieUserId);
  } catch (e) { return false; }
}

/* ---------------- 素材准备（v2） ---------------- */
function materialsDir() {
  if (customMaterialsDir) return customMaterialsDir;
  return path.join(DIR, (cfg.qualify && cfg.qualify.materialsDir) || 'materials');
}

/** 找画册文件：优先配置指定，否则取目录里第一个 PDF/图片 */
function findCatalogFile() {
  const q = cfg.qualify || {};
  const dir = materialsDir();
  if (!fs.existsSync(dir)) return '';
  if (q.catalogFile) {
    const p = path.join(dir, q.catalogFile);
    if (fs.existsSync(p)) return p;
  }
  const exts = ['.pdf', '.jpg', '.jpeg', '.png', '.webp'];
  const files = fs.readdirSync(dir)
    .filter(f => exts.includes(path.extname(f).toLowerCase()) && !/^stock[\\/]/.test(f))
    .sort();
  return files.length ? path.join(dir, files[0]) : '';
}

/** 找现货图片：优先从 products 表标记了 ready_stock=1 的现货发图池按客户需求智能匹配；若未标记则回退 materials/stock 目录或最近更新产品图 */
function findStockImages(queryText) {
  const q = cfg.qualify || {};
  const stockLimit = logic.stockCap(q.maxStockImages);
  const limitStock = list => list.slice(0, stockLimit);
  const resolveImg = (img) => {
    const s = String(img || '').trim();
    if (!s) return '';
    if (testTransport && testTransport.assetRoot) {
      const fromRoot = path.resolve(testTransport.assetRoot, s.replace(/^\//, ''));
      if (fs.existsSync(fromRoot)) return fromRoot;
    }
    const abs = path.resolve(DIR, '..', s.replace(/^\//, ''));
    return fs.existsSync(abs) ? abs : '';
  };

  // 1) 优先读 CRM 产品库「现货发图池（ready_stock=1）」，并按客户聊到的关键词智能挑图
  if (q.stockFromProducts !== false && crm) {
    try {
      const hasReadyCol = crm.prepare('PRAGMA table_info(products)').all().some(c => c.name === 'ready_stock');
      if (hasReadyCol) {
        const readyRows = crm.prepare(`
          SELECT p.id, p.name, p.name_en, p.model, p.color, p.material, p.finish, p.positioning, p.image, p.stock,
                 c.name AS category_name
          FROM products p LEFT JOIN product_categories c ON c.id=p.category_id
          WHERE COALESCE(p.ready_stock,0)=1 AND COALESCE(p.image,'')<>'' AND COALESCE(p.status,'在售')<>'停产'
          ORDER BY p.updated_at DESC, p.id DESC
          LIMIT 200
        `).all();
        if (readyRows.length) {
          const terms = queryText && contextHelper && contextHelper.extractSearchTerms ? contextHelper.extractSearchTerms(queryText) : [];
          const scored = readyRows.map(p => {
            const hay = [p.name, p.name_en, p.model, p.color, p.material, p.finish, p.positioning, p.category_name].filter(Boolean).join(' ').toLowerCase();
            let score = 0;
            for (const t of terms) if (hay.includes(t)) score += t.length > 2 ? 5 : 2;
            return { p, score, abs: resolveImg(p.image) };
          }).filter(x => x.abs);
          scored.sort((a, b) => b.score - a.score || (Number(b.p.stock) > 0 ? 1 : 0) - (Number(a.p.stock) > 0 ? 1 : 0) || b.p.id - a.p.id);
          const picked = [...new Set(scored.map(x => x.abs))];
          if (picked.length) return limitStock(picked);
        }
      }
    } catch (e) { log('WARN', '读取现货发图池失败：' + e.message); }
  }

  // 2) 回退 materials/stock 目录（含 PDF 优先规则）
  const out = [];
  const stockDir = path.join(materialsDir(), 'stock');
  if (fs.existsSync(stockDir)) {
    const files = fs.readdirSync(stockDir).sort();
    const pdfs = files.filter(f => path.extname(f).toLowerCase() === '.pdf');
    const images = files.filter(f => ['.jpg', '.jpeg', '.png', '.webp'].includes(path.extname(f).toLowerCase()));
    // 现货目录有 PDF 时默认优先发 PDF；没有 PDF 才回退发送图片。
    const selected = q.stockPreferPdf !== false && pdfs.length ? pdfs : pdfs.concat(images);
    for (const f of selected) out.push(path.join(stockDir, f));
  }
  if (out.length || !q.stockFromProducts) return limitStock(out);

  // 3) 兜底：按 stockProductIds 或最近更新的产品图
  try {
    let rows;
    const ids = String(q.stockProductIds || '').split(',').map(s => parseInt(s, 10)).filter(Boolean);
    if (ids.length) {
      const ph = ids.map(() => '?').join(',');
      rows = crm.prepare(`SELECT image FROM products WHERE id IN (${ph}) AND COALESCE(image,'')<>''`).all(...ids);
    } else {
      const sql = `SELECT image FROM products WHERE COALESCE(image,'')<>'' ORDER BY updated_at DESC` + (stockLimit > 0 ? ' LIMIT ?' : '');
      rows = stockLimit > 0 ? crm.prepare(sql).all(stockLimit) : crm.prepare(sql).all();
    }
    for (const r of rows) {
      const abs = resolveImg(r.image);
      if (abs) out.push(abs);
    }
  } catch (e) { log('WARN', '读取产品图片失败：' + e.message); }
  return limitStock(out);
}

/** 按目的准备素材文件列表 */
function prepareMaterial(purpose, queryText) {
  const p = logic.normalizePurpose(purpose);
  if (p === 'stock') return { kind: 'stock', files: findStockImages(queryText) };
  if (p === 'quote') {
    // 报价：若 materials 里有专门报价文件就用，否则回落到画册（并提示人工补正式报价）
    const dir = materialsDir();
    const quoteFile = ['quote.pdf', 'quotation.pdf', '报价单.pdf', 'quote.jpg', 'quotation.jpg']
      .map(f => path.join(dir, f)).find(f => fs.existsSync(f));
    if (quoteFile) return { kind: 'quote', files: [quoteFile] };
    return { kind: 'quote', files: [], fallback: true };
  }
  // catalog / other 都发画册
  return { kind: 'catalog', files: findCatalogFile() ? [findCatalogFile()] : [] };
}

async function draftOf(chatId) {
  const r = await apiGet('/api/wa/draft?chat_id=' + encodeURIComponent(chatId));
  const b = r.body || {};
  if (r.status === 200 && b.ok === true && b.text) return { ok: true, text: String(b.text).trim() };
  if (b.locationBlocked === true) return { ok: false, error: LOCATION_ERROR, locationBlocked: true };
  return { ok: false, error: b.error || ('HTTP ' + r.status) };
}

/* ---------------- 主动跟进轮次（只跟进未置顶会话） ---------------- */
let inFollowup = false;
async function followupTick() {
  const fcfg = cfg.followup || {};
  if (!fcfg.enabled) return;
  if (inFollowup) return;
  const checkMin = Math.max(1, Number(fcfg.checkMinutes) || 15);
  const lastPass = metaGet('last_followup_pass', '');
  if (lastPass) {
    const t = logic.parseTs(lastPass);
    if (t !== null && Date.now() - t < checkMin * 60 * 1000) return;
  }
  inFollowup = true;
  try {
    metaSet('last_followup_pass', nowStr());
    const rows = state.prepare(`SELECT chat_key, status, language, risk_flags, updated_at, precision, confidence, signals, priority FROM qualification WHERE status IN ('pending','qualified')`).all();
    const concurrency = Math.max(1, Math.min(5, Number(cfg.concurrency) || 3));
    let idx = 0;
    const workers = Array.from({ length: Math.min(concurrency, rows.length) }, async () => {
      while (running && idx < rows.length) {
        const q = rows[idx++];
        try { await processFollowup(q, fcfg); }
        catch (e) { log('ERROR', '跟进会话异常 ' + q.chat_key + '：' + (e && e.message)); }
      }
    });
    await Promise.all(workers);
  } finally {
    inFollowup = false;
  }
}

async function processFollowup(q, fcfg) {
  let qualificationSignals = {};
  try { qualificationSignals = JSON.parse(q.signals || '{}'); } catch (e) {}
  const chatKey = q.chat_key;
  let manualQueued=false;
  const clearManual = () => {
    if (manualQueued) state.prepare("UPDATE followup SET manual_requested=0,next_followup_at='',target_msg_id=0,updated_at=? WHERE chat_key=?").run(nowStr(), chatKey);
  };
  const minHighConf = Number(cfg.qualify?.minHighConfidence) || 0.82;
  if (q.priority === 'low' || qualificationSignals.priority === 'low'
    || q.precision !== 'high' || Number(q.confidence) < minHighConf
    || qualificationSignals.purchaseIntent !== 'clear'
    || !(qualificationSignals.productSpecific || qualificationSignals.existingCustomer)) {
    const pending=state.prepare('SELECT manual_requested FROM followup WHERE chat_key=?').get(chatKey);
    manualQueued=Number(pending?.manual_requested)===1;
    if(!manualQueued)return;
  }
  const parts = String(chatKey).split(':');
  const accountId = Number(parts[0]);
  const jid = parts.slice(1).join(':');
  if (!accountId || !jid) return;
  const chat = getChat(accountId, jid);
  if (!chat || isBlockedChat(chat) || isCustomerBound(crm, chat) || (typeof isBotDisabled === 'function' && isBotDisabled(crm, chat))) {
    clearManual();
    return;
  }
  const fu = getFollowup(chatKey) || {};
  manualQueued=Number(fu.manual_requested)===1;
  // 置顶客户绝不跟进（每次重新读库，不用缓存状态；含 CRM 置顶与 WhatsApp 端置顶及同号关联会话）
  if (logic.isPinned(chat) || isRelatedPinned(chat) || (cfg.skipGroups && Number(chat.is_group)===1)) {
    clearManual();
    return;
  }
  if (cookieUserId && !ownsChat(chat)) {
    clearManual();
    return;
  }
  if(manualQueued && logic.parseTs(fu.next_followup_at)>Date.now()) return;
  // 只跟进自动回复已经接手过的会话（之前发过自动消息），没碰过的不要主动打扰
  if (queue.get(chatKey) || Number(metaGet('ai_pause_until','0'))>Date.now()) return;
  const engaged = state.prepare("SELECT COUNT(*) AS n FROM sent_log WHERE chat_key=? AND action='sent'").get(chatKey);
  if (!manualQueued && (!engaged || Number(engaged.n) === 0)) return;
  // 拒接抑制期内不跟进
  if (fu.not_interested_until && String(fu.not_interested_until) > nowStr()) {
    clearManual();
    return;
  }
  // AI 判过明确无采购意向且在 14 天内 → 不跟进
  try {
    const flags = JSON.parse(q.risk_flags || '[]');
    if (logic.hasBlockingRisk(flags)) { clearManual(); return; }
    if (flags.includes('no_purchase_intent')) {
      const upd = logic.parseTs(q.updated_at || '');
      if (upd !== null && Date.now() - upd < 14 * 86400000) { clearManual(); return; }
    }
  } catch (e) {}
  // 人工已接手 → 停下
  if (humanTookOver(chat, chatKey)) { clearManual(); return; }
  const lastCustomer = getLastCustomerMsg(accountId, jid);
  if (!lastCustomer || Number(lastCustomer.id)>Number(metaGet('cursor','0'))) return;
  if (manualQueued && Number(fu.target_msg_id)!==Number(lastCustomer.id)) {
    clearManual();
    log('INFO','人工加入跟进任务已过期，会话出现新消息 '+(chat.name||jid));
    return;
  }
  // Never follow up on an incoming turn nobody delivered a reply for.
  if (!manualQueued && !state.prepare("SELECT 1 FROM sent_log WHERE chat_key=? AND msg_db_id=? AND action='sent' LIMIT 1").get(chatKey,lastCustomer.id)) return;
  if (logic.isRefusal(lastCustomer.text) || logic.HARD_STOP_RE.test(lastCustomer.text || '')) { clearManual(); return; }
  const priorInvitation = sentFacebookInvitation(chatKey);
  if (Number(priorInvitation?.msg_db_id) === Number(lastCustomer.id)) return;
  if (state.prepare("SELECT 1 FROM sent_log WHERE chat_key=? AND msg_db_id=? AND action='hold' AND reason LIKE 'AI 连续判定失败%'").get(chatKey, lastCustomer.id)) return;
  const draftBlocked = !!state.prepare("SELECT 1 FROM sent_log WHERE chat_key=? AND msg_db_id=? AND action='skip' AND reason=? LIMIT 1")
    .get(chatKey, lastCustomer.id, FOLLOWUP_QUESTION_BLOCKED);
  const silence = logic.silenceHours(lastCustomer.ts, Date.now());
  const minSilence = Number(fcfg.minSilenceHours) || 24;
  const maxFollowups = Number(fcfg.maxFollowups) || 2;
  if (draftBlocked && !manualQueued && (silence === null || silence < minSilence * (maxFollowups + 1))) return;
  const lastFuAt = fu.last_followup_at || (draftBlocked ? lastAutoReplyAt(chatKey) : '');
  const silenceSinceFu = lastFuAt ? logic.silenceHours(lastFuAt, Date.now()) : null;
  const due = manualQueued ? {due:true,kind:'followup',reason:'人工加入漏回跟进队列'} : logic.followupDue({
    followupsSent: draftBlocked ? maxFollowups : Number(fu.followups_sent) || 0,
    closingSent: !!fu.closing_sent,
    silenceHours: silence,
    silenceSinceFollowupHours: silenceSinceFu,
  }, fcfg);
  if (!due.due) return;
  if (due.kind === 'closing' && priorInvitation) return;
  // 与回复共用同一套冷却和每天限额
  const nextDay=()=>{const d=new Date();d.setHours(24,0,5,0);return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')+' '+String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0')+':'+String(d.getSeconds()).padStart(2,'0');};
  const dailyLimit=Number(cfg.dailyLimit)||300;
  const followupCap=Math.max(1,Math.floor(dailyLimit*(Number(cfg.followupDailySharePercent)||30)/100));
  let campaignReserve=0;
  try { campaignReserve=require('../src/springFestivalCampaign').reservation(state); } catch(e) {}
  const normalFollowupCap=Math.max(0,followupCap-campaignReserve);
  const sentFollowups=Number(state.prepare("SELECT COUNT(*) n FROM sent_log WHERE action='sent' AND reason LIKE '%followup:%' AND reason NOT LIKE '%campaign:spring-festival-2027%' AND substr(at,1,10)=?").get(todayStr()).n)||0;
  if (sentFollowups>=normalFollowupCap) {
    state.prepare("UPDATE followup SET next_followup_at=?,updated_at=? WHERE chat_key=?").run(nextDay(),nowStr(),chatKey);
    log('INFO','跟进排队 '+(chat.name||jid)+'：达到今日可用跟进额度 '+sentFollowups+'/'+normalFollowupCap+'（活动预留 '+campaignReserve+'）');
    return;
  }
  const quotaHit = logic.quotaExceeded(sentToday(), dailyLimit) ||
    (!chatSentToday(chatKey) && Number(cfg.dailyUniqueCustomers) > 0 && sentCustomersToday() >= Number(cfg.dailyUniqueCustomers));
  if (quotaHit) {
    state.prepare("UPDATE followup SET next_followup_at=?,updated_at=? WHERE chat_key=?").run(nextDay(),nowStr(),chatKey);
    log('INFO','跟进排队 '+(chat.name||jid)+'：已达总发送额度');
    return;
  }
  const coolingUntil=logic.parseTs(lastAutoReplyAt(chatKey))+(Number(cfg.cooldownMinutes)||0)*60000;
  if (coolingUntil>Date.now()) {
    const d=new Date(coolingUntil);
    const dueLocal=d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')+' '+String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0')+':'+String(d.getSeconds()).padStart(2,'0');
    state.prepare("UPDATE followup SET next_followup_at=?,updated_at=? WHERE chat_key=?").run(dueLocal,nowStr(),chatKey);
    return;
  }
  const decision = logic.chooseDecision({
    pinned: logic.isPinned(chat) || isRelatedPinned(chat),
    human: false,
    cooling: false,
    quota: false,
    sensitive: [],
  });
  if (decision.action !== 'send') {
    log('INFO', '跟进跳过 ' + (chat.name || jid) + '：' + decision.reason);
    return;
  }
  // 生成跟进内容：角度轮换 + 避开已发过的内容
  const angle = due.kind === 'closing' ? 'closing' : (Number(fu.followups_sent) === 0 ? 'new' : 'offer');
  let gen;
  let allowedContext = null;
  if (angle === 'closing') {
    gen = { ok: true, text: logic.facebookInvitation(q.language) };
  } else {
    const ctx = buildJudgeContext({ account_id: accountId, chat_jid: jid, text: lastCustomer.text }, chat, [], q);
    allowedContext = logic.extractAllowedContext ? logic.extractAllowedContext(ctx.businessContext) : { allowedUrls: [], allowedPrices: [] };
    try {
      const contactRows = crm.prepare("SELECT value FROM settings WHERE key IN ('company.tel','company.wechat')").all();
      const phones = contactRows.map(r => String(r.value || '').trim()).filter(Boolean);
      if (phones.length) allowedContext.allowedPhones = phones;
    } catch (e) {}
    if (logic.PAYMENT_SECURITY_RE.test(ctx.transcript || '')) {
      recordLog({ msgDbId: lastCustomer.id, chatKey, chatName: chat.name, action: 'hold', reason: '对话涉及付款安全或收款信息，需人工核实' });
      log('WARN', '跟进跳过 ' + (chat.name || jid) + '：对话涉及付款安全，转人工');
      clearManual();
      return;
    }
    const prevRows = state.prepare("SELECT draft FROM sent_log WHERE chat_key=? AND action='sent' AND reason LIKE '%followup:%' AND COALESCE(draft,'')<>'' ORDER BY id DESC LIMIT 5").all(chatKey);
    const previousTexts = [...new Set([fu.last_followup_text, ...prevRows.map(r => r.draft)].filter(Boolean))];
    gen = await require('./qualify').generateFollowup({
      ...ctx,
      language: q.language || 'en',
      angle,
      previousTexts,
    });
  }
  if (gen.suppressed) {
    recordLog({ msgDbId: lastCustomer.id, chatKey, chatName: chat.name, action: 'skip', reason: FOLLOWUP_QUESTION_BLOCKED });
    clearManual();
    return;
  }
  if (gen.locationBlocked) {
    recordLog({ msgDbId: lastCustomer.id, chatKey, chatName: chat.name, action: 'hold', reason: LOCATION_ERROR });
    log('WARN', LOCATION_ERROR + '，已拦截主动跟进');
    clearManual();
    return;
  }
  if (!gen.ok) {
    recordLog({ msgDbId: lastCustomer.id, chatKey, chatName: chat.name, action: 'error', reason: '跟进内容生成失败：' + gen.error });
    log('ERROR', '跟进内容生成失败 ' + (chat.name || jid) + '：' + gen.error);
    if (manualQueued) {
      const failCount = Number(state.prepare("SELECT COUNT(*) AS n FROM sent_log WHERE chat_key=? AND msg_db_id=? AND action='error' AND reason LIKE '跟进内容生成失败：%'").get(chatKey, lastCustomer.id)?.n) || 0;
      if (failCount >= 3) clearManual();
      else {
        const d = new Date(Date.now() + 30 * 60000);
        const retryAt = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') + ' ' +
          String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0') + ':' + String(d.getSeconds()).padStart(2, '0');
        state.prepare('UPDATE followup SET next_followup_at=?,updated_at=? WHERE chat_key=?').run(retryAt, nowStr(), chatKey);
      }
    }
    return;
  }
  const tag = angle === 'closing' ? FACEBOOK_CLOSING_TAG : 'followup:' + angle;
  const delivered = await deliver(chat, chatKey, lastCustomer.id, [{ type: 'text', text: gen.text }], gen.text, tag, { skipHumanCheck: true, allowedContext });
  if (delivered && delivered.sent) {
    saveFollowup(chatKey, {
      followupsSent: due.kind === 'closing' ? (Number(fu.followups_sent) || 0) : (Number(fu.followups_sent) || 0) + 1,
      lastFollowupAt: nowStr(),
      lastFollowupText: gen.text,
      closingSent: due.kind === 'closing' ? true : !!fu.closing_sent,
      notInterestedUntil: fu.not_interested_until || '',
    });
    log('SENT', (chat.name || jid) + ' → 跟进[' + angle + ']：' + due.reason);
  } else if (delivered && delivered.skipped) {
    clearManual();
  }
}

/* ---------------- 主循环 ---------------- */
function afterCustomer(chat,msgId) {
  const last = getLastMsg(chat.account_id,chat.jid);
  if (!last || last.id<=msgId) return false;
  if (!logic.humanReplied(last)) return true;
  const incoming=crm.prepare('SELECT ts FROM wa_messages WHERE id=?').get(msgId);
  if (!logic.isWelcome(last,incoming)) return true;
  // Do not disregard a second message or another operator's earlier reply.
  return !!crm.prepare('SELECT 1 FROM wa_messages WHERE account_id=? AND chat_jid=? AND id>? AND id<? LIMIT 1')
    .get(chat.account_id,chat.jid,msgId,last.id);
}

function answeredQuestion(key) {
  const recent=state.prepare("SELECT reason FROM sent_log WHERE chat_key=? AND action='sent' ORDER BY id DESC LIMIT 1").get(key);
  return /｜qualify_ask(?:_low_priority)?$/.test(String(recent?.reason || '')) && getQualification(key)?.status==='pending';
}

function recordFailure(j,reason) {
  if (queue.get(j.chat_key)?.stage==='sending') {
    queue.review(j,'发送结果不确定，请人工核对，禁止重发');
  } else queue.fail(j,reason);
}

async function runJob(j) {
  const key=j.chat_key, id=j.last_customer_id;
  const m=crm.prepare('SELECT kind,text,ts,transcription FROM wa_messages WHERE id=? AND account_id=? AND chat_jid=? AND from_me=0')
    .get(id,j.account_id,j.chat_jid);
  if (!m || state.prepare("SELECT 1 FROM sent_log WHERE chat_key=? AND msg_db_id=? AND action='sent'").get(key,id)) {
    queue.done(j);
    return;
  }
  j.text=String((m.kind==='audio' && m.transcription)||m.text||'').trim();
  j.mediaOnly=m.kind!=='text' && (!j.text || KIND_LABEL_TEXTS.has(j.text));
  j.timestamp=logic.parseTs(m.ts);
  j.kind=m.kind;
  if (j.mediaOnly) j.text='[客户发送了'+({image:'图片',video:'视频',audio:'语音',document:'文件'})[m.kind]+'，暂无文字说明]';
  const result=await processChat(j);
  if (result?.wait) {
    queue.wait(j,result.wait,result.reason);
    if (j.reason!==result.reason) {
      recordLog({msgDbId:id,chatKey:key,action:'defer',reason:result.reason});
      if (result.quota && cfg.enabled) await apiPostForm('/api/notifications',{type:'bot_health',title:'自动回复额度已满',body:'新询盘已排队，次日重新检查。',link:'/dashboard#reply-queue'}).catch(()=>{});
    }
  } else if (result?.review) {
    queue.review(j,result.review,result.notified?Date.now()+86400000:Date.now());
  } else if (!result) recordFailure(j,'请检查判定或发送记录');
  else {
    const event=state.prepare('SELECT action,reason FROM sent_log WHERE chat_key=? AND msg_db_id=? ORDER BY id DESC LIMIT 1').get(key,id);
    if (event?.action==='hold') queue.review(j,event.reason.slice(0,120));
    else queue.done(j);
  }
}

async function remindReviews() {
  if (!cfg.enabled) return;
  for (const job of queue.reviews()) {
    const chat=getChat(job.account_id,job.chat_jid);
    if (!chat || !ownsChat(chat) || Number(chat.is_group) || isBlockedChat(chat) || isCustomerBound(crm,chat)
        || (typeof isBotDisabled === 'function' && isBotDisabled(crm,chat))
        || logic.isPinned(chat) || isRelatedPinned(chat) || afterCustomer(chat,job.last_customer_id)) {
      queue.done(job);
      continue;
    }
    if (job.due>Date.now()) continue;
    const r=await apiPostForm('/api/notifications',{type:'bot_review',title:'待人工确认 · 会话 #'+chat.id,
      body:job.reason,chat_key:job.chat_key,link:'/whatsapp/session?chat='+chat.id}).catch(()=>null);
    queue.review(job,job.reason,Date.now()+(r?.body?.ok?86400000:600000));
  }
}

async function springCampaignTick() {
  if(!cfg.enabled||!cookieUserId)return;
  const campaign=require('../src/springFestivalCampaign');
  const active=state.prepare("SELECT 1 FROM spring_campaigns WHERE campaign_key=? AND status='active'").get(campaign.KEY);
  if(!active)return;
  const status=await apiGet('/api/wa/status');
  if(status.status!==200||status.body?.status!=='online')return;
  return campaign.tick(state,crm,{userId:cookieUserId,cfg,sendText,log});
}

async function tick() {
  if (inTick) return;
  inTick=true;
  try {
    const cursor=metaGet('cursor',null);
    collectInbound(crm,queue,cursor===null?null:Number(cursor),cfg.startFromNow);
    const jobs = queue.due();
    const concurrency = Math.max(1, Math.min(5, Number(cfg.concurrency) || 3));
    let idx = 0;
    const workers = Array.from({ length: Math.min(concurrency, jobs.length) }, async () => {
      while (running && idx < jobs.length) {
        const j = jobs[idx++];
        try { await runJob(j); }
        catch (e) {
          log('ERROR','处理异常 id='+j.last_customer_id+' '+e.message);
          recordFailure(j,'处理异常，请检查日志');
        }
      }
    });
    await Promise.all(workers);
    await remindReviews();
    metaSet('last_poll',Date.now());
  } finally { inTick=false; }
}
async function main() {
  acquireWorkerPid();
  log('INFO', '=== 外贸客户自动回复工作台启动 v'+require('../package.json').version+' ===');
  log('INFO', '模式：' + (cfg.enabled ? '【真实发送】' : '【观察模式·不发送】'));
  log('INFO', '资格判定：' + ((cfg.qualify && cfg.qualify.enabled) ? '【开启·先判精准再发素材】' : '【关闭·v1 简单模式】'));
  initState();
  // 每日清理 90 天前的 sent_log 历史，避免 state.db 无限膨胀
  if (metaGet('last_prune_date', '') !== todayStr()) {
    try {
      const pruned = state.prepare("DELETE FROM sent_log WHERE at < datetime('now','localtime','-90 days')").run();
      if (pruned && pruned.changes) log('INFO', '已清理 90 天前 sent_log 历史记录 ' + pruned.changes + ' 条');
      metaSet('last_prune_date', todayStr());
    } catch (e) {}
  }
  queue=openQueue(state);
  queue.recover();
  const resume=Number(cfg.resumeAfterId)||0;
  if (resume && resume>Number(metaGet('resume_processed','0'))) {
    state.prepare("UPDATE reply_jobs SET stage='review',reason='开关关闭前的任务，请人工核实',due=? WHERE last_customer_id<=? AND stage<>'review'").run(Date.now(),resume);
    metaSet('cursor',Math.max(resume,Number(metaGet('cursor','0'))));
    metaSet('resume_processed',resume);
  }
  initCrm();
  log('INFO', BOUND_REASON + '（含同账号同号关联会话）');
  const qualify = require('./qualify');
  qualify.init(cfg, crm, log);
  if (cfg.qualify && cfg.qualify.enabled) log('INFO', '回复与跟进话术版本：' + qualify.PROMPT_VERSION);
  cookieUserId = await resolveUserId();
  if (cookieUserId) log('INFO', '当前登录账号 user_id=' + cookieUserId);
  else if (cfg.enabled) throw new Error('无法确认自动回复账号，已停止发送');

  try {
    const h = await apiGet('/api/wa/status');
    if (h.status === 401) log('ERROR', 'sessionCookie 无效或已过期，请重新抓取 crm_sid');
    else if (h.body && h.body.status === 'online') log('INFO', 'WhatsApp 状态：online');
    else log('WARN', 'WhatsApp 状态：' + ((h.body && h.body.status) || ('HTTP ' + h.status)));
  } catch (e) { log('WARN', '无法连接主系统 ' + cfg.crmBaseUrl + '：' + e.message); }

  function beat() { metaSet('heartbeat',Date.now()); metaSet('worker_pid',process.pid); }
  beat();
  setInterval(()=>{ if (running) beat(); },15000).unref();
  async function cycle() {
    if (!running) return;
    try {
      await tick();
      await followupTick();
      await springCampaignTick();
    } catch (e) { log('ERROR','轮询异常：'+(e.stack||e.message)); }
    if (running) setTimeout(cycle,Math.max(5,Number(cfg.pollSeconds)||15)*1000);
  }
  cycle();
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

function shutdown() {
  running = false;
  releaseWorkerPid();
  log('INFO', '收到退出信号，正在停止…');
  try { state && state.close(); } catch (e) {}
  try { crm && crm.close(); } catch (e) {}
  setTimeout(() => process.exit(0), 300);
}

/**
 * 测试/演练模式入口（零真实 WhatsApp 发送、零写生产库、零写生产日志）。
 * 直接复用本模块完整的生产规则管线（processChat / processQualified / processFollowup / deliver / prepareMaterial）。
 */
function createTestHarness(opts) {
  const o = opts || {};
  if (!o.crm) throw new Error('createTestHarness 需要注入隔离的 crm 数据库实例');
  if (!o.transport || typeof o.transport !== 'object') {
    throw new Error('createTestHarness 需要注入 transport，确保禁止真实 WhatsApp 发送');
  }
  crm = o.crm;
  cfg = o.cfg || loadConfig();
  cookieUserId = Number(o.cookieUserId) || 0;
  hasWaPinnedCol = null;
  hasAutoReplyCol = null;
  customMaterialsDir = o.materialsDir || '';
  testTransport = o.transport;
  state = o.state || new DatabaseSync(':memory:');
  state.exec(`
    PRAGMA busy_timeout=4000;
    CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE IF NOT EXISTS sent_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      msg_db_id INTEGER,
      chat_key TEXT,
      chat_name TEXT,
      action TEXT,
      reason TEXT,
      draft TEXT,
      message_count INTEGER DEFAULT 0,
      file_count INTEGER DEFAULT 0,
      at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_sent_log_chat ON sent_log(chat_key, at);
    CREATE INDEX IF NOT EXISTS idx_sent_log_at ON sent_log(at);
    CREATE TABLE IF NOT EXISTS qualification (
      chat_key TEXT PRIMARY KEY,
      status TEXT NOT NULL DEFAULT 'pending',
      precision TEXT DEFAULT '',
      purpose TEXT DEFAULT '',
      language TEXT DEFAULT '',
      evidence TEXT DEFAULT '',
      ask_rounds INTEGER DEFAULT 0,
      confidence REAL DEFAULT 0,
      signals TEXT DEFAULT '{}',
      risk_flags TEXT DEFAULT '[]',
      prompt_version TEXT DEFAULT '',
      priority TEXT DEFAULT 'normal',
      updated_at TEXT
    );
    CREATE TABLE IF NOT EXISTS followup (
      chat_key TEXT PRIMARY KEY,
      followups_sent INTEGER DEFAULT 0,
      last_followup_at TEXT DEFAULT '',
      last_followup_text TEXT DEFAULT '',
      closing_sent INTEGER DEFAULT 0,
      not_interested_until TEXT DEFAULT '',
      next_followup_at TEXT DEFAULT '',
      manual_requested INTEGER DEFAULT 0,
      target_msg_id INTEGER DEFAULT 0,
      updated_at TEXT
    );
  `);
  queue = openQueue(state);
  require('./qualify').init(cfg, crm, log);
  return {
    processChat,
    processQualified,
    processFollowup,
    runJob,
    deliver,
    buildJudgeContext,
    prepareMaterial,
    getQualification,
    saveQualification,
    getFollowup,
    saveFollowup,
    humanTookOver,
    isRelatedPinned,
    afterCustomer,
    metaGet,
    metaSet,
    state,
    queue,
    cfg,
  };
}

if (require.main === module) {
  process.on('exit', releaseWorkerPid);
  main().catch(e => { releaseWorkerPid(); log('FATAL', (e && e.stack) || String(e)); process.exit(1); });
}

module.exports = { createTestHarness };

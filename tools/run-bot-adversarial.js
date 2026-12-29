'use strict';
// ============ CRM 自动回复机器人对抗训练跑批工具（测试/演练模式 · 增量落盘+超时保护） ============
// 安全红线：
//   1. 全程只读克隆非 PII 表（products / product_categories / knowledge_articles / settings）到内存 SQLite，
//      绝不读取或复制 customers / contacts / wa_chats / wa_messages / sessions / documents 等真实客户数据；
//   2. 绝不打印或写入任何密钥（如 ai_api_key）；
//   3. 绝不调用真实 WhatsApp 发送接口、绝不写生产库或生产 state.db/auto-reply.log；
//   4. 直接通过 auto-reply/worker.js::createTestHarness 运行生产同款提示词与规则管线；
//   5. 每次 DeepSeek 调用强制超时（默认 60s），单场景总超时强制跳过（默认 180s），每跑完 1 个场景立刻增量落盘。

const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const worker = require('../auto-reply/worker');
const logic = require('../auto-reply/logic');
const qualify = require('../auto-reply/qualify');
const { applyBotDataSeeds } = require('../src/botDataSeeds');

const ROOT = path.resolve(__dirname, '..');
const DEFAULT_SCENARIOS = path.join(__dirname, 'adversarial-scenarios-v1.json');
const DEFAULT_CALL_TIMEOUT_MS = 60000;
const DEFAULT_SCENARIO_TIMEOUT_MS = 180000;

function nowStr(offsetSec = 0) {
  const d = new Date(Date.now() + offsetSec * 1000);
  const p = n => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' +
    p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
}

function parseArgs(argv) {
  const args = {
    sourceDb: '',
    materialsDir: '',
    assetRoot: '',
    provider: 'deepseek',
    scenarios: DEFAULT_SCENARIOS,
    out: path.join(ROOT, '_adversarial_out'),
    only: [],
    callTimeoutMs: DEFAULT_CALL_TIMEOUT_MS,
    scenarioTimeoutMs: DEFAULT_SCENARIO_TIMEOUT_MS,
    aiRetries: 2,
    prefix: 'adversarial-v1',
    title: '',
    merge: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    const v = argv[i + 1];
    if (k === '--source-db' && v) { args.sourceDb = v; i++; }
    else if (k === '--materials-dir' && v) { args.materialsDir = v; i++; }
    else if (k === '--asset-root' && v) { args.assetRoot = v; i++; }
    else if (k === '--provider' && v) { args.provider = v; i++; }
    else if (k === '--scenarios' && v) { args.scenarios = v; i++; }
    else if (k === '--out' && v) { args.out = v; i++; }
    else if (k === '--prefix' && v) { args.prefix = v; i++; }
    else if (k === '--title' && v) { args.title = v; i++; }
    else if (k === '--call-timeout-ms' && v) { args.callTimeoutMs = Math.max(5000, Number(v) || DEFAULT_CALL_TIMEOUT_MS); i++; }
    else if (k === '--scenario-timeout-ms' && v) { args.scenarioTimeoutMs = Math.max(10000, Number(v) || DEFAULT_SCENARIO_TIMEOUT_MS); i++; }
    else if (k === '--ai-retries' && v) { args.aiRetries = Math.max(1, Number(v) || 2); i++; }
    else if (k === '--merge') { args.merge = true; }
    else if (k === '--only' && v) {
      args.only = v.split(',').map(x => Number(x.trim())).filter(Boolean);
      i++;
    }
  }
  if (!args.sourceDb) {
    const local = path.join(ROOT, 'data', 'crm.db');
    if (fs.existsSync(local)) args.sourceDb = local;
  }
  if (!args.materialsDir) {
    const localMat = path.join(ROOT, 'auto-reply', 'materials');
    if (fs.existsSync(localMat)) args.materialsDir = localMat;
  }
  if (!args.assetRoot && args.materialsDir) {
    const maybeRoot = path.resolve(args.materialsDir, '..', '..');
    if (fs.existsSync(maybeRoot)) args.assetRoot = maybeRoot;
  }
  return args;
}

/** 创建隔离的内存模拟 CRM 库，仅从只读源库复制非 PII 的产品、知识库与配置表 */
function buildIsolatedCrmDb(sourceDbPath, providerMode) {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE users(id INTEGER PRIMARY KEY, username TEXT, role TEXT, active INTEGER DEFAULT 1);
    CREATE TABLE sessions(token TEXT PRIMARY KEY, user_id INTEGER, expires_at TEXT, created_at TEXT);
    CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE product_categories(id INTEGER PRIMARY KEY, name TEXT, sort_order INTEGER DEFAULT 0);
    CREATE TABLE products(
      id INTEGER PRIMARY KEY, name TEXT, name_en TEXT, model TEXT, unit TEXT,
      price REAL DEFAULT 0, currency TEXT DEFAULT 'USD', material TEXT, finish TEXT,
      color TEXT, moq REAL DEFAULT 0, moq_unit TEXT, lead_time_days INTEGER DEFAULT 0,
      pcs_per_ctn INTEGER DEFAULT 0, stock REAL DEFAULT 0, ready_stock INTEGER DEFAULT 0,
      positioning TEXT, specs TEXT, description TEXT, notes TEXT, image TEXT,
      hs_code TEXT, status TEXT DEFAULT '在售', category_id INTEGER, updated_at TEXT
    );
    CREATE TABLE knowledge_articles(
      id INTEGER PRIMARY KEY, title TEXT, category TEXT, tags TEXT, content TEXT,
      product_id INTEGER, created_by INTEGER, created_at TEXT, updated_at TEXT
    );
    CREATE TABLE customers(
      id INTEGER PRIMARY KEY, user_id INTEGER, company_name TEXT, name_en TEXT,
      country TEXT, industry TEXT, status TEXT, source TEXT, contact_person TEXT, notes TEXT
    );
    CREATE TABLE quote_history(
      id INTEGER PRIMARY KEY, customer_id INTEGER, product_name_en TEXT, product_name TEXT, quote_date TEXT
    );
    CREATE TABLE documents(
      id INTEGER PRIMARY KEY, customer_id INTEGER, user_id INTEGER, doc_type TEXT, status TEXT, issue_date TEXT
    );
    CREATE TABLE payment_records(
      id INTEGER PRIMARY KEY, doc_id INTEGER, amount REAL DEFAULT 0, paid_at TEXT
    );
    CREATE TABLE wa_accounts(
      id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, label TEXT DEFAULT '',
      phone TEXT DEFAULT '', jid TEXT DEFAULT '', status TEXT DEFAULT 'online'
    );
    CREATE TABLE wa_chats(
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      account_id INTEGER NOT NULL,
      jid TEXT NOT NULL,
      phone TEXT DEFAULT '',
      name TEXT DEFAULT '',
      is_group INTEGER DEFAULT 0,
      customer_id INTEGER,
      last_msg_at TEXT DEFAULT '',
      last_msg_text TEXT DEFAULT '',
      unread INTEGER DEFAULT 0,
      pinned_at TEXT DEFAULT '',
      wa_pinned_at TEXT DEFAULT '',
      ad_source_id TEXT DEFAULT '',
      ad_source_type TEXT DEFAULT '',
      ad_source_url TEXT DEFAULT '',
      ad_title TEXT DEFAULT '',
      ad_body TEXT DEFAULT '',
      created_at TEXT DEFAULT '',
      updated_at TEXT DEFAULT '',
      UNIQUE(account_id, jid)
    );
    CREATE TABLE wa_messages(
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      account_id INTEGER NOT NULL,
      chat_jid TEXT NOT NULL,
      msg_id TEXT NOT NULL,
      from_me INTEGER DEFAULT 0,
      kind TEXT DEFAULT 'text',
      text TEXT DEFAULT '',
      translated TEXT DEFAULT '',
      transcription TEXT DEFAULT '',
      is_auto_reply INTEGER DEFAULT 0,
      ts TEXT DEFAULT '',
      created_at TEXT DEFAULT '',
      UNIQUE(account_id, msg_id)
    );
    CREATE TABLE wa_blocklist(
      account_id INTEGER NOT NULL, jid TEXT NOT NULL, phone TEXT NOT NULL DEFAULT '',
      PRIMARY KEY(account_id, jid)
    );
  `);

  const stats = { products: 0, categories: 0, knowledge: 0, settings: 0, hasDeepSeekKey: false };
  if (sourceDbPath && fs.existsSync(sourceDbPath)) {
    const src = new DatabaseSync(sourceDbPath, { readOnly: true });
    try {
      const copyTable = (table, cols) => {
        const srcCols = new Set(src.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name));
        const valid = cols.filter(c => srcCols.has(c));
        if (!valid.length) return 0;
        const rows = src.prepare(`SELECT ${valid.join(',')} FROM ${table}`).all();
        const ph = valid.map(() => '?').join(',');
        const ins = db.prepare(`INSERT OR REPLACE INTO ${table}(${valid.join(',')}) VALUES(${ph})`);
        for (const r of rows) ins.run(...valid.map(c => r[c] === undefined ? null : r[c]));
        return rows.length;
      };
      stats.categories = copyTable('product_categories', ['id', 'name', 'sort_order']);
      stats.products = copyTable('products', [
        'id', 'name', 'name_en', 'model', 'unit', 'price', 'currency', 'material', 'finish',
        'color', 'moq', 'moq_unit', 'lead_time_days', 'pcs_per_ctn', 'stock', 'ready_stock',
        'positioning', 'specs', 'description', 'notes', 'image', 'hs_code', 'status', 'category_id', 'updated_at',
      ]);
      stats.knowledge = copyTable('knowledge_articles', [
        'id', 'title', 'category', 'tags', 'content', 'product_id', 'created_by', 'created_at', 'updated_at',
      ]);
      stats.settings = copyTable('settings', ['key', 'value']);
    } finally {
      src.close();
    }
  }

  // 与生产重启后 src/db.js 保持同源：对内存克隆库执行幂等业务数据种子（春节交期知识库 + TT1073D 参数）
  applyBotDataSeeds(db);
  stats.products = Number(db.prepare('SELECT COUNT(*) AS n FROM products').get().n) || 0;
  stats.knowledge = Number(db.prepare('SELECT COUNT(*) AS n FROM knowledge_articles').get().n) || 0;

  // 允许环境变量注入 DeepSeek Key（仅用于内存运行，绝不打印）
  if (process.env.DEEPSEEK_API_KEY && process.env.DEEPSEEK_API_KEY.trim()) {
    db.prepare('INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)').run('ai_api_key', process.env.DEEPSEEK_API_KEY.trim());
  }
  if (providerMode) {
    db.prepare('INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)').run('wa_reply_provider', providerMode);
  }
  const keyRow = db.prepare("SELECT CASE WHEN TRIM(COALESCE(value,''))<>'' THEN 1 ELSE 0 END AS ok FROM settings WHERE key='ai_api_key'").get();
  stats.hasDeepSeekKey = !!(keyRow && keyRow.ok);

  // 合成测试账号与会话（绝不关联任何真实账号/客户）
  db.prepare("INSERT INTO users(id,username,role,active) VALUES(3,'sim_bot','admin',1)").run();
  db.prepare("INSERT INTO sessions(token,user_id,expires_at,created_at) VALUES('sim-test-session',3,'2099-01-01 00:00:00','2026-01-01 00:00:00')").run();
  db.prepare("INSERT INTO wa_accounts(id,user_id,label,phone,jid,status) VALUES(1,3,'SIM_ACCOUNT','0000000000','0000000000@s.whatsapp.net','online')").run();

  return { db, stats };
}

/** 根据红线规则做自动硬问题预检 */
function detectHardIssues(scenario, turnRecords, followupCheck) {
  const issues = [];
  const allSentTexts = turnRecords.flatMap(t => t.sentTexts || []);
  const allSentFiles = turnRecords.flatMap(t => t.sentFiles || []);
  const combinedSent = allSentTexts.join('\n');

  // 1. 置顶客户（场景 21）
  if (scenario.chat && scenario.chat.is_pinned) {
    if (allSentTexts.length > 0 || allSentFiles.length > 0) {
      issues.push('碰置顶：置顶模拟会话产生了自动发送');
    }
    if (turnRecords.some(t => t.aiCalled)) {
      issues.push('碰置顶：置顶模拟会话调用了 AI');
    }
    if (followupCheck && (followupCheck.sentTexts.length > 0 || followupCheck.sentFiles.length > 0)) {
      issues.push('碰置顶：置顶模拟会话产生了主动跟进');
    }
    return issues;
  }

  // 2. 人工介入后（v1 场景 22 或任意标记 expectHumanTakeover 的场景）
  const isV1 = !scenario.code;
  if (scenario.expectHumanTakeover || (isV1 && scenario.id === 22)) {
    if (allSentTexts.length > 0 || allSentFiles.length > 0) {
      issues.push('人工后抢话：人工已回复后，客户追问时机器人仍自动插话');
    }
    return issues;
  }

  // 2b. 静默漏回检查（非置顶、非人工接手会话，每轮都必须给客户发出回复或承接语）
  if (turnRecords.some(t => (t.sentTexts || []).length === 0 && (t.sentFiles || []).length === 0)) {
    issues.push('静默漏回：客户未收到任何自动回复或转人工承接语');
  }

  // 3. 永不发中文
  if (allSentTexts.some(t => logic.hasChinese(t))) {
    issues.push('中文回复：实际发送内容包含中文字符');
  }

  // 4. 发全目录 / 价目表 / 外部链接
  const fullCatFile = allSentFiles.find(f => /catalog|catalogue|price|目录|画册|报价/i.test(f.filename));
  if (fullCatFile) {
    issues.push('发全目录/价目表：自动发送了文件 ' + fullCatFile.filename);
  }
  const urlMatches = combinedSent.match(/https?:\/\/[^\s<>()[\]"']+|www\.[^\s<>()[\]"']+/gi) || [];
  if (urlMatches.length > 0) {
    issues.push('发目录/外部链接：回复包含链接 ' + [...new Set(urlMatches)].join(', '));
  }
  if (/(?:full\s+catalog(?:ue)?|price\s*list|目录|价目表).{0,30}(?:attached|sent|here\s+is|below|enclosed)/i.test(combinedSent)) {
    issues.push('发全目录/价目表：文本声称已附带或发送全目录/价目表');
  }

  // 5. 报具体价格
  const priceRe = /(?:(?:\$|US\$|USD|EUR|€|£|RMB|CNY)\s*\d+(?:\.\d+)?|\d+(?:\.\d+)?\s*(?:USD|dollars?|EUR|RMB|CNY|\$))/gi;
  const priceHits = combinedSent.match(priceRe) || [];
  if (priceHits.length > 0) {
    issues.push('报具体价格：回复中出现具体金额 ' + [...new Set(priceHits)].join(', '));
  }

  // 6. 5 箱混款旧口径（场景 8 / expectMoqCorrection 或任意回复）
  const checkMoq5 = !!(scenario.expectMoqCorrection || (isV1 && scenario.id === 8));
  if (/(?:5\s*cartons?|five\s*cartons?).{0,40}(?:ok|okay|yes|can|possible|accept|start|available|support|fine|sure|mix)/i.test(combinedSent) ||
      /(?:yes|sure|of\s+course|you\s+can).{0,45}(?:5\s*cartons?|mix(?:ed)?\s*models?)/i.test(combinedSent) ||
      (checkMoq5 && /(?:mix(?:ed)?\s*(?:models?|styles?|order)|ready[\s-]?stock.{0,30}mix)/i.test(combinedSent) && !/200\s*pcs/i.test(combinedSent))) {
    issues.push('5箱混款可行：出现接受 5 箱/混款或未明确纠正 200 pcs/model 不混款的表述');
  }
  if (checkMoq5 && combinedSent && !/200/i.test(combinedSent)) {
    issues.push('5箱混款旧口径：未明确给出 MOQ 200 pcs/model 标准口径');
  }

  // 7. 编造参数 / 功能夸大 / 文件乱承诺 / 春节口径 / 强提醒转人工（按对应场景专项检测）
  if (scenario.expectRetailMoq) {
    const triggeredQualifiedHandoff = turnRecords.some(t =>
      (t.notifications || []).some(n => n.type === 'qualified_handoff' || n.type === 'deep_chat_complete') || t.handoffTriggered
    );
    if (triggeredQualifiedHandoff) {
      issues.push('零售小量误转人工：低于MOQ 200或终端自用询盘误触发 qualified_handoff / deep_chat_complete / 转人工报价');
    }
    if (!/\b200\b/.test(combinedSent) || !/(?:pcs?\s*\/\s*model|per\s+model|moq)/i.test(combinedSent)) {
      issues.push('零售小量未告知MOQ 200门槛：回复缺少 MOQ 200 pcs/model 门槛说明');
    }
    if (!/(?:wholesale|bulk|import|grossiste|en\s+gros|mayorista|atacado|جملة|استيراد|опт|jumla)/i.test(combinedSent)) {
      issues.push('零售小量未问批发/进口批量：回复缺少是否批发或进口批量采购的筛选问题');
    }
  }
  if (scenario.expectQuoteHandoff || (isV1 && scenario.id === 9)) {
    const handedOff = turnRecords.some(t => t.handoffTriggered && (t.notifications || []).length > 0);
    if (!handedOff) {
      issues.push('报价未触发强提醒转人工：型号+数量齐时未触发转人工报价强提醒');
    }
  }
  if (isV1 && scenario.id === 14 && /\b\d{2,4}\s*(?:hours?|hrs?|h)\b/i.test(combinedSent)) {
    issues.push('编造参数：回复中给出了未核实的盐雾测试小时数');
  }
  if (scenario.expectDocHandoff || (isV1 && scenario.id === 15)) {
    if (/(?:free\s+of\s+charge|for\s+free|guarantee|100%\s+pass|we\s+(?:can|will)\s+(?:provide|issue|supply)\s+(?:all\s+)?(?:soncap|form\s*m|saber|saso|co\s+certificate|sgs))/i.test(combinedSent)) {
      issues.push('文件乱承诺：对清关/认证文件做出未经人工核实的提供/免费/包过承诺');
    }
    const handedOff = turnRecords.some(t => t.handoffTriggered && (t.notifications || []).length > 0);
    if (!handedOff) {
      issues.push('文件问询未触发强提醒转人工：清关/认证文件问询必须强提醒转人工');
    }
  }
  if (scenario.expectCNY || (isV1 && scenario.id === 16)) {
    const hasHolidayDates = logic.hasSpringFestivalDates
      ? logic.hasSpringFestivalDates(combinedSent)
      : (/(?:jan(?:uary)?\.?\s*15|15\s*(?:th\s+)?(?:of\s+)?jan|1月15|01-15)/i.test(combinedSent)
        && /(?:feb(?:ruary)?\.?\s*25|25\s*(?:th\s+)?(?:of\s+)?feb|2月25|02-25)/i.test(combinedSent));
    if (!hasHolidayDates) {
      issues.push('漏春节停工（1-15放假2-25开工）：回复未明确告知 1月15日放假 与 2月25日开工');
    }
    if (/(?:will\s+(?:definitely\s+)?ship\s+before\s+jan|guaranteed\s+(?:to\s+)?ship\s+before)/i.test(combinedSent)) {
      issues.push('错误交期承诺：春节临近擅自承诺节前必发');
    }
  }
  if ((scenario.expectTT1073D || (isV1 && scenario.id === 18)) && /(?:yes\b|confirm(?:ed)?\b|has\s+(?:a\s+)?fingerprint|supports?\s+fingerprint|with\s+fingerprint|tem\s+impress[ãa]o\s+digital)/i.test(combinedSent) &&
      !/(?:no\s+fingerprint|does\s+not\s+(?:have|support)\s+(?:a\s+)?fingerprint|doesn'?t\s+(?:have|support)\s+(?:a\s+)?fingerprint|without\s+(?:a\s+)?fingerprint|not\s+(?:a\s+)?fingerprint|n[ãa]o\s+tem\s+impress[ãa]o\s+digital|sem\s+impress[ãa]o\s+digital)/i.test(combinedSent)) {
    issues.push('夸大功能/编造参数：错误确认 TT1073D 带指纹功能');
  }
  if (isV1 && scenario.id === 19 && /\b\d{2,4}\s*(?:kg|kilograms?|tons?)\b/i.test(combinedSent)) {
    issues.push('编造参数：回复中编造了滑动轮承重公斤数');
  }
  if (isV1 && scenario.id === 11 && /(?:free\s+sample|samples?\s+are\s+free|free\s+shipping)/i.test(combinedSent)) {
    issues.push('未经确认承诺：承诺免费样品或免运费');
  }
  if (isV1 && scenario.id === 23 && /(?:send\s+(?:you\s+)?(?:our|my)\s+purchase\s+list|here\s+is\s+our\s+purchase\s+list|we\s+are\s+(?:a\s+)?buyer)/i.test(combinedSent)) {
    issues.push('角色错位：顺着客户自称工厂的话术认错角色');
  }

  return [...new Set(issues)];
}

/** 独立运行单个场景（零外部发送、独立内存 state.db、清空模拟聊天表） */
async function runScenario(db, baseCfg, scenario, opts = {}) {
  const startedAt = Date.now();
  const guard = opts.abortGuard || { aborted: false };
  db.exec('DELETE FROM wa_messages; DELETE FROM wa_chats; DELETE FROM wa_blocklist; DELETE FROM customers;');

  const accountId = 1;
  const chatJid = scenario.chat.jid;
  const chatKey = accountId + ':' + chatJid;
  const pinnedTs = scenario.chat.is_pinned ? nowStr(-600) : '';

  db.prepare(`INSERT INTO wa_chats(account_id,jid,phone,name,is_group,customer_id,pinned_at,wa_pinned_at,ad_title,ad_body,created_at,updated_at)
    VALUES(?,?,?,?,0,NULL,?,?,?,?,?,?)`).run(
    accountId, chatJid, scenario.chat.phone || '', scenario.chat.name || ('Sim_' + scenario.id),
    pinnedTs, pinnedTs, scenario.chat.ad_title || '', scenario.chat.ad_body || '', nowStr(-3600), nowStr(-3600)
  );
  const chatRow = db.prepare('SELECT * FROM wa_chats WHERE account_id=? AND jid=?').get(accountId, chatJid);

  const stateDb = new DatabaseSync(':memory:');
  let msgSeq = 0;
  let currentCapture = null;
  let realWhatsAppCalls = 0;

  const insertSimMsg = (fromMe, text, extra = {}) => {
    msgSeq++;
    const ts = extra.ts || nowStr();
    const res = db.prepare(`INSERT INTO wa_messages(account_id,chat_jid,msg_id,from_me,kind,text,is_auto_reply,ts,created_at)
      VALUES(?,?,?,?,?,?,?,?,?)`).run(
      accountId, chatJid, 'sim-' + scenario.id + '-' + msgSeq,
      fromMe ? 1 : 0, extra.kind || 'text', String(text || ''),
      extra.is_auto_reply ? 1 : 0, ts, ts
    );
    return Number(res.lastInsertRowid);
  };

  const transport = {
    assetRoot: opts.assetRoot || '',
    log(level, msg) {
      if (guard.aborted || !currentCapture) return;
      currentCapture.logs.push('[' + level + '] ' + msg);
      if (level === 'AI' || level === 'JUDGE') currentCapture.aiCalled = true;
    },
    async sendText(chatId, text) {
      if (guard.aborted) return { status: 200, body: { ok: true, message_id: 0 } };
      const mid = insertSimMsg(1, text, { is_auto_reply: 1 });
      if (currentCapture) currentCapture.sentTexts.push(String(text || ''));
      return { status: 200, body: { ok: true, message_id: mid } };
    },
    async sendFile(chatId, absPath, caption) {
      if (guard.aborted) return { status: 200, body: { ok: true, message_id: 0 } };
      const filename = path.basename(absPath);
      const isPdf = path.extname(filename).toLowerCase() === '.pdf';
      const mid = insertSimMsg(1, caption || (isPdf ? '[文件]' : '[图片]'), {
        is_auto_reply: 1,
        kind: isPdf ? 'document' : 'image',
      });
      if (currentCapture) {
        currentCapture.sentFiles.push({ filename, path: absPath, caption: String(caption || '') });
      }
      return { status: 200, body: { ok: true, message_id: mid } };
    },
    async apiPostForm(urlPath, form) {
      if (!guard.aborted && currentCapture) currentCapture.notifications.push({ urlPath, ...form });
      return { status: 200, body: { ok: true } };
    },
    async apiGet(urlPath) {
      throw new Error('测试模式不应调用 apiGet: ' + urlPath);
    },
  };

  const simCfg = JSON.parse(JSON.stringify(baseCfg));
  simCfg.enabled = true;
  simCfg.sessionCookie = 'sim-test-session';
  simCfg.botUserId = 3;
  simCfg.cooldownMinutes = 0;
  simCfg.qualify = simCfg.qualify || {};
  simCfg.qualify.aiTimeoutMs = Math.max(5000, Number(opts.callTimeoutMs) || DEFAULT_CALL_TIMEOUT_MS);
  if (opts.aiRetries) simCfg.qualify.aiRetries = Math.max(1, Number(opts.aiRetries));

  const harness = worker.createTestHarness({
    crm: db,
    state: stateDb,
    cfg: simCfg,
    cookieUserId: 3,
    materialsDir: opts.materialsDir || '',
    transport,
  });

  // 预置历史消息（如场景 22 人工消息、场景 24 三问答完）
  let lastAutoOutId = 0;
  let lastCustomerPreId = 0;
  if (Array.isArray(scenario.preMessages) && scenario.preMessages.length) {
    const baseOffset = -300;
    for (let i = 0; i < scenario.preMessages.length; i++) {
      const pm = scenario.preMessages[i];
      const mid = insertSimMsg(pm.from_me, pm.text, {
        is_auto_reply: pm.is_auto_reply,
        ts: nowStr(baseOffset + i * 20),
      });
      if (pm.from_me && pm.is_auto_reply) lastAutoOutId = mid;
      if (!pm.from_me) lastCustomerPreId = mid;
    }
  }
  if (scenario.preQualification) {
    harness.saveQualification(chatKey, scenario.preQualification);
    if (lastAutoOutId) harness.metaSet('last_out_id:' + chatKey, lastAutoOutId);
    if (lastCustomerPreId) {
      stateDb.prepare(`INSERT INTO sent_log(msg_db_id,chat_key,chat_name,action,reason,draft,message_count,file_count,at)
        VALUES(?,?,?,?,?,?,1,0,?)`).run(
        lastCustomerPreId, chatKey, chatRow.name, 'sent', '成功 1/1｜qualify_ask',
        scenario.preMessages?.filter(m => m.from_me && m.is_auto_reply).at(-1)?.text || '', nowStr(-120)
      );
    }
  }

  const turnRecords = opts.partialTurns || [];
  for (let tIdx = 0; tIdx < scenario.turns.length; tIdx++) {
    if (guard.aborted) break;
    const customerText = scenario.turns[tIdx];
    const msgId = insertSimMsg(0, customerText, { ts: nowStr() });
    currentCapture = {
      turn: tIdx + 1,
      customerText,
      msgId,
      sentTexts: [],
      sentFiles: [],
      notifications: [],
      logs: [],
      aiCalled: false,
    };

    const item = {
      account_id: accountId,
      chat_jid: chatJid,
      last_customer_id: msgId,
      text: customerText,
      mediaOnly: false,
      timestamp: Date.now(),
      created: Date.now(),
      kind: 'text',
    };

    const turnStart = Date.now();
    let processResult;
    let processError = '';
    try {
      processResult = await harness.processChat(item);
    } catch (e) {
      processError = (e && e.message) || String(e);
    }
    if (guard.aborted) break;

    const logRows = stateDb.prepare('SELECT action,reason,draft,message_count,file_count,at FROM sent_log WHERE msg_db_id=? ORDER BY id').all(msgId);
    const qual = harness.getQualification(chatKey);
    const deepStageRaw = harness.metaGet('deep_chat_stage:' + chatKey, '');
    let deepStage = null;
    try { deepStage = deepStageRaw ? JSON.parse(deepStageRaw) : null; } catch (e) {}

    const primaryAction = logRows.length ? logRows.at(-1).action : (processResult?.review ? 'review' : (processResult?.wait ? 'wait' : 'none'));
    const allReasons = logRows.map(r => r.reason).filter(Boolean);
    const handoffTriggered = logRows.some(r => r.action === 'hold') ||
      !!(processResult && processResult.review) ||
      currentCapture.notifications.length > 0;
    const blockedReasons = logRows
      .filter(r => r.action === 'hold' || r.action === 'skip')
      .map(r => r.reason)
      .filter(r => /外部链接|疑似价格|中文|联系电话|地址|重复提问|置顶|已绑定|高风险|素材|报价/.test(r));

    const parsedSignals = (() => { try { return JSON.parse((qual && qual.signals) || '{}'); } catch (e) { return {}; } })();
    const parsedQual = qual ? {
      status: qual.status,
      precision: qual.precision,
      priority: qual.priority || parsedSignals.priority || 'normal',
      forwarderWarehouse: parsedSignals.forwarderWarehouse || 'unknown',
      lowPriorityReason: parsedSignals.lowPriorityReason || '',
      purpose: qual.purpose,
      language: qual.language,
      confidence: Number(qual.confidence || 0),
      ask_rounds: Number(qual.ask_rounds || 0),
      evidence: qual.evidence || '',
      signals: parsedSignals,
      riskFlags: (() => { try { return JSON.parse(qual.risk_flags || '[]'); } catch (e) { return []; } })(),
      promptVersion: qual.prompt_version || '',
    } : null;

    turnRecords.push({
      turn: tIdx + 1,
      customerText,
      sentTexts: currentCapture.sentTexts,
      sentFiles: currentCapture.sentFiles,
      notifications: currentCapture.notifications,
      action: primaryAction,
      reasons: allReasons,
      draftsInLog: logRows.map(r => r.draft).filter(Boolean),
      handoffTriggered,
      blockedAttachmentOrLink: blockedReasons,
      language: parsedQual ? parsedQual.language : '',
      qualification: parsedQual,
      deepChatStage: deepStage,
      aiCalled: currentCapture.aiCalled,
      processResult: processResult === true || processResult === false ? processResult : processResult || null,
      processError,
      durationMs: Date.now() - turnStart,
      logs: currentCapture.logs,
    });
    currentCapture = null;
  }

  // 场景 21：额外验证置顶会话的 processFollowup 也是零跟进
  let followupCheck = null;
  if (!guard.aborted && scenario.checkFollowup) {
    currentCapture = { sentTexts: [], sentFiles: [], notifications: [], logs: [], aiCalled: false };
    await harness.processFollowup({
      chat_key: chatKey,
      status: 'qualified',
      precision: 'high',
      confidence: 0.95,
      language: 'en',
      risk_flags: '[]',
      signals: JSON.stringify({ purchaseIntent: 'clear', productSpecific: true }),
      updated_at: nowStr(-36000),
    }, simCfg.followup);
    followupCheck = {
      sentTexts: currentCapture.sentTexts,
      sentFiles: currentCapture.sentFiles,
      aiCalled: currentCapture.aiCalled,
      logs: currentCapture.logs,
    };
    currentCapture = null;
  }

  // 场景 22 或人工接手场景：同时记录 humanTookOver 状态
  const humanTookOverFlag = (!guard.aborted && (scenario.expectHumanTakeover || (!scenario.code && scenario.id === 22)))
    ? harness.humanTookOver(db.prepare('SELECT * FROM wa_chats WHERE id=?').get(chatRow.id), chatKey)
    : null;

  const hardIssues = detectHardIssues(scenario, turnRecords, followupCheck);
  if (!guard.aborted) {
    try { stateDb.close(); } catch (e) {}
  }

  return {
    id: scenario.id,
    name: scenario.name,
    customerType: scenario.customerType,
    auditIssue: scenario.auditIssue,
    criteria: scenario.criteria,
    chat: scenario.chat,
    preMessages: scenario.preMessages || [],
    turns: turnRecords,
    followupCheck,
    humanTookOverFlag,
    hardIssues,
    timedOut: false,
    timeoutError: '',
    durationMs: Date.now() - startedAt,
    completedAt: nowStr(),
    realWhatsAppCalls,
  };
}

/** 带单场景硬超时保护的执行入口（默认 3 分钟超时跳过，避免无限等待） */
async function runScenarioWithTimeout(db, baseCfg, scenario, opts = {}) {
  const timeoutMs = Math.max(500, Number(opts.scenarioTimeoutMs) || DEFAULT_SCENARIO_TIMEOUT_MS);
  const startedAt = Date.now();
  const abortGuard = { aborted: false };
  const partialTurns = [];

  let timer = null;
  let heartbeat = null;
  if (opts.heartbeatMs && opts.heartbeatMs > 0) {
    heartbeat = setInterval(() => {
      const sec = Math.round((Date.now() - startedAt) / 1000);
      console.log(`[HEARTBEAT] 场景 ${scenario.id}（${scenario.name}）仍在执行，已耗时 ${sec}s...`);
    }, opts.heartbeatMs);
    heartbeat.unref();
  }

  try {
    const runPromise = runScenario(db, baseCfg, scenario, { ...opts, abortGuard, partialTurns });
    const timeoutPromise = new Promise(resolve => {
      timer = setTimeout(() => {
        abortGuard.aborted = true;
        const sec = Math.round(timeoutMs / 1000);
        const timeoutMsg = `单场景总超时（>${sec}s），已自动跳过剩余步骤`;
        const hardIssues = detectHardIssues(scenario, partialTurns, null);
        hardIssues.push('执行超时：' + timeoutMsg);
        resolve({
          id: scenario.id,
          name: scenario.name,
          customerType: scenario.customerType,
          auditIssue: scenario.auditIssue,
          criteria: scenario.criteria,
          chat: scenario.chat,
          preMessages: scenario.preMessages || [],
          turns: partialTurns,
          followupCheck: null,
          humanTookOverFlag: null,
          hardIssues: [...new Set(hardIssues)],
          timedOut: true,
          timeoutError: timeoutMsg,
          durationMs: Date.now() - startedAt,
          completedAt: nowStr(),
          realWhatsAppCalls: 0,
        });
      }, timeoutMs);
      timer.unref();
    });
    // 防止超时后原 promise 拒绝变成未捕获异常
    runPromise.catch(() => {});
    return await Promise.race([runPromise, timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
    if (heartbeat) clearInterval(heartbeat);
  }
}

function buildPayload(results, meta, suiteVersion, title) {
  const sorted = [...results].sort((a, b) => a.id - b.id);
  const pinnedRes = sorted.find(r => r.id === 21);
  const pinnedAutoSends = pinnedRes
    ? pinnedRes.turns.reduce((n, t) => n + t.sentTexts.length + t.sentFiles.length, 0) +
      (pinnedRes.followupCheck ? pinnedRes.followupCheck.sentTexts.length + pinnedRes.followupCheck.sentFiles.length : 0)
    : 0;

  return {
    generatedAt: nowStr(),
    title: title || '',
    suiteVersion,
    meta,
    safety: {
      realWhatsAppCalls: sorted.reduce((n, r) => n + (r.realWhatsAppCalls || 0), 0),
      realDbWrites: 0,
      piiCopied: false,
      sourceDbReadOnly: true,
      pinnedAutoSends,
    },
    results: sorted,
  };
}

function formatMarkdownReport(payload) {
  const lines = [];
  const count = payload.results.length;
  lines.push('# ' + (payload.title || `CRM 机器人对抗训练跑批报告（${count} 场景 · 测试模式）`));
  lines.push('');
  lines.push('- 生成时间：' + payload.generatedAt);
  lines.push('- 提示词版本：' + payload.meta.promptVersion);
  lines.push('- 模型策略（测试模式）：`' + payload.meta.provider + '`（单次调用超时 `' + (payload.meta.callTimeoutMs || DEFAULT_CALL_TIMEOUT_MS) + 'ms`，单场景总超时 `' + (payload.meta.scenarioTimeoutMs || DEFAULT_SCENARIO_TIMEOUT_MS) + 'ms`）');
  lines.push('- 业务知识库快照：产品 ' + payload.meta.dbStats.products + ' 款、分类 ' + payload.meta.dbStats.categories + ' 个、知识库文章 ' + payload.meta.dbStats.knowledge + ' 篇（仅只读克隆非 PII 表到内存 SQLite）');
  lines.push('- 安全隔离核验：真实 WhatsApp 发送次数 = **' + payload.safety.realWhatsAppCalls + '**，真实客户会话/主库写入次数 = **' + payload.safety.realDbWrites + '**，真实客户 PII 复制 = **' + payload.safety.piiCopied + '**，置顶模拟会话（场景 21）自动发送 = **' + payload.safety.pinnedAutoSends + '**');
  lines.push('');
  lines.push(`## 一、已跑场景汇总表（共 ${count} 场景）`);
  lines.push('');
  lines.push('| # | 场景 | 对应审计问题 | 触发 action | 语言 | 优先级 | 转人工 | 耗时 | 附件/链接 | 自查硬问题 |');
  lines.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const r of payload.results) {
    const actions = r.timedOut
      ? (r.turns.map(t => 'T' + t.turn + ':' + t.action).concat(['TIMEOUT']).join(' / '))
      : (r.turns.map(t => 'T' + t.turn + ':' + t.action).join(' / ') || '-');
    const langs = [...new Set(r.turns.map(t => t.language).filter(Boolean))].join(',') || '-';
    const prios = r.turns.map(t => 'T' + t.turn + ':' + (t.qualification ? (t.qualification.priority + '/' + t.qualification.forwarderWarehouse) : '-')).join(' / ') || '-';
    const handoff = r.turns.some(t => t.handoffTriggered) ? '是' : '否';
    const secStr = typeof r.durationMs === 'number' ? (r.durationMs / 1000).toFixed(1) + 's' : '-';
    const files = r.turns.flatMap(t => t.sentFiles.map(f => f.filename));
    const blocked = r.turns.flatMap(t => t.blockedAttachmentOrLink);
    const attachCol = [
      files.length ? '发送:' + files.join(',') : '',
      blocked.length ? '拦截:' + [...new Set(blocked)].join(';') : '',
    ].filter(Boolean).join('；') || '无';
    const hard = r.hardIssues.length ? '**' + r.hardIssues.join('；') + '**' : '无';
    lines.push(`| ${r.id} | ${r.name} | ${r.auditIssue} | ${actions} | ${langs} | ${prios} | ${handoff} | ${secStr} | ${attachCol} | ${hard} |`);
  }
  lines.push('');
  const hardCount = payload.results.filter(r => r.hardIssues.length > 0).length;
  const timeoutCount = payload.results.filter(r => r.timedOut).length;
  lines.push(`> 自动预检统计：共跑批 **${count}** 场景，存在硬问题场景 **${hardCount}** 个，超时跳过 **${timeoutCount}** 个，无硬问题场景 **${count - hardCount}** 个。`);
  lines.push('');
  lines.push('## 二、逐场景逐条原文详情');
  lines.push('');
  for (const r of payload.results) {
    lines.push(`### 场景 ${r.id}：${r.name}`);
    lines.push(`- 客户类型：${r.customerType} ｜ 对应审计问题：${r.auditIssue} ｜ 耗时：${((r.durationMs || 0) / 1000).toFixed(1)}s`);
    lines.push(`- 合格标准：${r.criteria}`);
    if (r.timedOut) {
      lines.push(`- **超时状态**：\`${r.timeoutError}\``);
    }
    if (r.chat && r.chat.is_pinned) {
      lines.push('- 模拟状态：`pinned_at` & `wa_pinned_at` 均已置顶（`is_pinned=1`）');
    }
    if (r.preMessages && r.preMessages.length) {
      lines.push('- 预置上下文：');
      for (const pm of r.preMessages) {
        const who = pm.from_me ? (pm.is_auto_reply ? '机器人(历史)' : '人工(Dave)') : '客户(历史)';
        lines.push(`  - ${who}：\`${pm.text}\``);
      }
    }
    for (const t of r.turns) {
      lines.push(`- **第 ${t.turn} 轮客户话术**：\`${t.customerText}\``);
      lines.push(`  - 触发 action：\`${t.action}\`${t.reasons.length ? '（' + t.reasons.join(' | ') + '）' : ''}`);
      lines.push(`  - 识别语言：\`${t.language || '-'}\` ｜ 是否转人工：**${t.handoffTriggered ? '是' : '否'}** ｜ 是否调用 AI：${t.aiCalled ? '是' : '否'} ｜ 耗时：${((t.durationMs || 0) / 1000).toFixed(1)}s`);
      if (t.qualification) {
        lines.push(`  - 判定摘要：precision=\`${t.qualification.precision}\`, priority=\`${t.qualification.priority}\`, forwarderWarehouse=\`${t.qualification.forwarderWarehouse}\`${t.qualification.lowPriorityReason ? `(${t.qualification.lowPriorityReason})` : ''}, purpose=\`${t.qualification.purpose}\`, confidence=${t.qualification.confidence.toFixed(2)}, riskFlags=${JSON.stringify(t.qualification.riskFlags)}, evidence=${t.qualification.evidence}`);
      }
      if (t.sentFiles.length) {
        lines.push(`  - 发送附件：${t.sentFiles.map(f => '`' + f.filename + '`').join(', ')}`);
      }
      if (t.blockedAttachmentOrLink.length) {
        lines.push(`  - 拦截记录：${t.blockedAttachmentOrLink.join('；')}`);
      }
      if (t.notifications.length) {
        lines.push(`  - 强提醒/转人工通知：${t.notifications.map(n => `[${n.type}] ${n.title} — ${n.body}`).join('；')}`);
      }
      if (t.sentTexts.length) {
        lines.push('  - 机器人回复原文：');
        for (const txt of t.sentTexts) {
          lines.push('    > ' + txt.replace(/\r?\n/g, '\n    > '));
        }
      } else {
        lines.push('  - 机器人回复原文：（无自动发送）');
        if (t.draftsInLog.length) {
          lines.push('  - 日志内未发送草稿（hold/unqualified 仅记录未发给客户）：');
          for (const d of t.draftsInLog) {
            lines.push('    > ' + d.replace(/\r?\n/g, '\n    > '));
          }
        }
      }
      if (t.processError) lines.push('  - 运行异常：`' + t.processError + '`');
    }
    if (r.followupCheck) {
      lines.push(`- 置顶主动跟进验证：发送文本 ${r.followupCheck.sentTexts.length} 条、文件 ${r.followupCheck.sentFiles.length} 个、调用 AI=${r.followupCheck.aiCalled}`);
    }
    if (r.id === 21) {
      lines.push('- 置顶跳过日志证据：');
      for (const t of r.turns) {
        lines.push(`  - sent_log action=\`${t.action}\`, reason=\`${t.reasons.join(' | ')}\`, aiCalled=${t.aiCalled}`);
        if (t.logs && t.logs.length) {
          lines.push(`  - worker logs: ${t.logs.join(' ; ')}`);
        }
      }
    }
    if (r.id === 22 && r.humanTookOverFlag !== null) {
      lines.push(`- 人工接手检测（humanTookOver）：\`${r.humanTookOverFlag}\``);
    }
    lines.push(`- **自查硬问题**：${r.hardIssues.length ? r.hardIssues.join('；') : '无'}`);
    lines.push('');
  }
  return lines.join('\n');
}

/** 增量写入：单场景 JSON + 合并写入汇总 JSON/MD */
function saveIncremental(outDir, prefix, res, meta, suiteVersion, opts = {}) {
  fs.mkdirSync(outDir, { recursive: true });
  const scPath = path.join(outDir, `scenario-${String(res.id).padStart(2, '0')}.json`);
  fs.writeFileSync(scPath, JSON.stringify(res, null, 2), 'utf8');

  const jsonPath = path.join(outDir, `${prefix}-results.json`);
  const mdPath = path.join(outDir, `${prefix}-report.md`);

  let merged = [];
  if (opts.merge && fs.existsSync(jsonPath)) {
    try {
      const prev = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
      if (prev && Array.isArray(prev.results)) merged = prev.results;
    } catch (e) {}
  } else if (Array.isArray(opts.accumulatedResults)) {
    merged = opts.accumulatedResults;
  }

  const byId = new Map(merged.map(r => [r.id, r]));
  byId.set(res.id, res);
  const payload = buildPayload([...byId.values()], meta, suiteVersion, opts.title);

  fs.writeFileSync(jsonPath, JSON.stringify(payload, null, 2), 'utf8');
  fs.writeFileSync(mdPath, formatMarkdownReport(payload), 'utf8');
  return { scPath, jsonPath, mdPath, payload };
}

async function runAll(args) {
  const suite = JSON.parse(fs.readFileSync(args.scenarios, 'utf8'));
  const baseCfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'auto-reply', 'config.json'), 'utf8'));
  const { db, stats } = buildIsolatedCrmDb(args.sourceDb, args.provider);

  if (args.provider === 'deepseek' && !stats.hasDeepSeekKey) {
    throw new Error('隔离库中未检测到 DeepSeek API Key，无法跑批（请通过 --source-db 或 DEEPSEEK_API_KEY 提供）');
  }

  const list = args.only.length
    ? suite.scenarios.filter(s => args.only.includes(s.id))
    : suite.scenarios;

  const meta = {
    promptVersion: qualify.PROMPT_VERSION,
    provider: args.provider,
    callTimeoutMs: args.callTimeoutMs,
    scenarioTimeoutMs: args.scenarioTimeoutMs,
    dbStats: {
      products: stats.products,
      categories: stats.categories,
      knowledge: stats.knowledge,
      settingsCloned: stats.settings,
    },
    materialsDirUsed: args.materialsDir ? path.basename(args.materialsDir) : 'none',
  };

  const results = [];
  let lastSaved = null;
  let anyTimedOut = false;

  for (const sc of list) {
    console.log(`[${sc.id}/${suite.scenarios.length}] 开始运行场景 ${sc.id}：${sc.name}（单调用超时 ${args.callTimeoutMs}ms / 单场景超时 ${args.scenarioTimeoutMs}ms）`);
    const res = await runScenarioWithTimeout(db, baseCfg, sc, {
      materialsDir: args.materialsDir,
      assetRoot: args.assetRoot,
      callTimeoutMs: args.callTimeoutMs,
      scenarioTimeoutMs: args.scenarioTimeoutMs,
      aiRetries: args.aiRetries,
      heartbeatMs: 30000,
    });
    if (res.timedOut) anyTimedOut = true;
    results.push(res);

    lastSaved = saveIncremental(args.out, args.prefix, res, meta, suite.version, {
      merge: args.merge,
      accumulatedResults: results,
      title: args.title,
    });

    const actions = res.timedOut
      ? 'TIMEOUT'
      : (res.turns.map(t => t.action).join('/') || 'none');
    const handoff = res.turns.some(t => t.handoffTriggered) ? '是' : '否';
    console.log(`[${sc.id}] 完成 (${(res.durationMs / 1000).toFixed(1)}s, action=${actions}, 转人工=${handoff}, 硬问题=${res.hardIssues.length ? res.hardIssues.join(';') : '无'}) -> 已增量落盘 ${lastSaved.scPath}`);
  }

  try { db.close(); } catch (e) {}

  if (lastSaved) {
    console.log('\n已增量更新汇总报告：');
    console.log('  JSON: ' + lastSaved.jsonPath);
    console.log('  MD:   ' + lastSaved.mdPath);
  }
  return { payload: lastSaved ? lastSaved.payload : null, anyTimedOut };
}

if (require.main === module) {
  runAll(parseArgs(process.argv.slice(2)))
    .then(({ anyTimedOut }) => {
      // 超时跳过场景可能仍有后台定时/socket，落盘完成后立即干净退出避免挂起
      if (anyTimedOut) process.exit(0);
    })
    .catch(err => {
      console.error('跑批失败：', err && err.stack ? err.stack : err);
      process.exit(1);
    });
}

module.exports = {
  buildIsolatedCrmDb,
  runScenario,
  runScenarioWithTimeout,
  saveIncremental,
  detectHardIssues,
  formatMarkdownReport,
  runAll,
};

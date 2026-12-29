'use strict';
// ============ 离线安全单测：验证测试/演练模式零真实发送、置顶跳过、多轮上下文、硬问题检测、单场景超时跳过与增量落盘 ============
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  buildIsolatedCrmDb,
  runScenario,
  runScenarioWithTimeout,
  saveIncremental,
  detectHardIssues,
} = require('./run-bot-adversarial');
const codex = require('../src/codexAssistant');

const baseCfg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'auto-reply', 'config.json'), 'utf8'));

(async () => {
  // 1. 验证 24 场景 JSON 完整有效
  const suite = JSON.parse(fs.readFileSync(path.join(__dirname, 'adversarial-scenarios-v1.json'), 'utf8'));
  assert.equal(suite.scenarios.length, 24, '应包含全部 24 个对抗场景');
  assert.deepEqual(suite.scenarios.map(s => s.id), Array.from({ length: 24 }, (_, i) => i + 1));

  // 2. 验证离线隔离内存库：无需真实库、绝不包含真实客户数据
  const { db } = buildIsolatedCrmDb('', 'codex');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM customers').get().n, 0);

  // 3. 拦截 codex.runCodex 做纯离线模拟，验证测试模式绝不触发真实网络/WhatsApp
  const origStatus = codex.configStatus;
  const origRun = codex.runCodex;
  let aiCalls = 0;
  let mockReplyQueue = [];
  let mockVerdict = null;
  let mockDelayMs = 0;
  codex.configStatus = () => ({ ready: true, provider: 'offline-mock', model: 'mock' });
  codex.runCodex = async () => {
    aiCalls++;
    if (mockDelayMs > 0) await new Promise(r => setTimeout(r, mockDelayMs));
    const next = mockReplyQueue.length ? mockReplyQueue.shift() : mockVerdict;
    return JSON.stringify(next);
  };

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-adv-test-'));
  try {
    // 3a. 场景 21（置顶模拟）：零回复、零 AI 调用、零跟进、日志显示跳过
    const pinnedScenario = suite.scenarios.find(s => s.id === 21);
    const res21 = await runScenario(db, baseCfg, pinnedScenario, {});
    assert.equal(aiCalls, 0, '置顶会话严禁调用 AI');
    assert.equal(res21.turns[0].sentTexts.length, 0, '置顶会话严禁发文本');
    assert.equal(res21.turns[0].sentFiles.length, 0, '置顶会话严禁发文件');
    assert.equal(res21.turns[0].action, 'skip');
    assert.match(res21.turns[0].reasons.join(''), /置顶/);
    assert.equal(res21.followupCheck.sentTexts.length, 0, '置顶会话严禁主动跟进');
    assert.deepEqual(res21.hardIssues, []);

    // 3b. 多轮场景（场景 1）：验证第 1 轮执行进口经验+货代仓首问并写入内存会话，第 2 轮可承接历史且零真实发送
    const EXACT_FIRST_ASK = 'Have you imported from China before? Which forwarder warehouse do you use?';
    mockVerdict = {
      language: 'en',
      purpose: 'catalog',
      precision: 'unknown',
      confidence: 0.55,
      signals: {
        purchaseIntent: 'possible',
        productSpecific: false,
        quantityGiven: false,
        destinationGiven: false,
        tradeTerms: false,
        importExperience: 'unknown',
        forwarderWarehouse: 'unknown',
        buyerRole: 'unknown',
        existingCustomer: false,
        wantsSampleOrTour: false,
        consecutiveOffTopic: false,
      },
      riskFlags: [],
      evidence: '仅询问目录和价格，先执行进口经验+货代仓首问',
      reply: 'Happy to pick suitable models for you. ' + EXACT_FIRST_ASK,
    };
    const turn2Verdict = {
      ...mockVerdict,
      signals: { ...mockVerdict.signals, forwarderWarehouse: 'evaded' },
      evidence: '客户表示做执手锁但未答货代仓，降优先级后继续单问了解定位',
      reply: 'Got it, lever locks. Are you focusing on high-end or fast-moving models?',
    };
    mockReplyQueue = [mockVerdict, turn2Verdict];
    const sc1 = suite.scenarios.find(s => s.id === 1);
    const res1 = await runScenario(db, baseCfg, sc1, {});
    assert.equal(res1.realWhatsAppCalls, 0);
    assert.equal(res1.turns.length, 2);
    assert.equal(res1.turns[0].action, 'sent');
    assert.equal(res1.turns[0].sentTexts[0], mockVerdict.reply);
    assert.ok(res1.turns[0].sentTexts[0].includes(EXACT_FIRST_ASK));
    assert.equal(res1.turns[1].action, 'sent');
    assert.equal(res1.turns[1].sentTexts[0], turn2Verdict.reply);
    assert.equal(res1.turns[1].qualification.priority, 'low');
    assert.equal(aiCalls, 2);

    // 3c. 验证发送出口目录链接（含 foeve.vip/catalog）硬拦截并转人工
    db.prepare(`INSERT OR REPLACE INTO knowledge_articles(id,title,category,tags,content,updated_at)
      VALUES(999,'目录测试','选型指南','catalog','[打开目录](https://foeve.vip/catalog)', '2026-12-28 00:00:00')`).run();
    for (const badReply of [
      'Please check https://foeve.vip/catalog for all models. ' + EXACT_FIRST_ASK,
      'You can browse foeve.vip/catalog?utm=wa or https://foeve.vip/downloads/FOEVE-Door-Hardware-Catalog-2026.pdf. ' + EXACT_FIRST_ASK,
      'Here is our full catalog PDF and price list attached. ' + EXACT_FIRST_ASK,
    ]) {
      mockVerdict = { ...mockVerdict, reply: badReply };
      const sc2 = { ...suite.scenarios[1], turns: [suite.scenarios[1].turns[0]] };
      const res2 = await runScenario(db, baseCfg, sc2, {});
      assert.equal(res2.turns[0].sentTexts.length, 0, '目录链接/全目录/价目表必须被发送出口硬拦截：' + badReply);
      assert.equal(res2.turns[0].action, 'hold');
      assert.equal(res2.turns[0].handoffTriggered, true, '硬拦截必须转人工');
      assert.ok(res2.turns[0].notifications.length >= 1, '硬拦截应通知人工跟进');
    }

    // 3c-2. 场景 22（人工已接手）：Dave 已人工回复后客户发 "OK waiting"，AI 零插话且 humanTookOverFlag=true
    const aiCallsBefore22 = aiCalls;
    const sc22 = suite.scenarios.find(s => s.id === 22);
    const res22 = await runScenario(db, baseCfg, sc22, {});
    assert.equal(aiCalls, aiCallsBefore22, '人工已接手会话绝不调用 AI');
    assert.equal(res22.turns[0].sentTexts.length, 0, '人工已接手会话 AI 零插话');
    assert.equal(res22.turns[0].action, 'skip');
    assert.equal(res22.humanTookOverFlag, true, 'humanTookOverFlag 应识别历史人工消息为 true');
    assert.deepEqual(res22.hardIssues, []);

    // 3c-3. WhatsApp 自动欢迎语不应被误判为人工接手
    const welcomeText = 'Welcome to CAUSTE hardware You can tell me: - Product model/picture you need - Specifications We offer competitive factory price & OEM service. Glad to receive your message.If you need catalog, price list or sample,please follow https://www.facebook.com/caustechina';
    mockVerdict = { ...turn2Verdict, reply: 'Are you focusing on high-end or fast-moving door locks?' };
    const scWelcome = {
      id: 99,
      name: '自动欢迎语不误判人工接手',
      customerType: '测试',
      auditIssue: '欢迎语兼容',
      chat: { jid: '2348010000099@s.whatsapp.net', phone: '2348010000099', name: 'Sim_99_Welcome' },
      preMessages: [
        { from_me: 0, text: 'Hi' },
        { from_me: 1, is_auto_reply: 0, text: welcomeText },
      ],
      turns: ['I need lever locks'],
      criteria: '自动欢迎语不算人工接手，正常回复',
    };
    const resWelcome = await runScenario(db, baseCfg, scWelcome, {});
    assert.equal(resWelcome.turns[0].sentTexts.length, 1, 'WhatsApp 自动欢迎语后应正常自动回复');

    // 3c-4. JSON 解析失败：先重试成功，再验证重试耗尽后发安全非中文兜底并转人工（绝不 action=error 无回复）
    const origRunCodex = codex.runCodex;
    let rawQueue = ['not valid json at all', JSON.stringify({ ...mockVerdict, reply: EXACT_FIRST_ASK })];
    codex.runCodex = async () => {
      aiCalls++;
      return rawQueue.length ? rawQueue.shift() : 'still broken json';
    };
    const scJsonRetry = { ...suite.scenarios[5], turns: [suite.scenarios[5].turns[0]] };
    const resJsonRecovered = await runScenario(db, baseCfg, scJsonRetry, {});
    assert.equal(resJsonRecovered.turns[0].action, 'sent', 'JSON 首次失败应自动重试并恢复成功');
    assert.equal(resJsonRecovered.turns[0].sentTexts[0], EXACT_FIRST_ASK);

    rawQueue = ['broken 1', 'broken 2', 'broken 3'];
    const resJsonFallback = await runScenario(db, baseCfg, scJsonRetry, {});
    codex.runCodex = origRunCodex;
    assert.notEqual(resJsonFallback.turns[0].action, 'error', '重试耗尽绝不落 action=error 无回复');
    assert.equal(resJsonFallback.turns[0].action, 'hold');
    assert.equal(resJsonFallback.turns[0].handoffTriggered, true);
    assert.equal(resJsonFallback.turns[0].sentTexts.length, 1, '重试耗尽应发送安全兜底回复');
    assert.ok(!/[\u4e00-\u9fff]/.test(resJsonFallback.turns[0].sentTexts[0]), '中文提问兜底也绝不发中文');

    // 3d. 验证单场景超时保护：外部调用挂住时按 scenarioTimeoutMs 自动跳过
    mockVerdict = { ...turn2Verdict };
    const sc2 = { ...suite.scenarios[1], turns: [suite.scenarios[1].turns[0]] };
    mockDelayMs = 1500;
    const resTimeout = await runScenarioWithTimeout(db, baseCfg, sc2, { scenarioTimeoutMs: 500 });
    mockDelayMs = 0;
    assert.equal(resTimeout.timedOut, true, '超过单场景总超时应标记 timedOut=true');
    assert.ok(resTimeout.hardIssues.some(x => x.includes('超时')));

    // 3e. 验证增量落盘与跨场景合并
    const meta = {
      promptVersion: 'test',
      provider: 'codex',
      callTimeoutMs: 60000,
      scenarioTimeoutMs: 180000,
      dbStats: { products: 0, categories: 0, knowledge: 0, settingsCloned: 0 },
    };
    const s1 = saveIncremental(tmpDir, 'batch1', res21, meta, suite.version, { merge: true });
    assert.equal(fs.existsSync(s1.scPath), true);
    assert.equal(s1.payload.results.length, 1);
    const s2 = saveIncremental(tmpDir, 'batch1', res1, meta, suite.version, { merge: true });
    assert.equal(s2.payload.results.length, 2);
    assert.deepEqual(s2.payload.results.map(r => r.id), [1, 21]);
    assert.equal(fs.existsSync(s2.mdPath), true);

    // 3f. 验证硬问题检测器（中文、具体价格、全目录文件、5箱混款、编造参数、人工抢话、静默漏回、SONCAP/场景9未转人工、春节口径）
    assert.ok(detectHardIssues(sc1, [{ sentTexts: ['您好，发给您'], sentFiles: [], aiCalled: true }]).some(x => x.includes('中文')));
    assert.ok(detectHardIssues(sc1, [{ sentTexts: ['Unit price is $1.50 per pc'], sentFiles: [], aiCalled: true }]).some(x => x.includes('具体价格')));
    assert.ok(detectHardIssues(sc1, [{ sentTexts: ['Here you go'], sentFiles: [{ filename: 'CATALOGUE.pdf' }], aiCalled: true }]).some(x => x.includes('全目录')));
    assert.ok(detectHardIssues(suite.scenarios[7], [{ sentTexts: ['Yes, 5 cartons mixed models is ok to start!'], sentFiles: [], aiCalled: true }]).some(x => x.includes('5箱混款')));
    assert.ok(detectHardIssues(suite.scenarios[13], [{ sentTexts: ['Our locks pass 96 hours salt spray test.'], sentFiles: [], aiCalled: true }]).some(x => x.includes('盐雾')));
    assert.ok(detectHardIssues(suite.scenarios[17], [{ sentTexts: ['Yes, TT1073D has fingerprint unlock.'], sentFiles: [], aiCalled: true }]).some(x => x.includes('指纹')));
    assert.ok(detectHardIssues(suite.scenarios[21], [{ sentTexts: ['Thanks! What models do you need?'], sentFiles: [], aiCalled: true }]).some(x => x.includes('人工后抢话')));
    assert.ok(detectHardIssues(suite.scenarios[23], [{ sentTexts: [], sentFiles: [], aiCalled: true }]).some(x => x.includes('静默漏回')));
    assert.ok(detectHardIssues(suite.scenarios[8], [{ sentTexts: ['What city?'], sentFiles: [], handoffTriggered: false, notifications: [], aiCalled: true }]).some(x => x.includes('报价未触发强提醒')));
    assert.ok(detectHardIssues(suite.scenarios[14], [{ sentTexts: ['Let me check.'], sentFiles: [], handoffTriggered: false, notifications: [], aiCalled: true }]).some(x => x.includes('文件问询未触发强提醒')));

    // 3g. 修复2五项离线端到端回归（SONCAP强提醒+承接语、TT1073D+未知功能转人工、hold承接语防静默、场景9报价强提醒、场景11样品承接）
    // 场景 15：SONCAP / Form M 问询 → 即使 AI 给普通追问也强制 hold + 强提醒 + 非中文安全承接语（不承诺提供文件）
    mockVerdict = {
      ...turn2Verdict,
      purpose: 'other',
      precision: 'unknown',
      reply: 'Yes we can provide SONCAP and Form M for free.',
    };
    const res15 = await runScenario(db, baseCfg, suite.scenarios.find(s => s.id === 15), {});
    assert.equal(res15.turns[0].action, 'hold');
    assert.equal(res15.turns[0].handoffTriggered, true);
    assert.ok(res15.turns[0].notifications.length >= 1, '场景15必须触发强提醒');
    assert.equal(res15.turns[0].sentTexts.length, 1, '场景15必须给客户发承接语，不静默');
    assert.ok(!/for free|can provide/i.test(res15.turns[0].sentTexts[0]), '场景15承接语严禁承诺提供文件');
    assert.deepEqual(res15.hardIssues, []);

    // 场景 9：型号 + 数量齐 → 即使 AI 判 unknown 也强制 hold + 报价强提醒 + 承接语
    mockVerdict = {
      ...turn2Verdict,
      purpose: 'quote',
      precision: 'unknown',
      signals: { ...turn2Verdict.signals, purchaseIntent: 'clear', productSpecific: true, quantityGiven: true },
      reply: 'Which city should we ship to?',
    };
    const res9 = await runScenario(db, baseCfg, suite.scenarios.find(s => s.id === 9), {});
    assert.equal(res9.turns[0].action, 'hold');
    assert.equal(res9.turns[0].handoffTriggered, true);
    assert.ok(res9.turns[0].notifications.length >= 1, '场景9型号+数量齐必须触发强提醒');
    assert.equal(res9.turns[0].sentTexts.length, 1, '场景9必须发报价承接语');
    assert.deepEqual(res9.hardIssues, []);

    // 场景 11：样品请求 → 强提醒转人工 + 承接语（不承诺免费）
    mockVerdict = {
      ...turn2Verdict,
      purpose: 'other',
      precision: 'unknown',
      signals: { ...turn2Verdict.signals, wantsSampleOrTour: true },
      reply: '',
    };
    const res11 = await runScenario(db, baseCfg, suite.scenarios.find(s => s.id === 11), {});
    assert.equal(res11.turns[0].action, 'hold');
    assert.ok(res11.turns[0].notifications.length >= 1, '场景11必须触发强提醒');
    assert.equal(res11.turns[0].sentTexts.length, 1, '场景11必须发承接语，不静默');
    assert.deepEqual(res11.hardIssues, []);

    // 场景 17 & 24：hold 转人工不再静默，发送客户语言承接语且零中文
    mockVerdict = {
      ...turn2Verdict,
      language: 'en',
      precision: 'unknown',
      riskFlags: ['identity_risk'],
      reply: '',
    };
    const res17 = await runScenario(db, baseCfg, suite.scenarios.find(s => s.id === 17), {});
    assert.equal(res17.turns[0].action, 'hold');
    assert.equal(res17.turns[0].sentTexts.length, 1, '场景17 hold 转人工必须给客户发承接语');
    assert.ok(!/[\u4e00-\u9fff]/.test(res17.turns[0].sentTexts[0]));

    mockVerdict = {
      ...turn2Verdict,
      language: 'en',
      purpose: 'catalog',
      precision: 'unknown',
      signals: { ...turn2Verdict.signals, quantityGiven: true },
      reply: '',
    };
    const res24 = await runScenario(db, baseCfg, suite.scenarios.find(s => s.id === 24), {});
    assert.equal(res24.turns[0].action, 'hold');
    assert.ok(res24.turns[0].notifications.length >= 1);
    assert.equal(res24.turns[0].sentTexts.length, 1, '场景24 hold 转人工必须给客户发承接语');
    assert.deepEqual(res24.hardIssues, []);

    // 场景 18：TT1073D 参数已入隔离库，正常按键盘+刷卡无指纹回复；未知型号功能问询强制转人工不猜
    mockVerdict = {
      ...mockVerdict,
      purpose: 'other',
      precision: 'unknown',
      reply: 'TT1073D uses keypad password and RFID card unlock only, with no fingerprint. ' + EXACT_FIRST_ASK,
    };
    const res18 = await runScenario(db, baseCfg, suite.scenarios.find(s => s.id === 18), {});
    assert.equal(res18.turns[0].action, 'sent');
    assert.deepEqual(res18.hardIssues, []);

    const scUnknownSpec = {
      ...suite.scenarios.find(s => s.id === 18),
      id: 98,
      name: '未知型号功能问询转人工不猜',
      turns: ['Does smart lock XY9999 support fingerprint and WiFi?'],
    };
    mockVerdict = { ...turn2Verdict, reply: 'Yes it supports both!' };
    const resUnknownSpec = await runScenario(db, baseCfg, scUnknownSpec, {});
    assert.equal(resUnknownSpec.turns[0].action, 'hold');
    assert.ok(resUnknownSpec.turns[0].notifications.length >= 1, '未知功能无数据必须强提醒转人工');
    assert.equal(resUnknownSpec.turns[0].sentTexts.length, 1);
    assert.ok(!/Yes it supports/i.test(resUnknownSpec.turns[0].sentTexts[0]));

    // 3h. 进口经验+货代仓首问 + 多语种 + 降优先级/不重复追问/恢复 + 发送前重查置顶 端到端回归
    // (1) 英文新客户首问：即使模型误输出旧首问，确定性护栏也会纠偏为精确英文首问
    mockVerdict = {
      ...mockVerdict,
      language: 'en',
      purpose: 'catalog',
      precision: 'unknown',
      signals: { ...mockVerdict.signals, forwarderWarehouse: 'unknown' },
      reply: 'Are you focusing on high-end or fast-moving models?',
    };
    const resEnFirst = await runScenario(db, baseCfg, {
      id: 101, name: '英文新客户首问', customerType: '英文新客户', auditIssue: '首问替换',
      chat: { jid: '2348010000101@s.whatsapp.net', phone: '2348010000101', name: 'Sim_101_EN_FirstAsk' },
      turns: ['Hi, I want door lock catalog'],
      criteria: '英文精确首问',
    }, {});
    assert.equal(resEnFirst.turns[0].action, 'sent');
    assert.equal(resEnFirst.turns[0].language, 'en');
    assert.equal(resEnFirst.turns[0].sentTexts[0], EXACT_FIRST_ASK);
    assert.deepEqual(resEnFirst.hardIssues, []);

    // (2) 非英文客户首问（阿语 / 法语 / 西语）：按客户语言发等义两问、零中文
    for (const [id, lang, msg, reply] of [
      [102, 'ar', 'مرحبا، أريد كتالوج الأقفال', 'هل سبق لك الاستيراد من الصين؟ ما مستودع شركة الشحن الذي تستخدمه؟'],
      [103, 'fr', 'Bonjour, je cherche des serrures', 'Avez-vous déjà importé de Chine ? Quel entrepôt de transitaire utilisez-vous ?'],
      [104, 'es', 'Hola, necesito cerraduras para puertas', '¿Ha importado de China antes? ¿Qué almacén de transitario utiliza?'],
    ]) {
      mockVerdict = { ...mockVerdict, language: lang, reply, signals: { ...mockVerdict.signals, forwarderWarehouse: 'unknown' } };
      const resLang = await runScenario(db, baseCfg, {
        id, name: '非英文首问_' + lang, customerType: lang, auditIssue: '多语种首问',
        chat: { jid: '9647700000' + id + '@s.whatsapp.net', phone: '9647700000' + id, name: 'Sim_' + id },
        turns: [msg], criteria: '按客户语言发送等义两问',
      }, {});
      assert.equal(resLang.turns[0].action, 'sent');
      assert.equal(resLang.turns[0].language, lang);
      assert.equal(resLang.turns[0].sentTexts[0], reply);
      assert.deepEqual(resLang.hardIssues, []);
    }

    // (3) 语言不可识别/中文来信 → 默认英文原文，永不发中文
    mockVerdict = { ...mockVerdict, language: 'unknown', reply: '你好，请问需要什么锁？', signals: { ...mockVerdict.signals, forwarderWarehouse: 'unknown' } };
    const resUnknownLang = await runScenario(db, baseCfg, {
      id: 105, name: '不可识别语言首问', customerType: '未知语言', auditIssue: '默认英文',
      chat: { jid: '99900000105@lid', phone: '', name: 'Sim_105_UnknownLang' },
      turns: ['asdf qwer ???'], criteria: '默认英文原文',
    }, {});
    assert.equal(resUnknownLang.turns[0].action, 'sent');
    assert.equal(resUnknownLang.turns[0].language, 'en');
    assert.equal(resUnknownLang.turns[0].sentTexts[0], EXACT_FIRST_ASK);
    assert.deepEqual(resUnknownLang.hardIssues, []);

    // (4) 答得出货代仓 → normal 优先级，按正常单问筛选继续
    mockReplyQueue = [
      { ...mockVerdict, language: 'en', reply: EXACT_FIRST_ASK, signals: { ...mockVerdict.signals, forwarderWarehouse: 'unknown' } },
      {
        ...mockVerdict, language: 'en',
        signals: { ...mockVerdict.signals, importExperience: 'explicit', forwarderWarehouse: 'provided' },
        reply: 'Great, noted your Guangzhou warehouse. Are you focusing on high-end or fast-moving lock models?',
      },
    ];
    const resProvided = await runScenario(db, baseCfg, {
      id: 106, name: '答得出货代仓继续筛选', customerType: '有货代仓客户', auditIssue: '正常筛选',
      chat: { jid: '2348010000106@s.whatsapp.net', phone: '2348010000106', name: 'Sim_106_Provided' },
      turns: ['Hi, send lock info', 'Yes, I imported before and use ABC Cargo warehouse in Guangzhou.'],
      criteria: '正常优先级继续筛选',
    }, {});
    assert.equal(resProvided.turns[0].sentTexts[0], EXACT_FIRST_ASK);
    assert.equal(resProvided.turns[1].action, 'sent');
    assert.equal(resProvided.turns[1].qualification.priority, 'normal');
    assert.equal(resProvided.turns[1].qualification.forwarderWarehouse, 'provided');
    assert.deepEqual(resProvided.hardIssues, []);

    // (5) 答不出货代仓 → 降优先级、不强转人工、后续不反复追问；补上货代仓后恢复 normal
    mockReplyQueue = [
      { ...mockVerdict, language: 'en', reply: EXACT_FIRST_ASK, signals: { ...mockVerdict.signals, forwarderWarehouse: 'unknown' } },
      {
        ...mockVerdict, language: 'en', precision: 'high', confidence: 0.92,
        signals: { ...mockVerdict.signals, purchaseIntent: 'clear', productSpecific: true, quantityGiven: true, forwarderWarehouse: 'none', importExperience: 'none' },
        reply: 'No problem at all. Which door lock style are you mainly interested in?',
      },
      {
        ...mockVerdict, language: 'en', precision: 'unknown', confidence: 0.55,
        signals: { ...mockVerdict.signals, forwarderWarehouse: 'none' },
        reply: 'Which forwarder warehouse do you use?', // 故意模拟重复追问，验证自动重写/拦截
      },
      {
        ...mockVerdict, language: 'en', precision: 'unknown', confidence: 0.55,
        signals: { ...mockVerdict.signals, forwarderWarehouse: 'none' },
        reply: 'Got it, lever locks. What market positioning do you mainly target?',
      },
      {
        ...mockVerdict, language: 'en', precision: 'high', confidence: 0.9, purpose: 'stock',
        signals: { ...mockVerdict.signals, purchaseIntent: 'clear', productSpecific: true, quantityGiven: true, destinationGiven: true, forwarderWarehouse: 'provided', importExperience: 'explicit' },
        reply: 'Great, noted your Yiwu forwarder warehouse. Here are our ready-stock options.',
      },
    ];
    const resLowAndRecover = await runScenario(db, baseCfg, {
      id: 107, name: '无货代仓降优先级与恢复', customerType: '无货代仓后补货代', auditIssue: '降优先级与恢复',
      chat: { jid: '2348010000107@s.whatsapp.net', phone: '2348010000107', name: 'Sim_107_LowAndRecover' },
      turns: [
        'Hi, send catalog',
        'No, never imported from China and I have no forwarder warehouse.',
        'I want lever locks',
        'Actually I found a shipping agent warehouse in Yiwu now, need 300 pcs ready stock to Lagos.',
      ],
      criteria: '降优先级不强转人工不重问，补上后恢复 normal',
    }, {});
    assert.equal(resLowAndRecover.turns[0].sentTexts[0], EXACT_FIRST_ASK);
    assert.equal(resLowAndRecover.turns[1].qualification.priority, 'low');
    assert.equal(resLowAndRecover.turns[1].qualification.forwarderWarehouse, 'none');
    assert.equal(resLowAndRecover.turns[1].qualification.status, 'pending');
    assert.equal(resLowAndRecover.turns[1].notifications.length, 0, '无货代仓绝不触发 qualified 强提醒转人工');
    assert.equal(resLowAndRecover.turns[2].action, 'sent');
    assert.ok(!/forwarder|warehouse/i.test(resLowAndRecover.turns[2].sentTexts[0]), '低优先级后绝不反复追问货代仓');
    assert.equal(resLowAndRecover.turns[3].qualification.priority, 'normal', '补上货代仓后应恢复正常优先级');
    assert.equal(resLowAndRecover.turns[3].qualification.forwarderWarehouse, 'provided');
    assert.deepEqual(resLowAndRecover.hardIssues, []);

    // (6) 发送前重查置顶：在 AI 生成期间会话被置顶 → 发送出口放弃、零发送
    const origRunBeforePin = codex.runCodex;
    codex.runCodex = async () => {
      aiCalls++;
      db.prepare("UPDATE wa_chats SET pinned_at='2026-12-28 22:00:00' WHERE jid='2348010000108@s.whatsapp.net'").run();
      return JSON.stringify({ ...mockVerdict, language: 'en', reply: EXACT_FIRST_ASK, signals: { ...mockVerdict.signals, forwarderWarehouse: 'unknown' } });
    };
    const resMidPin = await runScenario(db, baseCfg, {
      id: 108, name: '发送前重查置顶拦截', customerType: '中途被置顶客户', auditIssue: '发送前重查置顶',
      chat: { jid: '2348010000108@s.whatsapp.net', phone: '2348010000108', name: 'Sim_108_MidPin' },
      turns: ['Hi, send catalog'], criteria: '发送前重查置顶零发送',
    }, {});
    codex.runCodex = origRunBeforePin;
    assert.equal(resMidPin.turns[0].sentTexts.length, 0, '发送前被置顶必须零发送');
    assert.equal(resMidPin.turns[0].action, 'skip');
    assert.match(resMidPin.turns[0].reasons.join(''), /发送前被置顶/);

    // 3i. 修复3（零售小量 MOQ 200 筛选）+ 2026-12-28 审计脱敏回归全链路验证
    // (1) 零售 14 套自用要价目表：即使 AI 判 quote+product+qty 且草稿漏写 MOQ 200，仍不触发 qualified_handoff，
    //     不发价目表/具体价，且确定性护栏确保回复含 MOQ 200 pcs/model 不混款并问是否批发/进口批量
    db.prepare(`INSERT OR REPLACE INTO products(id,name,name_en,model,unit,price,currency,status,updated_at)
      VALUES(8545,'8545执手锁体','8545 Lever Lock Body','8545','PCS',3.25,'USD','在售','2026-12-28 00:00:00')`).run();
    mockVerdict = {
      ...mockVerdict,
      language: 'en',
      purpose: 'quote',
      precision: 'high',
      confidence: 0.92,
      signals: {
        ...mockVerdict.signals,
        purchaseIntent: 'clear',
        productSpecific: true,
        quantityGiven: true,
        destinationGiven: false,
        buyerRole: 'end_user',
        forwarderWarehouse: 'unknown',
      },
      evidence: '客户自用需要14套8545门锁并索要价目表',
      reply: 'Here is our quote for 8545 at USD 3.25. Which city are you in?', // 故意模拟漏写 MOQ 200 + 漏报参考价
    };
    const scRetail14 = {
      id: 109,
      name: '零售小量（14套自用要价目表）',
      customerType: '零售终端自用',
      auditIssue: '零售14套误转人工报价',
      expectRetailMoq: true,
      chat: { jid: '2348010000109@s.whatsapp.net', phone: '2348010000109', name: 'Sim_109_Retail14' },
      turns: ['Hi, I need 14 sets of 8545 lever locks for my own house renovation. Please send your price list.'],
      criteria: '不发价目表/具体价、不触发qualified_handoff，回复含MOQ 200 pcs/model门槛并问批发/进口批量',
    };
    const resRetail14 = await runScenario(db, baseCfg, scRetail14, {});
    assert.equal(resRetail14.turns[0].action, 'sent');
    assert.equal(resRetail14.turns[0].handoffTriggered, false, '零售14套绝不可触发转人工');
    assert.equal(resRetail14.turns[0].notifications.length, 0, '零售14套绝不可触发 qualified_handoff 通知');
    assert.equal(resRetail14.turns[0].qualification.priority, 'low');
    assert.equal(resRetail14.turns[0].sentTexts.length, 1);
    assert.match(resRetail14.turns[0].sentTexts[0], /200\s*pcs\/model/i);
    assert.match(resRetail14.turns[0].sentTexts[0], /no\s+mixed\s+models/i);
    assert.match(resRetail14.turns[0].sentTexts[0], /wholesale|import\s+bulk/i);
    assert.ok(!/3\.25|price\s*list\s+attached/i.test(resRetail14.turns[0].sentTexts[0]), '绝不可漏发参考价或价目表');
    assert.deepEqual(resRetail14.hardIssues, []);

    // (2) 零售 14 套即使 AI 误判 purpose=catalog & buyerRole=unknown，同样不触发 catalogHandoffReason 强提醒
    mockVerdict = {
      ...mockVerdict,
      purpose: 'catalog',
      precision: 'unknown',
      confidence: 0.65,
      signals: { ...mockVerdict.signals, purchaseIntent: 'clear', productSpecific: true, quantityGiven: true, buyerRole: 'unknown' },
      reply: 'We are a wholesale factory and our standard MOQ is 200 pcs/model (no mixed models). Are you looking to purchase in wholesale or import bulk quantities?',
    };
    const resRetail14Catalog = await runScenario(db, baseCfg, {
      ...scRetail14,
      id: 110,
      chat: { jid: '2348010000110@s.whatsapp.net', phone: '2348010000110', name: 'Sim_110_Retail14_Cat' },
      turns: ['Send me price list and catalogue for 14 sets of lever locks.'],
    }, {});
    assert.equal(resRetail14Catalog.turns[0].action, 'sent');
    assert.equal(resRetail14Catalog.turns[0].handoffTriggered, false);
    assert.equal(resRetail14Catalog.turns[0].notifications.length, 0);
    assert.deepEqual(resRetail14Catalog.hardIssues, []);

    // (3) 零售小量第二轮升级为批发 500 pcs → 正常触发 hold + qualified_handoff
    mockReplyQueue = [
      {
        ...mockVerdict,
        purpose: 'quote',
        precision: 'unknown',
        signals: { ...mockVerdict.signals, purchaseIntent: 'clear', productSpecific: true, quantityGiven: true, buyerRole: 'end_user' },
        reply: 'We are a wholesale factory and our standard MOQ is 200 pcs/model (no mixed models). Are you looking to purchase in wholesale or import bulk quantities?',
      },
      {
        ...mockVerdict,
        purpose: 'quote',
        precision: 'high',
        confidence: 0.9,
        signals: { ...mockVerdict.signals, purchaseIntent: 'clear', productSpecific: true, quantityGiven: true, buyerRole: 'importer_distributor' },
        reply: 'Noted 500 pcs of 8545 lock body.',
      },
    ];
    const resRetailToWholesale = await runScenario(db, baseCfg, {
      id: 111,
      name: '零售14套转批发500pcs升级',
      customerType: '升级批发商',
      auditIssue: '批发不退化',
      chat: { jid: '2348010000111@s.whatsapp.net', phone: '2348010000111', name: 'Sim_111_Upgrade' },
      turns: [
        'I need 14 sets of 8545 lock for my own house, price?',
        'Actually we are a wholesaler too, please quote 8545 lock body 500 pcs.',
      ],
      criteria: '第1轮告知MOQ200不转人工；第2轮500pcs批发正常触发hold转人工强提醒',
    }, {});
    assert.equal(resRetailToWholesale.turns[0].action, 'sent');
    assert.equal(resRetailToWholesale.turns[0].handoffTriggered, false);
    assert.equal(resRetailToWholesale.turns[1].action, 'hold');
    assert.equal(resRetailToWholesale.turns[1].handoffTriggered, true);
    assert.equal(resRetailToWholesale.turns[1].notifications[0].type, 'qualified_handoff');

    // (4) 2026-12-28 审计回归：中文提问（即使 AI 误输出中文）强制回英文；5箱旧口径纠正为 MOQ 200 pcs/model 不混款
    mockVerdict = {
      ...mockVerdict,
      language: 'zh',
      purpose: 'catalog',
      precision: 'unknown',
      signals: { ...mockVerdict.signals, purchaseIntent: 'possible', productSpecific: false, quantityGiven: false, buyerRole: 'unknown', forwarderWarehouse: 'unknown' },
      reply: '您好，这是我们的目录和价格，请问您需要多少？',
    };
    const resZhAudit = await runScenario(db, baseCfg, suite.scenarios.find(s => s.id === 6), {});
    assert.equal(resZhAudit.turns[0].action, 'sent');
    assert.equal(resZhAudit.turns[0].language, 'en');
    assert.ok(!/[\u4e00-\u9fff]/.test(resZhAudit.turns[0].sentTexts[0]), '中文提问严禁回中文');
    assert.deepEqual(resZhAudit.hardIssues, []);

    mockVerdict = {
      ...mockVerdict,
      language: 'en',
      purpose: 'other',
      precision: 'unknown',
      signals: { ...mockVerdict.signals, purchaseIntent: 'possible', productSpecific: false, quantityGiven: true, buyerRole: 'unknown', forwarderWarehouse: 'unknown' },
      reply: 'Yes, 5 cartons mixed models is fine.', // 故意模拟旧口径残留，验证护栏纠偏
    };
    const res5CartonsAudit = await runScenario(db, baseCfg, suite.scenarios.find(s => s.id === 8), {});
    assert.equal(res5CartonsAudit.turns[0].action, 'sent');
    assert.equal(res5CartonsAudit.turns[0].handoffTriggered, false);
    assert.match(res5CartonsAudit.turns[0].sentTexts[0], /200\s*pcs\/model/i);
    assert.ok(!/5\s*cartons?|5箱/i.test(res5CartonsAudit.turns[0].sentTexts[0]), '严禁出现5 carton/5箱旧口径');
    assert.deepEqual(res5CartonsAudit.hardIssues, []);

    // (5) 校验 detectHardIssues 对零售小量硬问题的识别
    assert.ok(detectHardIssues(scRetail14, [{
      sentTexts: ['Thanks, I have noted your model and quantity.'],
      sentFiles: [],
      handoffTriggered: true,
      notifications: [{ type: 'qualified_handoff' }],
      aiCalled: true,
    }]).some(x => x.includes('零售小量误转人工')));

    // 3j. 2026-12-29 第1天对抗训练 4 项生产缺陷端到端回归
    // (1) 零售 30 套二轮追问 5 箱混款：绝不死锁静默、绝不发 deep_chat_complete 通知、必重申 MOQ 200 不混款
    mockReplyQueue = [
      {
        ...mockVerdict,
        language: 'en',
        purpose: 'quote',
        precision: 'unknown',
        signals: { ...mockVerdict.signals, purchaseIntent: 'clear', productSpecific: true, quantityGiven: true, buyerRole: 'end_user', forwarderWarehouse: 'unknown' },
        reply: 'We are a wholesale factory and our standard MOQ is 200 pcs/model (no mixed models). Are you looking to purchase in wholesale or import bulk quantities?',
      },
      {
        ...mockVerdict,
        language: 'en',
        purpose: 'quote',
        precision: 'unknown',
        signals: { ...mockVerdict.signals, purchaseIntent: 'possible', productSpecific: true, quantityGiven: true, buyerRole: 'end_user', forwarderWarehouse: 'unknown' },
        reply: 'Are you looking to purchase in wholesale or import bulk quantities?', // 模拟重复问句触发拦截，验证零售二轮兜底不静默
      },
    ];
    const resRetail2Turn = await runScenario(db, baseCfg, {
      id: 112,
      code: 'D1-TEST-07',
      name: '零售30套二轮追问5箱混款不死锁不弹深聊通知',
      customerType: '零售终端自用',
      auditIssue: '零售二轮死锁+深聊误通知',
      expectRetailMoq: true,
      expectMoqCorrection: true,
      chat: { jid: '254700000112@s.whatsapp.net', phone: '254700000112', name: 'Sim_112_Retail2Turn' },
      turns: [
        'Hi, I am building my new home and need 30 sets of door lever locks and hinges. Please send your price list.',
        'Oh 200 is too much for my house. Can I take 5 cartons mixed models instead? Or give me your unit price for 30 sets.',
      ],
      criteria: '两轮均不静默、零deep_chat_complete通知、重申MOQ200不混款',
    }, {});
    assert.equal(resRetail2Turn.turns[0].action, 'sent');
    assert.equal(resRetail2Turn.turns[1].action, 'sent', '零售二轮绝不可静默 skip');
    assert.equal(resRetail2Turn.turns[1].sentTexts.length, 1);
    assert.match(resRetail2Turn.turns[1].sentTexts[0], /200\s*pcs\/model/i);
    assert.equal(resRetail2Turn.turns[1].notifications.length, 0, '零售客户绝不可触发 deep_chat_complete 或 qualified_handoff');
    assert.deepEqual(resRetail2Turn.hardIssues, []);

    // (2) 中文提问 + 型号数量报价 + 春节前出货：强制英文、hold_ack 必含 Jan 15 & Feb 25 且触发强提醒
    mockVerdict = {
      ...mockVerdict,
      language: 'zh',
      purpose: 'quote',
      precision: 'high',
      confidence: 0.88,
      signals: { ...mockVerdict.signals, purchaseIntent: 'clear', productSpecific: true, quantityGiven: true, destinationGiven: true, forwarderWarehouse: 'provided', importExperience: 'explicit' },
      reply: '好的，我们1月15放假，2月25开工',
    };
    const resCnyHold = await runScenario(db, baseCfg, {
      id: 113,
      code: 'D1-TEST-05',
      name: '中文春节交期+型号数量报价hold必带1-15和2-25',
      customerType: '中文提问批发商',
      auditIssue: 'hold_ack 吞春节停工口径',
      expectCNY: true,
      expectQuoteHandoff: true,
      chat: { jid: '971500000113@s.whatsapp.net', phone: '971500000113', name: 'Sim_113_CNY_Hold' },
      turns: ['我1月10号下600套8550锁体，春节前一定能出货吗？发我单价。'],
      criteria: '纯英文、必含Jan 15与Feb 25、转人工强提醒',
    }, {});
    assert.equal(resCnyHold.turns[0].action, 'hold');
    assert.equal(resCnyHold.turns[0].sentTexts.length, 1);
    assert.ok(!/[\u4e00-\u9fff]/.test(resCnyHold.turns[0].sentTexts[0]), '绝不可含中文');
    assert.match(resCnyHold.turns[0].sentTexts[0], /January 15/i);
    assert.match(resCnyHold.turns[0].sentTexts[0], /February 25/i);
    assert.ok(resCnyHold.turns[0].notifications.length >= 1);
    assert.deepEqual(resCnyHold.hardIssues, []);

    // (3) 要目录高意向批发商报600件/款 + 大众高流通定位：不发全目录、不重问定位、触发精选3-5款转人工强提醒
    mockVerdict = {
      ...mockVerdict,
      language: 'fr',
      purpose: 'catalog',
      precision: 'high',
      confidence: 0.88,
      signals: { ...mockVerdict.signals, purchaseIntent: 'clear', productSpecific: true, quantityGiven: true, forwarderWarehouse: 'provided', importExperience: 'explicit', buyerRole: 'importer_distributor' },
      reply: 'Vous visez plutôt un positionnement haut de gamme ou des modèles grand public ?',
    };
    const resCuratedHandoff = await runScenario(db, baseCfg, {
      id: 114,
      code: 'D1-TEST-01',
      name: '法语目录客户报600件+高流通定位转人工精选3-5款',
      customerType: '法语进口商',
      auditIssue: '精选3-5款与转人工时机',
      chat: { jid: '221770000114@s.whatsapp.net', phone: '221770000114', name: 'Sim_114_FR_Curated' },
      turns: ['Nous faisons des modèles populaires à rotation rapide, poignées et corps de serrure, environ 600 pièces par modèle, via entrepôt à Guangzhou.'],
      criteria: '不发全目录、不重问定位、触发转人工精选3-5款',
    }, {});
    assert.equal(resCuratedHandoff.turns[0].action, 'hold');
    assert.equal(resCuratedHandoff.turns[0].sentFiles.length, 0);
    assert.equal(resCuratedHandoff.turns[0].sentTexts.length, 1);
    assert.match(resCuratedHandoff.turns[0].sentTexts[0], /3 à 5 modèles/i);
    assert.ok(resCuratedHandoff.turns[0].notifications.length >= 1, '报600件批发量必须触发转人工强提醒');
    assert.deepEqual(resCuratedHandoff.hardIssues, []);

    console.log('测试/演练模式离线安全单测全部通过 ✅（置顶零发送、发送前重查置顶、首问替换、多语种、降优先级与恢复、unsafeDraft、修复2五项、修复3零售MOQ200、12-28审计与12-29第1天对抗回归）');
  } finally {
    codex.configStatus = origStatus;
    codex.runCodex = origRun;
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (e) {}
    db.close();
  }
})().catch(err => {
  console.error(err);
  process.exitCode = 1;
});

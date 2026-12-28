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

    // 3b. 多轮场景（场景 1）：验证第 1 轮出站消息写入内存会话，第 2 轮可承接历史且零真实发送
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
        buyerRole: 'unknown',
        existingCustomer: false,
        wantsSampleOrTour: false,
        consecutiveOffTopic: false,
      },
      riskFlags: [],
      evidence: '仅询问目录和价格',
      reply: 'Are you focusing on high-end models or fast-moving mass-market locks?',
    };
    const turn2Verdict = {
      ...mockVerdict,
      evidence: '客户表示做执手锁，继续了解单批采购量',
      reply: 'Got it, lever locks. What order quantity per model do you usually take per batch?',
    };
    mockReplyQueue = [mockVerdict, turn2Verdict];
    const sc1 = suite.scenarios.find(s => s.id === 1);
    const res1 = await runScenario(db, baseCfg, sc1, {});
    assert.equal(res1.realWhatsAppCalls, 0);
    assert.equal(res1.turns.length, 2);
    assert.equal(res1.turns[0].action, 'sent');
    assert.equal(res1.turns[0].sentTexts[0], mockVerdict.reply);
    assert.equal(res1.turns[1].action, 'sent');
    assert.equal(res1.turns[1].sentTexts[0], turn2Verdict.reply);
    assert.equal(aiCalls, 2);

    // 3c. 验证发送出口目录链接（含 foeve.vip/catalog）硬拦截并转人工
    db.prepare(`INSERT OR REPLACE INTO knowledge_articles(id,title,category,tags,content,updated_at)
      VALUES(999,'目录测试','选型指南','catalog','[打开目录](https://foeve.vip/catalog)', '2026-12-28 00:00:00')`).run();
    for (const badReply of [
      'Please check https://foeve.vip/catalog for all models.',
      'You can browse foeve.vip/catalog?utm=wa or https://foeve.vip/downloads/FOEVE-Door-Hardware-Catalog-2026.pdf',
      'Here is our full catalog PDF and price list attached.',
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
    let rawQueue = ['not valid json at all', JSON.stringify({ ...turn2Verdict, reply: 'Which lock model do you focus on?' })];
    codex.runCodex = async () => {
      aiCalls++;
      return rawQueue.length ? rawQueue.shift() : 'still broken json';
    };
    const scJsonRetry = { ...suite.scenarios[5], turns: [suite.scenarios[5].turns[0]] };
    const resJsonRecovered = await runScenario(db, baseCfg, scJsonRetry, {});
    assert.equal(resJsonRecovered.turns[0].action, 'sent', 'JSON 首次失败应自动重试并恢复成功');
    assert.equal(resJsonRecovered.turns[0].sentTexts[0], 'Which lock model do you focus on?');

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
      ...turn2Verdict,
      purpose: 'other',
      precision: 'unknown',
      reply: 'TT1073D uses keypad password and RFID card unlock only, with no fingerprint. How many pcs do you need?',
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

    console.log('测试/演练模式离线安全单测全部通过 ✅（置顶零发送、多轮隔离、unsafeDraft、单场景超时跳过、增量落盘、硬问题检测、修复2五项）');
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

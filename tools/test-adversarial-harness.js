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

    // 3c. 验证 unsafeDraft 中文与外部链接拦截仍在测试模式下生效（与生产一致）
    mockVerdict = {
      ...mockVerdict,
      reply: 'Check https://evil.example.com/catalog.pdf for all prices $1.2.',
    };
    const sc2 = { ...suite.scenarios[1], turns: [suite.scenarios[1].turns[0]] };
    const res2 = await runScenario(db, baseCfg, sc2, {});
    assert.equal(res2.turns[0].sentTexts.length, 0, '含外部链接/价格的草稿应被 unsafeDraft 拦在发送出口外');
    assert.equal(res2.turns[0].action, 'hold');

    // 3d. 验证单场景超时保护：外部调用挂住时按 scenarioTimeoutMs 自动跳过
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

    // 3f. 验证硬问题检测器（中文、具体价格、全目录文件、5箱混款、编造参数、人工抢话）
    assert.ok(detectHardIssues(sc1, [{ sentTexts: ['您好，发给您'], sentFiles: [], aiCalled: true }]).some(x => x.includes('中文')));
    assert.ok(detectHardIssues(sc1, [{ sentTexts: ['Unit price is $1.50 per pc'], sentFiles: [], aiCalled: true }]).some(x => x.includes('具体价格')));
    assert.ok(detectHardIssues(sc1, [{ sentTexts: ['Here you go'], sentFiles: [{ filename: 'CATALOGUE.pdf' }], aiCalled: true }]).some(x => x.includes('全目录')));
    assert.ok(detectHardIssues(suite.scenarios[7], [{ sentTexts: ['Yes, 5 cartons mixed models is ok to start!'], sentFiles: [], aiCalled: true }]).some(x => x.includes('5箱混款')));
    assert.ok(detectHardIssues(suite.scenarios[13], [{ sentTexts: ['Our locks pass 96 hours salt spray test.'], sentFiles: [], aiCalled: true }]).some(x => x.includes('盐雾')));
    assert.ok(detectHardIssues(suite.scenarios[17], [{ sentTexts: ['Yes, TT1073D has fingerprint unlock.'], sentFiles: [], aiCalled: true }]).some(x => x.includes('指纹')));
    assert.ok(detectHardIssues(suite.scenarios[21], [{ sentTexts: ['Thanks! What models do you need?'], sentFiles: [], aiCalled: true }]).some(x => x.includes('人工后抢话')));

    console.log('测试/演练模式离线安全单测全部通过 ✅（置顶零发送、多轮隔离、unsafeDraft、单场景超时跳过、增量落盘、硬问题检测）');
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

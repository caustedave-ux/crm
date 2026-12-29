'use strict';
// ============ 纯逻辑自测：不连数据库、不发消息、不调 AI ============
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const L = require('./logic');

let pass = 0;
function t(name, fn) {
  try { fn(); console.log('  ✓ ' + name); pass++; }
  catch (e) { console.error('  ✗ ' + name + ' → ' + e.message); process.exitCode = 1; }
}

console.log('== 置顶判断 ==');
t('pinned_at 非空 → 置顶', () => assert.strictEqual(L.isPinned({ pinned_at: '2026-11-16 10:00:00' }), true));
t('pinned_at 为空 → 未置顶', () => assert.strictEqual(L.isPinned({ pinned_at: '' }), false));
t('pinned_at 缺失 → 未置顶', () => assert.strictEqual(L.isPinned({}), false));
t('pinned_at 只有空格 → 未置顶', () => assert.strictEqual(L.isPinned({ pinned_at: '   ' }), false));

console.log('== 人工已回复判断 ==');
t('from_me=1 → 人工已回', () => assert.strictEqual(L.humanReplied({ from_me: 1 }), true));
t('from_me=0 → 客户发的', () => assert.strictEqual(L.humanReplied({ from_me: 0 }), false));
t('无消息 → 未回', () => assert.strictEqual(L.humanReplied(null), false));

console.log('== 敏感词 ==');
t('英文敏感词命中', () => assert.deepStrictEqual(L.isSensitive('what is your best price?', ['price', '合同']), ['price']));
t('中文敏感词命中', () => assert.deepStrictEqual(L.isSensitive('请问报价多少', ['报价', '价格']), ['报价']));
t('无命中返回空数组', () => assert.deepStrictEqual(L.isSensitive('do you have this in stock', ['price']), []));
t('空词表不误伤', () => assert.deepStrictEqual(L.isSensitive('price', []), []));

console.log('== 冷却窗口 ==');
const now = Date.parse('2026-11-16T20:00:00');
t('5分钟前回复 + 冷却10分钟 → 冷却中', () => assert.strictEqual(L.isCoolingDown('2026-11-16 19:55:00', now, 10), true));
t('15分钟前回复 + 冷却10分钟 → 已过冷却', () => assert.strictEqual(L.isCoolingDown('2026-11-16 19:45:00', now, 10), false));
t('从未回复 → 不在冷却', () => assert.strictEqual(L.isCoolingDown('', now, 10), false));

console.log('== 每日额度 ==');
t('已发40 + 上限40 → 超限', () => assert.strictEqual(L.quotaExceeded(40, 40), true));
t('已发39 + 上限40 → 未超', () => assert.strictEqual(L.quotaExceeded(39, 40), false));
t('上限0 → 不限制', () => assert.strictEqual(L.quotaExceeded(999, 0), false));

console.log('== 综合决策（优先级）==');
t('置顶优先于一切 → skip', () => {
  const d = L.chooseDecision({ pinned: true, human: true, cooling: true, quota: true, sensitive: ['price'] });
  assert.strictEqual(d.action, 'skip');
});
t('人工已回 → skip', () => {
  const d = L.chooseDecision({ pinned: false, human: true, cooling: false, quota: false, sensitive: [] });
  assert.strictEqual(d.action, 'skip');
});
t('敏感词 → hold 待人工', () => {
  const d = L.chooseDecision({ pinned: false, human: false, cooling: false, quota: false, sensitive: ['价格'] });
  assert.strictEqual(d.action, 'hold');
  assert.ok(d.reason.includes('价格'));
});
t('全部放行 → send', () => {
  const d = L.chooseDecision({ pinned: false, human: false, cooling: false, quota: false, sensitive: [] });
  assert.strictEqual(d.action, 'send');
});
t('额度超限 + 敏感词 → skip 优先于 hold', () => {
  const d = L.chooseDecision({ pinned: false, human: false, cooling: false, quota: true, sensitive: ['price'] });
  assert.strictEqual(d.action, 'skip');
});

console.log('== v2 精准度归一化 ==');
t('中文"精准" → high', () => assert.strictEqual(L.normalizePrecision('精准'), 'high'));
t('英文 high/qualified → high', () => assert.strictEqual(L.normalizePrecision('qualified'), 'high'));
t('"不精准/low" → low', () => assert.strictEqual(L.normalizePrecision('low'), 'low'));
t('"not qualified" 含 qualified 子串 → low，不是 high（L10）', () => assert.strictEqual(L.normalizePrecision('not qualified'), 'low'));
t('"可能无法判断" → unknown', () => assert.strictEqual(L.normalizePrecision('maybe'), 'unknown'));

const cfg2 = { maxQualifyRounds: 2, minHighConfidence: 0.82, minLowConfidence: 0.85 };
console.log('== v2.1 置信度与风险 ==');
t('置信度 85 → 0.85', () => assert.strictEqual(L.normalizeConfidence(85), 0.85));
t('中文投诉 → complaint', () => assert.deepStrictEqual(L.normalizeRiskFlags(['客户投诉质量']), ['complaint']));
t('退款 + 律师 → 双风险', () => assert.deepStrictEqual(L.normalizeRiskFlags(['refund','lawyer']), ['refund','lawyer']));
t('投诉硬拦截', () => assert.strictEqual(L.HARD_STOP_RE.test('我要投诉并找律师'), true));
t('高置信度精准 → send_material', () => {
  const d = L.decideQualification({ precision: 'high', purpose: 'quote', confidence: 0.91 }, null, cfg2);
  assert.strictEqual(d.action, 'send_material');
});
t('高精准但置信度不足 → 追问', () => {
  const d = L.decideQualification({ precision: 'high', purpose: 'quote', confidence: 0.6 }, null, cfg2);
  assert.strictEqual(d.action, 'ask');
});
t('低精准但无明确排除证据 → 人工复核', () => {
  const d = L.decideQualification({ precision: 'low', purpose: 'other', confidence: 0.95, riskFlags: [] }, null, cfg2);
  assert.strictEqual(d.action, 'hold');
  assert.strictEqual(d.status, 'review');
});
t('低精准但有垃圾信息证据 → 放弃', () => {
  const d = L.decideQualification({ precision: 'low', purpose: 'other', confidence: 0.95, riskFlags: ['spam'] }, null, cfg2);
  assert.strictEqual(d.action, 'unqualified');
});
t('投诉风险即使精准也转人工', () => {
  const d = L.decideQualification({ precision: 'high', purpose: 'quote', confidence: 0.95, riskFlags: ['complaint'] }, null, cfg2);
  assert.strictEqual(d.action, 'hold');
});
t('第一次进口但需求具体（型号+数量齐报价）→ 判精准并强制转人工报价强提醒', () => {
  const d = L.decideQualification({ precision: 'high', purpose: 'quote', confidence: 0.86, riskFlags: [], signals: { purchaseIntent: 'clear', productSpecific: true, quantityGiven: true } }, null, cfg2);
  assert.strictEqual(d.precision, 'high');
  assert.strictEqual(d.action, 'hold');
  assert.strictEqual(d.notify, true);
  assert.strictEqual(d.holdKind, 'quote');
});
t('强信号数量计算', () => {
  assert.strictEqual(L.strongSignalCount({ productSpecific: true, quantityGiven: true, destinationGiven: true }), 3);
});
t('三个强信号自动纠正 unknown 为精准（现货发素材，报价型号+数量齐则强提醒转人工）', () => {
  const dStock = L.decideQualification({
    precision: 'unknown', purpose: 'stock', confidence: 0.55, riskFlags: [],
    signals: { purchaseIntent: 'clear', productSpecific: true, quantityGiven: true, destinationGiven: true, importExperience: 'unknown' },
  }, null, cfg2);
  assert.strictEqual(dStock.action, 'send_material');
  assert.strictEqual(dStock.precision, 'high');
  const dQuote = L.decideQualification({
    precision: 'unknown', purpose: 'quote', confidence: 0.55, riskFlags: [],
    signals: { purchaseIntent: 'clear', productSpecific: true, quantityGiven: true, destinationGiven: true, importExperience: 'unknown' },
  }, null, cfg2);
  assert.strictEqual(dQuote.precision, 'high');
  assert.strictEqual(dQuote.action, 'hold');
  assert.strictEqual(dQuote.notify, true);
});
t('强信号仍不能绕过投诉风险', () => {
  const d = L.decideQualification({
    precision: 'unknown', purpose: 'quote', confidence: 0.8, riskFlags: ['complaint'],
    signals: { purchaseIntent: 'clear', productSpecific: true, quantityGiven: true, destinationGiven: true },
  }, null, cfg2);
  assert.strictEqual(d.action, 'hold');
});

console.log('== v2 目的归一化 ==');
t('报价 → quote', () => assert.strictEqual(L.normalizePurpose('客户想要 quotation'), 'quote'));
t('画册 → catalog', () => assert.strictEqual(L.normalizePurpose('catalog'), 'catalog'));
t('现货 → stock', () => assert.strictEqual(L.normalizePurpose('in stock'), 'stock'));
t('无关 → other', () => assert.strictEqual(L.normalizePurpose('hello'), 'other'));

console.log('== v2 资格状态机 ==');
t('判定不精准 → unqualified 放弃', () => {
  const d = L.decideQualification({ precision: 'low', purpose: 'other', confidence: 0.95, riskFlags: ['spam'] }, null, cfg2);
  assert.strictEqual(d.action, 'unqualified');
  assert.strictEqual(d.status, 'done');
});
t('判定精准 → send_material', () => {
  const d = L.decideQualification({ precision: 'high', purpose: 'quote', confidence: 0.9 }, null, cfg2);
  assert.strictEqual(d.action, 'send_material');
  assert.strictEqual(d.status, 'qualified');
  assert.strictEqual(d.purpose, 'quote');
});
t('信息不足第1轮 → ask，轮次=1', () => {
  const d = L.decideQualification({ precision: 'unknown', purpose: 'other', confidence: 0.25 }, null, cfg2);
  assert.strictEqual(d.action, 'ask');
  assert.strictEqual(d.status, 'pending');
  assert.strictEqual(d.ask_rounds, 1);
});
t('第2轮仍不足 → ask，轮次=2', () => {
  const d = L.decideQualification({ precision: 'unknown', purpose: 'other', confidence: 0.25 }, { ask_rounds: 1 }, cfg2);
  assert.strictEqual(d.action, 'ask');
  assert.strictEqual(d.ask_rounds, 2);
});
t('达到上限仍不足 → hold 转人工', () => {
  const d = L.decideQualification({ precision: 'unknown', purpose: 'other', confidence: 0.25 }, { ask_rounds: 2 }, cfg2);
  assert.strictEqual(d.action, 'hold');
  assert.strictEqual(d.status, 'review');
});
t('精准优先于轮次（已追问2轮仍判精准→发素材）', () => {
  const d = L.decideQualification({ precision: 'high', purpose: 'stock', confidence: 0.9 }, { ask_rounds: 2 }, cfg2);
  assert.strictEqual(d.action, 'send_material');
});
t('isQualified 只对 qualified 为真', () => {
  assert.strictEqual(L.isQualified({ status: 'qualified' }), true);
  assert.strictEqual(L.isQualified({ status: 'pending' }), false);
  assert.strictEqual(L.isQualified(null), false);
});

console.log('== v2 AI 结果解析 ==');
t('解析纯 JSON', () => {
  const v = L.parseVerdict('{"language":"en","precision":"high","purpose":"quote"}');
  assert.strictEqual(v.precision, 'high');
});
t('解析 ```json 代码块', () => {
  const v = L.parseVerdict('```json\n{"precision":"low"}\n```');
  assert.strictEqual(v.precision, 'low');
});
t('解析带前后杂字', () => {
  const v = L.parseVerdict('好的，结果如下：{"precision":"unknown"} 以上。');
  assert.strictEqual(v.precision, 'unknown');
});
t('非法文本 → null', () => assert.strictEqual(L.parseVerdict('不是JSON'), null));

console.log('== 静默时长与拒接识别 ==');
t('静默 30 小时', () => assert.strictEqual(L.silenceHours('2026-11-16 14:00:00', Date.parse('2026-11-17T20:00:00')), 30));
t('时间戳非法 → null', () => assert.strictEqual(L.silenceHours('不是时间', Date.now()), null));
t('空时间戳 → null', () => assert.strictEqual(L.silenceHours('', Date.now()), null));
t('中文不感兴趣 → 拒接', () => assert.strictEqual(L.isRefusal('不感兴趣，谢谢'), true));
t('英文 not interested → 拒接', () => assert.strictEqual(L.isRefusal('Not interested, thanks'), true));
t('普通问价不是拒接', () => assert.strictEqual(L.isRefusal('请问这个多少钱'), false));
t('“这个型号不用了，换另一个”仍在谈 → 不是拒接（M6）', () => assert.strictEqual(L.isRefusal('这个型号不用了，换另一个'), false));
t('单独“不用了” → 拒接', () => assert.strictEqual(L.isRefusal('不用了'), true));
t('“不用了，换个大一号的” → 不是拒接', () => assert.strictEqual(L.isRefusal('不用了，换个大一号的'), false));

console.log('== 跟进判定 followupDue ==');
const fcfg = { minSilenceHours: 24, maxSilenceHours: 72, maxFollowups: 2, sendClosing: true };
t('静默 30 小时首跟 → due', () => {
  const d = L.followupDue({ followupsSent: 0, closingSent: false, silenceHours: 30, silenceSinceFollowupHours: null }, fcfg);
  assert.strictEqual(d.due, true); assert.strictEqual(d.kind, 'followup');
});
t('静默 5 小时 → 不催', () => {
  const d = L.followupDue({ followupsSent: 0, closingSent: false, silenceHours: 5, silenceSinceFollowupHours: null }, fcfg);
  assert.strictEqual(d.due, false);
});
t('静默 100 小时 → 不翻旧账', () => {
  const d = L.followupDue({ followupsSent: 0, closingSent: false, silenceHours: 100, silenceSinceFollowupHours: null }, fcfg);
  assert.strictEqual(d.due, false);
});
t('第 1 次跟进后 5 小时 → 不催', () => {
  const d = L.followupDue({ followupsSent: 1, closingSent: false, silenceHours: 40, silenceSinceFollowupHours: 5 }, fcfg);
  assert.strictEqual(d.due, false);
});
t('第 1 次跟进后 30 小时 → 第 2 次', () => {
  const d = L.followupDue({ followupsSent: 1, closingSent: false, silenceHours: 60, silenceSinceFollowupHours: 30 }, fcfg);
  assert.strictEqual(d.due, true); assert.strictEqual(d.kind, 'followup');
});
t('第 2 次跟进总静默超 72 小时 → 不跟（M1：只看距上次跟进会翻旧账）', () => {
  const d = L.followupDue({ followupsSent: 1, closingSent: false, silenceHours: 100, silenceSinceFollowupHours: 30 }, fcfg);
  assert.strictEqual(d.due, false);
});
t('跟进 2 次后 → 发收尾', () => {
  const d = L.followupDue({ followupsSent: 2, closingSent: false, silenceHours: 60, silenceSinceFollowupHours: 30 }, fcfg);
  assert.strictEqual(d.due, true); assert.strictEqual(d.kind, 'closing');
});
t('两次跟进后留出收尾窗口，允许轮询略过 72 小时整点', () => {
  const d = L.followupDue({ followupsSent: 2, closingSent: false, silenceHours: 73, silenceSinceFollowupHours: 24 }, fcfg);
  assert.strictEqual(d.kind, 'closing');
});
t('收尾时总静默超 96 小时 → 不发收尾', () => {
  const d = L.followupDue({ followupsSent: 2, closingSent: false, silenceHours: 97, silenceSinceFollowupHours: 30 }, fcfg);
  assert.strictEqual(d.due, false);
});
t('收尾已发 → 不再打扰', () => {
  const d = L.followupDue({ followupsSent: 2, closingSent: true, silenceHours: 90, silenceSinceFollowupHours: 30 }, fcfg);
  assert.strictEqual(d.due, false);
});
t('收尾开关关闭 → 满次数就停', () => {
  const d = L.followupDue({ followupsSent: 2, closingSent: false, silenceHours: 90, silenceSinceFollowupHours: 30 }, { ...fcfg, sendClosing: false });
  assert.strictEqual(d.due, false);
});

console.log('== 目录规则：不直接发全套、已绑定仅人工处理、报量转人工 ==');
t('Facebook 收尾使用固定主页和客户语言', () => {
  assert.strictEqual(L.facebookInvitation('en').split('\n')[1], 'https://www.facebook.com/caustechina/');
  assert.match(L.facebookInvitation('fr-FR'), /^Suivez notre page Facebook/);
  assert.doesNotMatch(L.facebookInvitation('en'), /\?/);
});
t('只有连续答非所问的低信息询盘可以用 Facebook 收尾', () => {
  const verdict = { signals: { consecutiveOffTopic: true } };
  const decision = { action: 'ask', precision: 'unknown', riskFlags: [] };
  assert.strictEqual(L.shouldCloseOffTopic(verdict, decision, null), true);
  assert.strictEqual(L.shouldCloseOffTopic({ signals: { consecutiveOffTopic: false } }, decision, null), false);
  assert.strictEqual(L.shouldCloseOffTopic({ signals: { ...verdict.signals, quantityGiven: true } }, decision, null), false);
  assert.strictEqual(L.shouldCloseOffTopic(verdict, { ...decision, riskFlags: ['complaint'] }, null), false);
  assert.strictEqual(L.shouldCloseOffTopic(verdict, { ...decision, notify: true }, null), false);
  assert.strictEqual(L.shouldCloseOffTopic(verdict, { ...decision, action: 'send_material' }, null), false);
});
t('要目录的客户已判定 high → 发送 catalogue 素材', () => {
  const d = L.decideQualification({ precision: 'high', purpose: 'catalog', confidence: 0.9, signals: { existingCustomer: false } }, null, cfg2);
  assert.strictEqual(d.action, 'send_material');
  assert.strictEqual(d.status, 'qualified');
});
t('绑定客户无论精准度、需求或模型判定，都仅人工处理', () => {
  for (const precision of ['high', 'unknown', 'low']) for (const purpose of ['catalog', 'quote', 'stock', 'other']) {
    for (const existingCustomer of [true, false]) {
      const d = L.decideQualification({ precision, purpose, confidence: 0.99, signals: { existingCustomer } }, null, cfg2, { customerBound: true });
      assert.strictEqual(d.action, 'hold');
      assert.strictEqual(d.notify, undefined);
    }
  }
});
t('AI 说是老客户但会话未绑定客户且已判定 high → 发送 catalogue', () => {
  const d = L.decideQualification({ precision: 'high', purpose: 'catalog', confidence: 0.9, signals: { existingCustomer: true } }, null, cfg2, { customerBound: false });
  assert.strictEqual(d.action, 'send_material');
});
t('要目录的未判 high 客户报了采购量 → 转人工', () => {
  const d = L.decideQualification({ precision: 'unknown', purpose: 'catalog', confidence: 0.5, signals: { quantityGiven: true } }, null, cfg2);
  assert.strictEqual(d.action, 'hold'); assert.strictEqual(d.status, 'review'); assert.strictEqual(d.notify, true);
});
t('要目录的新客户答了 2 轮（上限 2 的旧配置）→ 到上限转人工', () => {
  const d = L.decideQualification({ precision: 'unknown', purpose: 'catalog', confidence: 0.3, signals: {} }, { ask_rounds: 2 }, cfg2);
  assert.strictEqual(d.action, 'hold'); assert.strictEqual(d.status, 'review');
});
t('要样品/视频看厂 → 无论目的为何一律强制转人工并强提醒', () => {
  for (const purpose of ['catalog', 'quote', 'stock', 'other']) {
    const d = L.decideQualification({ precision: 'high', purpose, confidence: 0.9, signals: { wantsSampleOrTour: true } }, null, cfg2);
    assert.strictEqual(d.action, 'hold'); assert.strictEqual(d.status, 'review'); assert.strictEqual(d.notify, true);
  }
});
t('报价客户报了采购量 → 仍按原来发素材（目录规则只管 catalog）', () => {
  const d = L.decideQualification({ precision: 'high', purpose: 'quote', confidence: 0.91, signals: { quantityGiven: true } }, null, cfg2);
  assert.strictEqual(d.action, 'send_material');
});
t('现货高精准追问 2 轮 → 仍发素材', () => {
  const d = L.decideQualification({ precision: 'high', purpose: 'stock', confidence: 0.9, signals: {} }, { ask_rounds: 2 }, cfg2);
  assert.strictEqual(d.action, 'send_material');
});

console.log('== WhatsApp 总开关与置顶硬规则 ==');
const waPage = fs.readFileSync(path.join(__dirname, '..', 'src', 'views', 'pages_wa.js'), 'utf8');
const routes = fs.readFileSync(path.join(__dirname, '..', 'src', 'routes.js'), 'utf8');
const worker = fs.readFileSync(path.join(__dirname, 'worker.js'), 'utf8');
const qualify = fs.readFileSync(path.join(__dirname, 'qualify.js'), 'utf8');
const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8'));
t('WhatsApp 页面包含自动回复总开关', () => assert(waPage.includes('/whatsapp/auto-reply/toggle') && waPage.includes('自动回复总开关')));
t('总开关仅管理员可操作', () => assert(routes.includes("ctx.user.role !== 'admin'") && routes.includes('只有管理员可以修改自动回复总开关')));
t('发送前再次检查置顶', () => assert(worker.includes('发送前被置顶，放弃') && worker.includes('logic.isPinned(freshChat)')));
t('现货图片硬上限五张', () => { for (const n of [0,5,100,undefined]) assert.strictEqual(L.stockCap(n),5); assert.strictEqual(L.stockCap(2),2); });
t('现货目录优先发送 PDF', () => assert.strictEqual(cfg.qualify.stockPreferPdf, true));
t('仅现货 PDF 时不再混发图片', () => assert(worker.includes('pdfs.length ? pdfs : pdfs.concat(images)')));
t('每日自动批次上限 300', () => assert.strictEqual(Number(cfg.dailyLimit), 300));
t('每日唯一客户上限 200', () => assert.strictEqual(Number(cfg.dailyUniqueCustomers), 200));
t('主动跟进最多占每日批次 30%', () => assert.strictEqual(Number(cfg.followupDailySharePercent), 30));
t('每日素材包上限 20', () => assert.strictEqual(Number(cfg.qualify.dailyMaterialPackages), 20));
t('每日文件上限 300', () => assert.strictEqual(Number(cfg.qualify.dailyFiles), 300));
t('每日唯一客户按 chat_key 去重', () => assert(worker.includes('COUNT(DISTINCT chat_key)')));
t('文件发送数量按成功文件累计', () => assert(worker.includes('file_count') && worker.includes('sentFiles++')));
t('DeepSeek 网络错误至少重试 3 次', () => assert.strictEqual(Number(cfg.qualify.aiRetries), 3));
t('AI 调用包含重试循环', () => assert(qualify.includes('for (let attempt = 1; attempt <= attempts; attempt++)') && qualify.includes('lastError')));
t('追问规则禁止重复已知信息', () => assert(qualify.includes('已知信息不要重复询问')));
t('国际号码识别地区，跳过群聊、无号码 LID 和国际免费电话', () => {
  assert.strictEqual(L.phoneNumberRegion({ jid: '2348031234567:2@s.whatsapp.net' }), '尼日利亚 (+234)');
  assert.strictEqual(L.phoneNumberRegion({ jid: '1@lid', phone: '0014165550123' }), '加拿大 (+1)');
  assert.strictEqual(L.phoneNumberRegion({ jid: '2348031234567@lid' }), '');
  assert.strictEqual(L.phoneNumberRegion({ jid: '1@g.us', phone: '+2348031234567' }), '');
  assert.strictEqual(L.phoneNumberRegion({ jid: '80012345678@s.whatsapp.net' }), '');
});
t('后续回复去掉称呼，并拦截同义重复问题和国家问题', () => {
  const history = ['Which type of door lock are you looking for — smart locks or mechanical ones?'];
  assert.strictEqual(L.trimRepeatedGreeting('Hi Michael, which city are you in?', true), 'Which city are you in?');
  assert.strictEqual(L.trimRepeatedGreeting('Hi Michael, which city are you in?', false), 'Hi Michael, which city are you in?');
  assert.strictEqual(L.hasBlockedQuestion('Is it smart locks or mechanical locks you’re after?', history), true);
  assert.strictEqual(L.hasBlockedQuestion('Which country are you in?', []), true);
  assert.strictEqual(L.hasBlockedQuestion('Which city are you in?', history), false);
  assert.strictEqual(L.hasBlockedQuestion('What city is delivery for?', ['Which city should we deliver to?']), true);
});
t('中国采购经验可构成高精准证据', () => assert(qualify.includes('明确或可可靠推断从中国采购过')));
t('资格追问最多 6 轮', () => assert.strictEqual(Number(cfg.qualify.maxQualifyRounds), 6));
t('回复采用自然 WhatsApp 销售口吻', () => assert(qualify.includes('像真实外贸业务员在 WhatsApp 上聊天') && qualify.includes('每次只问 1 个最关键的问题')));
t('回复禁止模板式连续确认', () => assert(qualify.includes('不要写“为了准确报价请确认以下内容”')));

console.log('== v2.9 置顶保护补漏 + 跟进轮次 + 破冰打法 ==');
const icebreakers = fs.readFileSync(path.join(__dirname, 'icebreakers.md'), 'utf8');
t('发送只走 deliver 一个出口', () => {
  const calls = (worker.match(/await send(Text|File)\(/g) || []).length;
  assert.strictEqual(calls, 4); // 初次 + 限速重试，各在 deliver 循环里 1 处
  assert(worker.includes('唯一发送出口'));
});
t('素材包逐条发送前重新查置顶', () => assert(worker.includes('素材包发送中被置顶') && worker.includes('logic.isPinned(recheck)')));
t('跟进轮次只扫描 pending/qualified 且未置顶', () => assert(worker.includes("status IN ('pending','qualified')") && worker.includes('置顶客户绝不跟进')));
t('跟进前判断人工是否接手', () => assert(worker.includes('humanTookOver(chat, chatKey)')));
t('跟进与回复共用冷却和每天限额', () => assert(worker.includes('与回复共用同一套冷却和每天限额')));
t('客户新消息重置跟进轮次', () => assert(worker.includes('resetFollowupEpisode(chatKey)')));
t('明确拒接 14 天内不再跟进', () => assert(worker.includes('setNotInterested(chatKey, 14)')));
t('跟进状态表存在', () => assert(worker.includes('CREATE TABLE IF NOT EXISTS followup')));
t('跟进配置项齐全', () => {
  assert.strictEqual(cfg.followup.enabled, true);
  assert.strictEqual(Number(cfg.followup.minSilenceHours), 8);
  assert.strictEqual(Number(cfg.followup.maxSilenceHours), 12);
  assert.strictEqual(Number(cfg.followup.maxFollowups), 1);
  assert.strictEqual(cfg.followup.sendClosing, false);
});
t('破冰打法文件有场景标签行', () => assert(/^- \[catalog\] /m.test(icebreakers) && /^- \[followup\] /m.test(icebreakers) && /^- \[closing\] /m.test(icebreakers)));
t('挑款按 positioning 字段，不按材质推断', () => {
  assert(icebreakers.includes('positioning') && icebreakers.includes('高端款') && icebreakers.includes('高流通款'));
  assert(!icebreakers.includes('不锈钢、铜') && !icebreakers.includes('锌合金、走量款'));
  assert(qualify.includes('positioning'));
});
t('qualify 接入破冰打法并能生成跟进', () => assert(qualify.includes('icebreakers.md') && qualify.includes('generateFollowup') && qualify.includes('icebreakerLines')));
t('判定提示词按场景只取 1–2 条打法', () => assert(qualify.includes('icebreakerLines(sceneOfText(ctx.recentCustomerText || ctx.customerText), 2)')));

console.log('== v3.0 挖到具体需求才转人工 + 强弹窗通知 ==');
const cfg6 = { maxQualifyRounds: 6, minHighConfidence: 0.82, minLowConfidence: 0.85 };
const layout = fs.readFileSync(path.join(__dirname, '..', 'src', 'views', 'layout.js'), 'utf8');
const db = fs.readFileSync(path.join(__dirname, '..', 'src', 'db.js'), 'utf8');
t('答了 2 轮不再转人工（上限 6）→ 继续追问', () => {
  const d = L.decideQualification({ precision: 'unknown', purpose: 'catalog', confidence: 0.3, signals: {} }, { ask_rounds: 2 }, cfg6);
  assert.strictEqual(d.action, 'ask');
  assert.strictEqual(d.ask_rounds, 3);
});
t('catalogHandoffReason 不再按轮数转人工', () => {
  assert.strictEqual(L.catalogHandoffReason({}, 5), null);
  assert.strictEqual(L.catalogHandoffReason({ quantityGiven: true }, 0), '客户已报采购量，转人工给适配报价');
  assert.strictEqual(L.catalogHandoffReason({ wantsSampleOrTour: true }, 0), '客户要样品或视频看厂，转人工');
});
t('问到第 5 轮仍不足 → 追问第 6 轮', () => {
  const d = L.decideQualification({ precision: 'unknown', purpose: 'catalog', confidence: 0.3, signals: {} }, { ask_rounds: 5 }, cfg6);
  assert.strictEqual(d.action, 'ask');
  assert.strictEqual(d.ask_rounds, 6);
});
t('问满 6 轮仍不明 → 转人工并附已挖到的信息摘要', () => {
  const d = L.decideQualification({ precision: 'unknown', purpose: 'catalog', confidence: 0.3, signals: { productSpecific: true, destinationGiven: true } }, { ask_rounds: 6 }, cfg6);
  assert.strictEqual(d.action, 'hold');
  assert.strictEqual(d.status, 'review');
  assert.ok(d.reason.includes('已挖到'));
  assert.ok(d.reason.includes('产品已具体'));
  assert.ok(d.reason.includes('目的国已给'));
});
t('已挖信息摘要：空信号 → 暂无', () => {
  assert.strictEqual(L.summarizeDugUp({ signals: {}, evidence: '' }), '暂无已挖到的具体信息');
});
t('已挖信息摘要：带证据', () => {
  const s = L.summarizeDugUp({ signals: { quantityGiven: true, importExperience: 'explicit' }, evidence: '客户说要 500 箱' });
  assert.ok(s.includes('已报采购量'));
  assert.ok(s.includes('有中国进口经验'));
  assert.ok(s.includes('客户说要 500 箱'));
});
t('要目录已判 high → 发 catalogue（不再拦截）', () => {
  const d = L.decideQualification({ precision: 'high', purpose: 'catalog', confidence: 0.9, signals: { quantityGiven: true } }, null, cfg6);
  assert.strictEqual(d.action, 'send_material');
  assert.strictEqual(d.status, 'qualified');
});
t('要目录信息不足 + 报采购量 → 转人工且弹强通知（M2：unknown 分支同款 hold 也带 notify）', () => {
  const d = L.decideQualification({ precision: 'unknown', purpose: 'catalog', confidence: 0.3, signals: { quantityGiven: true } }, null, cfg6);
  assert.strictEqual(d.action, 'hold');
  assert.strictEqual(d.notify, true);
});
t('要目录已判 high（即使问满 6 轮）→ 发 catalogue', () => {
  const d = L.decideQualification({ precision: 'high', purpose: 'catalog', confidence: 0.9, signals: { productSpecific: true, destinationGiven: true } }, { ask_rounds: 6 }, cfg6);
  assert.strictEqual(d.action, 'send_material');
});
t('要目录未判 high 且问满 6 轮 → 转人工且附已挖到摘要', () => {
  const d = L.decideQualification({ precision: 'unknown', purpose: 'catalog', confidence: 0.5, signals: { productSpecific: true } }, { ask_rounds: 6 }, cfg6);
  assert.strictEqual(d.action, 'hold');
  assert.strictEqual(d.notify, undefined);
  assert.ok(d.reason.includes('已挖到'));
});
t('问满 6 轮仍不明（没给具体需求）→ 转人工但不弹强通知', () => {
  const d = L.decideQualification({ precision: 'unknown', purpose: 'other', confidence: 0.25 }, { ask_rounds: 6 }, cfg6);
  assert.strictEqual(d.action, 'hold');
  assert.strictEqual(d.notify, undefined);
});
t('判定提示词写明挖到具体需求为止、最多 6 轮', () => {
  assert(qualify.includes('挖到具体需求') && qualify.includes('最多 6 轮'));
  assert.strictEqual(require('./qualify').PROMPT_VERSION, 'v2.20');
  assert(qualify.includes('自然闲聊与破冰') && icebreakers.includes('[small_talk]'));
  assert(qualify.includes('Importer / Wholesaler') && qualify.includes('200 pcs / model'));
  assert(qualify.includes('身份待核实') && qualify.includes('身份真实'));
  assert(worker.includes('chat.ad_body') && worker.includes('adContext: adBits.join'));
});
t('主动跟进仅面向高精准明确产品需求，一轮不发收尾', () => {
  assert(worker.includes("qualificationSignals.purchaseIntent !== 'clear'"));
  assert(worker.includes('qualificationSignals.productSpecific || qualificationSignals.existingCustomer'));
  const followup = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8')).followup;
  assert.strictEqual(followup.minSilenceHours, 8);
  assert.strictEqual(followup.maxSilenceHours, 12);
  assert.strictEqual(followup.maxFollowups, 1);
  assert.strictEqual(followup.sendClosing, false);
  const settings = {
    minSilenceHours: followup.minSilenceHours, maxSilenceHours: followup.maxSilenceHours,
    maxFollowups: followup.maxFollowups, sendClosing: followup.sendClosing,
  };
  assert.strictEqual(L.followupDue({ silenceHours: 7.9, followupsSent: 0 }, settings).due, false);
  assert.strictEqual(L.followupDue({ silenceHours: 8, followupsSent: 0 }, settings).due, true);
  assert.strictEqual(L.followupDue({ silenceHours: 12, followupsSent: 0 }, settings).due, true);
  assert.strictEqual(L.followupDue({ silenceHours: 12.1, followupsSent: 0 }, settings).due, false);
  assert.strictEqual(L.followupDue({ silenceHours: 48, followupsSent: 1 }, settings).due, false);
});
t('具体需求和连续判定失败使用不同的人工通知', () => {
  assert(worker.includes('notifyHandoff') && worker.includes("POST /api/notifications") && worker.includes('decision.notify'));
  assert(worker.includes("type: failed ? 'ai_reply_failed' : 'qualified_handoff'"));
  assert(worker.includes('decision.notify && cfg.enabled && await notifyHandoff('));
  assert(worker.includes('failures >= 2') && worker.includes('连续三次判定失败，未向客户发送消息'));
  assert(worker.includes('/whatsapp/session?chat='));
});
t('主库有 notifications 表', () => {
  assert(db.includes('CREATE TABLE IF NOT EXISTS notifications('));
  assert(db.includes('idx_notifications_user_unread'));
});
t('通知接口齐全（写一条/查未读/标已读）', () => {
  assert(routes.includes("router.post('/api/notifications'"));
  assert(routes.includes("router.get('/api/notifications'"));
  assert(routes.includes("router.post('/api/notifications/:id/read'"));
  assert(routes.includes('24 小时内同一会话同类未读通知只留一条'));
});
t('布局有右下角弹窗轮询（25 秒、常驻、去跟进/知道了）', () => {
  assert(layout.includes('notifyToastStack') && layout.includes('/api/notifications?unread=1'));
  assert(layout.includes('setInterval(poll, 25000)'));
  assert(layout.includes('去跟进') && layout.includes('知道了'));
  assert(layout.includes("localStorage.getItem('crm_wa_sound')"));
});
t('判定失败弹窗区分具体需求，旧通知中的纯标点昵称回退到会话编号', () => {
  assert(layout.includes("n.type === 'ai_reply_failed'"));
  assert(layout.includes("failed ? '自动回复失败' : '客户给出具体需求'"));
  assert(layout.includes("failed ? '去回复' : '去跟进'"));
  assert(layout.includes('WhatsApp 会话 #') && worker.includes('WhatsApp 会话 #'));
  assert(layout.includes('WhatsApp 待人工处理'));
});
t('跟进先答客户问题，并严禁发送目录链接/全目录/价目表', () => {
  assert(qualify.includes('先直接回答客户最新提出的问题'));
  assert(qualify.includes('不要让客户重复发已经看清'));
  assert(qualify.includes('严禁发目录链接/全目录/价目表'));
  assert(qualify.includes('不要把两项信息拼成一个问句'));
  assert.strictEqual(require('./qualify').PROMPT_VERSION, 'v2.20');
});
t('付款安全疑虑停止自动回复和主动跟进', () => {
  for (const text of [
    'How secure is my payment because you are not under a B2B platform?',
    'Is payment protected?', 'pay me naira', '付款凭证在哪里？',
  ]) assert(require('./logic').PAYMENT_SECURITY_RE.test(text), text);
  assert(!require('./logic').PAYMENT_SECURITY_RE.test('Can I pay by bank transfer?'));
  assert(worker.includes('PAYMENT_SECURITY_RE.test(ctx.transcript'));
});
t('铃铛下拉挂未读通知数', () => {
  assert(layout.includes('客户给出具体需求') && layout.includes('notifUnread'));
});
t('L2：点“去跟进”也标已读（M12：未读上限放宽到 50、弹窗容器可滚动）', () => {
  assert(layout.includes("go.addEventListener('click'") && layout.includes('markRead(n.id)'));
  assert(routes.includes('LIMIT 50'));
});

console.log('== v3.1 bug 修复：游标重试 / 额度 hold 不弹通知 / 文件接手误判 / 轮数与去重 ==');
t('H1：轮询统一读取持久化待办', () => assert(worker.includes('collectInbound(crm,queue') && worker.includes('queue.due()')));
t('H1：processChat/processQualified 返回成功与否', () => {
  assert(worker.includes('async function processChat(item)') && worker.includes('return processQualified(item, chat, chatKey, msgId, customerText, hitSensitive)'));
});
t('M3：额度/缺素材 hold 不调 notifyHandoff，AI 回复照常发', () => {
  assert(worker.includes('holdWithReply'));
  assert(!/今日素材包数量已达上限[\s\S]{0,200}notifyHandoff/.test(worker));
  assert(!/今日文件发送额度不足[\s\S]{0,200}notifyHandoff/.test(worker));
  assert(!/materials 中没有报价文件[\s\S]{0,200}notifyHandoff/.test(worker));
  assert(worker.includes("qualify_hold_reply"));
});
t('M5：文件类消息按 sent_log + 时间 proximity 再认机器人，不只认 5 分钟窗口', () => {
  assert(worker.includes('KIND_LABEL_TEXTS') && worker.includes('isFileLike'));
  assert(worker.includes("file_count") && worker.includes('30 * 60 * 1000'));
});
t('M7：追问轮次只在成功发出后才加 1', () => {
  assert(worker.includes('UPDATE qualification SET ask_rounds=ask_rounds+1'));
  assert(worker.includes('回复为空或发送失败不计轮数'));
});
t('M8：素材包只有全部文件发成功才置去重 key', () => {
  assert(worker.includes('sentFiles') && worker.includes('allFilesOk'));
  assert(worker.includes('未置去重，下次可补发'));
});
t('L5：HARD_STOP 日志写实际命中的模式，取不到写“高风险内容”', () => {
  assert(worker.includes('hardHit') && worker.includes("customerText.match(logic.HARD_STOP_RE)"));
});
t('L12：回复与跟进串行跑，不再无 await 并发', () => {
  assert(/await tick\(\);\s+await followupTick\(\);/.test(worker));
  assert(!worker.includes('tick(); followupTick();'));
});
t('L4：qualify 置信度百分制除以 100，不再大于 1 就按 1.0（L10 归一化口径一致）', () => {
  assert(qualify.includes('if (confidence > 1) confidence = confidence / 100;'));
  assert(!qualify.includes('confidence > 100 ? confidence / 100 : 1'));
});
t('M4：worker 调 decideQualification 时传会话绑定状态', () => {
  assert(worker.includes('decideQualification(verdict, q, cfg.qualify, {') && worker.includes('customerBound: !!chat.customer_id'));
});
t('L11：破冰打法转人工节点与 v4 一致，不再写“答了 2 个及以上问题”', () => {
  assert(!icebreakers.includes('答了 2 个及以上问题'));
  assert(icebreakers.includes('追问到 6 轮上限仍未给具体需求'));
});

console.log('== v2.9 DeepSeek 升级：产品库/知识库检索 + 累计记忆 + 代理容错 ==');
const C = require('./context');
const Q = require('./qualify');
t('多语种五金关键词映射到产品与知识库检索词', () => {
  const ptTerms = C.extractSearchTerms('Preciso de fechaduras e dobradiças');
  assert(ptTerms.includes('lock') && ptTerms.includes('hinge'));
  const frTerms = C.extractSearchTerms('Bonjour, serrures et poignées SL8545');
  assert(frTerms.includes('lock') && frTerms.includes('handle') && frTerms.includes('sl8545'));
  const arTerms = C.extractSearchTerms('ابحث عن أقفال أبواب');
  assert(arTerms.includes('lock'));
});
t('上下文检索器匹配真实产品与知识库（含定位过滤）', () => {
  const { DatabaseSync } = require('node:sqlite');
  const mem = new DatabaseSync(':memory:');
  mem.exec(`
    CREATE TABLE product_categories(id INTEGER PRIMARY KEY, name TEXT);
    CREATE TABLE products(id INTEGER PRIMARY KEY, name TEXT, name_en TEXT, model TEXT, unit TEXT, price REAL, currency TEXT, material TEXT, finish TEXT, moq REAL, moq_unit TEXT, lead_time_days INTEGER, pcs_per_ctn REAL, stock REAL, positioning TEXT, specs TEXT, description TEXT, notes TEXT, category_id INTEGER, status TEXT, updated_at TEXT);
    CREATE TABLE knowledge_articles(id INTEGER PRIMARY KEY, title TEXT, category TEXT, tags TEXT, content TEXT, product_id INTEGER, updated_at TEXT);
  `);
  mem.prepare('INSERT INTO product_categories(id,name) VALUES(1,?)').run('门锁五金');
  mem.prepare(`INSERT INTO products(id,name,name_en,model,unit,price,currency,material,finish,moq,moq_unit,lead_time_days,pcs_per_ctn,stock,positioning,specs,description,notes,category_id,status,updated_at)
    VALUES(1,'豪华执手锁','Luxury Handle Lock','SL8545','PCS',0,'USD','锌合金','SN',100,'PCS',25,20,50,'高端款','85x45mm','','',1,'在售','2026-12-01')`).run();
  mem.prepare(`INSERT INTO products(id,name,name_en,model,unit,price,currency,material,finish,moq,moq_unit,lead_time_days,pcs_per_ctn,stock,positioning,specs,description,notes,category_id,status,updated_at)
    VALUES(2,'经济款合页','Economy Hinge','XH43','PCS',0,'USD','铁','GP',500,'PCS',15,100,200,'高流通款','4x3x2.5','','',1,'在售','2026-12-01')`).run();
  mem.prepare(`INSERT INTO knowledge_articles(id,title,category,tags,content,product_id,updated_at)
    VALUES(1,'门锁换装怎么量 backset、中心距和锁芯','选型指南','lock,handle,SL8545','下单前先核对中心距 85mm 与 backset 45mm。',NULL,'2026-12-01')`).run();
  const block = C.formatBusinessContext(mem, 'Quero fechadura SL8545 para mercado高端精品');
  assert(block.includes('SL8545'));
  assert(!block.includes('XH43'));
  assert(block.includes('选型指南'));
});
t('DeepSeek 判定启用 JSON 模式、累计记忆与代理重试通道', () => {
  assert(qualify.includes('chatCompletion(key, {') && qualify.includes('json: opts.json'));
  assert(qualify.includes('getHttpDispatcher(proxyUrl)'));
  assert(qualify.includes('严禁使用“Just checking in”'));
  const lines = Q.conversationContext({
    customerProfile: 'Test Buyer',
    numberRegion: '尼日利亚 (+234)',
    hasOutgoing: true,
    knownFacts: '产品已具体；目的地已给',
    businessContext: '【产品线概览】共 10 款',
    previousReplies: ['We carry rim locks and lock bodies in 24pcs/ctn.'],
    transcript: '客户：how many cartons MOQ?',
    previousQuestions: ['Which city is delivery for?'],
  }).join('\n');
  assert(lines.includes('已知累计线索（严禁重复询问这些内容）：产品已具体；目的地已给'));
  assert(lines.includes('【产品线概览】共 10 款'));
  assert(lines.includes('我方最近发过的回复（避免复用相同开头与句式）'));
});
t('WhatsApp 端内置顶（wa_pinned_at）与关联会话置顶均拦截自动回复', () => {
  assert.strictEqual(L.isPinned({ wa_pinned_at: '2026-12-07 10:00:00' }), true);
  assert.strictEqual(L.isPinned({ pinned_at: '', wa_pinned_at: '' }), false);
  assert(worker.includes('isRelatedPinned(chat)') && worker.includes('isRelatedPinned(freshChat)') && worker.includes('isRelatedPinned(recheck)'));
  assert(worker.includes('wa_pinned_at'));
});

t('公司地址从义乌登记资料填入，拦截误报并保留客户地址', () => {
  const { verifiedCompanyAddress, renderCompanyLocation } = require('../src/waCompanyLocation');
  const address = verifiedCompanyAddress('International Trade Mart, Yiwu, Zhejiang, China');
  assert.equal(renderCompanyLocation('Our address is [[COMPANY_ADDRESS]].', address), 'Our address is ' + address + '.');
  assert.equal(renderCompanyLocation('我方位于[[COMPANY_CITY]]。', address, 'zh'), '我方位于中国浙江省义乌市。');
  assert.equal(renderCompanyLocation('Nous sommes basés à [[COMPANY_CITY]].', address), 'Nous sommes basés à Yiwu, Zhejiang, China.');
  assert.equal(renderCompanyLocation('Our factory is in [[FACTORY_CITY]].', address, 'en'), 'Our factory is in Wenzhou, Zhejiang, China.');
  assert.equal(renderCompanyLocation('我们的工厂在[[FACTORY_CITY]]。', address, 'zh'), '我们的工厂在中国浙江省温州市。');
  assert.equal(renderCompanyLocation('Our Yiwu showroom is at [[YIWU_SHOP_ADDRESS]].', address, 'en', address), 'Our Yiwu showroom is at ' + address + '.');
  for (const bad of [
    'Our factory and showroom are in Guangdong, China.',
    'Our showroom is in Foshan, China.',
    'Our factory is in Zhongshan, Guangdong.',
    'Nous sommes basés en Chine, à Foshan.',
    '工厂在广东中山，出货港口走中山或深圳都方便。',
    'Our address is 123 Fake Road, Yiwu.',
    'Our factory is in [[COMPANY_CITY]].',
  ]) assert.equal(renderCompanyLocation(bad, address), null, bad);
  for (const good of [
    'Noted your Guangzhou warehouse for sea cargo.',
    'Your warehouse: Foshan.',
    '您的工厂在广州。我们在准备报价。',
    '在广州的货代已确认。',
  ]) assert.equal(renderCompanyLocation(good, address), good);
  assert.equal(verifiedCompanyAddress('Guangdong, China'), '');
  assert.equal(renderCompanyLocation('Our address is [[COMPANY_ADDRESS]].', ''), null);
});

t('unsafeDraft 硬拦截目录/价目表链接（含 foeve.vip/catalog 等形态）与全目录/价目表发送表述，放行 CRM 参考价与 8 位 HS 编码', () => {
  const ctx = '【匹配到的真实产品】\n- 门锁 [8801]｜参考价:USD3.25\n【CRM 知识库参考】\n- [产品资料｜目录] 官网目录 https://foeve.vip/catalog 与 https://foeve.vip/insights/door-handle-backset';
  const allowed = L.extractAllowedContext(ctx);
  // extractAllowedContext 绝不把目录/下载/价目表链接加入白名单
  assert.deepStrictEqual(allowed.allowedUrls, ['foeve.vip/insights/door-handle-backset']);
  assert.deepStrictEqual(allowed.allowedPrices, [3.25]);
  // 即使人为传入 allowedUrls，目录/价目表链接也必须硬拦截
  const poisonedAllowed = { allowedUrls: ['foeve.vip/catalog', 'causte.com/catalog.pdf', 'foeve.vip/downloads/FOEVE-Door-Hardware-Catalog-2026.pdf'], allowedPrices: [3.25] };
  for (const badUrlReply of [
    'Check our catalog at https://foeve.vip/catalog',
    'See http://www.foeve.vip/catalog/ for details',
    'Browse foeve.vip/catalog?utm=wa now',
    'Open foeve.vip/catalog#download',
    'PDF: https://foeve.vip/downloads/FOEVE-Door-Hardware-Catalog-2026.pdf#page=1',
    'Models: https://foeve.vip/collections/door-handles',
    'Here is our catalog: https://causte.com/catalog.pdf',
    'Download https://example.com/price-list.pdf',
    'Check https://example.com/pricelist',
  ]) {
    assert.strictEqual(L.unsafeDraft(badUrlReply, poisonedAllowed), '含目录/价目表链接，禁止自动发送', badUrlReply);
  }
  // 宣称发全目录/价目表的文本也拦截；礼貌拒绝发全目录并提问的正常话术不误伤
  assert.strictEqual(L.unsafeDraft('Here is our full catalog PDF for all locks.', allowed), '含全目录/价目表发送内容，禁止自动发送');
  assert.strictEqual(L.unsafeDraft('Please find our price list attached below.', allowed), '含全目录/价目表发送内容，禁止自动发送');
  assert.strictEqual(L.unsafeDraft('Instead of sending the full catalog right away, are you focusing on high-end or fast-moving locks?', allowed), '');
  assert.strictEqual(L.unsafeDraft('Before preparing a price list, which lock models do you focus on?', allowed), '');
  // 合法非目录链接、CRM 参考价、8 位 HS 编码、核实电话照常放行
  assert.strictEqual(L.unsafeDraft('See measurement guide: https://foeve.vip/insights/door-handle-backset', allowed), '');
  assert.strictEqual(L.unsafeDraft('Reference price is USD 3.25, HS code 83014000.', allowed), '');
  assert.strictEqual(L.unsafeDraft('Visit https://evil.com/phish', allowed), '含外部链接');
  assert.strictEqual(L.unsafeDraft('Reference price is USD 9.99', allowed), '含疑似价格');
  assert.strictEqual(L.unsafeDraft('Call me at +86 13800138000', allowed), '含疑似联系电话');
  assert.strictEqual(L.unsafeDraft('You can reach Dave at +86 13868965673', { ...allowed, allowedPhones: ['+86 13868965673'] }), '');
  assert.strictEqual(L.unsafeDraft('Call +86 13900001111', { ...allowed, allowedPhones: ['+86 13868965673'] }), '含疑似联系电话');
  assert.strictEqual(L.unsafeDraft('HS code 83014000 for 500 pcs'), '');
  // 全目录/价目表文件拦截检测
  assert.strictEqual(L.isBlockedCatalogOrPriceFile('/tmp/FOEVE-Catalog-2026.pdf'), true);
  assert.strictEqual(L.isBlockedCatalogOrPriceFile('price_list.xlsx'), true);
  assert.strictEqual(L.isBlockedCatalogOrPriceFile('demo.pdf'), false);
  // 严禁机器人发送中文，语言不明或中文默认回英文
  assert.strictEqual(L.unsafeDraft('我们义乌店面的地址是 F2-13453'), '含中文字符，禁止自动回复发中文');
  assert.strictEqual(L.normalizeReplyLanguage('zh'), 'en');
  assert.strictEqual(L.normalizeReplyLanguage('zh-CN'), 'en');
  assert.strictEqual(L.normalizeReplyLanguage(''), 'en');
  assert.strictEqual(L.normalizeReplyLanguage('fr'), 'fr');
  assert.match(L.facebookInvitation('zh'), /^Feel free to follow our Facebook page/);
  // 安全兜底回复：绝不含中文/链接/价格，中文输入默认英文
  for (const lang of ['zh', 'zh-CN', '', 'en', 'fr', 'ar', 'es', 'pt', 'ru', 'sw']) {
    const fb = L.safeFallbackReply(lang);
    assert.ok(fb && !L.hasChinese(fb), '兜底回复不含中文：' + lang);
    assert.strictEqual(L.unsafeDraft(fb), '', '兜底回复必须通过 unsafeDraft：' + lang);
  }
  assert.strictEqual(L.detectFallbackLanguage('你好，发一下目录和价格', ''), 'en');
  assert.strictEqual(L.detectFallbackLanguage('Bonjour, je veux le catalogue', ''), 'fr');
  assert.strictEqual(L.detectFallbackLanguage('مرحبا، أريد كتالوج', ''), 'ar');
});

t('runtime 配置分离：config.json 不存明文 sessionCookie，且可合并读取 .runtime.json', () => {
  const os = require('os');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ar-rt-'));
  const cfgPath = path.join(tmpDir, 'config.json');
  const rt = require('./runtime');
  rt.saveSplitConfig(cfgPath, { enabled: true, sessionCookie: 'secret_sid_123', botUserId: 3, resumeAfterId: 99 });
  const rawCfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  assert.strictEqual(rawCfg.sessionCookie, '');
  assert.strictEqual(rawCfg.resumeAfterId, undefined);
  const merged = rt.loadMergedConfig(cfgPath);
  assert.strictEqual(merged.sessionCookie, 'secret_sid_123');
  assert.strictEqual(merged.botUserId, 3);
  assert.strictEqual(merged.resumeAfterId, 99);
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

t('12-25 审计修复：拦一次多问、拦已报数量仍反问、拦未谈运输先问货代、统一 200 pcs MOQ 与按日导出', () => {
  // 一次两问硬拦截
  assert.strictEqual(L.hasBlockedQuestion('Have you imported from China before? Do you have a shipping agent?', []), true);
  // 客户已报 10000 sets，禁止再问数量
  assert.strictEqual(L.hasBlockedQuestion('How many sets do you need?', [], { customerText: 'I need 10000 sets' }), true);
  assert.strictEqual(L.hasBlockedQuestion('How many sets do you need?', [], { quantityGiven: true }), true);
  assert.strictEqual(L.hasBlockedQuestion('Are you targeting premium or mass market?', [], { quantityGiven: true }), false);
  // 未聊到物流前禁止主动问货代/中国仓库；询价或聊到物流时放行清关能力/中国货代单问句
  assert.strictEqual(L.hasBlockedQuestion('Do you have a shipping agent in China?', [], { allowShippingQuestion: false }), true);
  assert.strictEqual(L.hasBlockedQuestion('Do you have customs clearance capability locally, or a shipping agent in China to receive the goods?', [], { allowShippingQuestion: true }), false);
  // MOQ 统一 200 pcs/model、不混款、交期 15-20 天；清零 5-carton / mixed / promo 旧口径残留
  assert(qualify.includes('200 pcs / model') && qualify.includes('不支持混款') && qualify.includes('15-20 天'));
  assert(!/5[\s-]?cartons?|5\s*箱|混批|支持混款拼单|promo/i.test(qualify));
  assert(!/5[\s-]?cartons?|5\s*箱|混批|支持混款拼单|promo/i.test(icebreakers));
  const sanitizedKb = C.sanitizeKnowledgeForBot('[目录](https://foeve.vip/catalog)\n硬规则：有现货的款式支持混款拼单；5箱广告解释型：5-carton promo style');
  assert(!/foeve\.vip\/catalog|5[\s-]?carton|5箱|promo|支持混款拼单/i.test(sanitizedKb));
  assert(sanitizedKb.includes('200 pcs/model') && sanitizedKb.includes('不支持混款'));
  // 按日审计导出接口存在
  const arStats = require('../src/autoReplyStats');
  assert.strictEqual(typeof arStats.dailyAudit, 'function');
  assert.strictEqual(typeof arStats.auditCsv, 'function');
  const csvRes = arStats.auditCsv('2099-01-01');
  assert.strictEqual(csvRes.date, '2099-01-01');
  assert(csvRes.csv.includes('message_text_original') && csvRes.csv.includes('sender_type') && csvRes.csv.includes('is_pinned'));
});

t('后端兜底与春节活动发送前均拦截置顶与同号关联置顶会话', () => {
  const { DatabaseSync } = require('node:sqlite');
  const { isPinnedChat } = require('../src/waCustomerBinding');
  const mem = new DatabaseSync(':memory:');
  mem.exec("CREATE TABLE wa_chats(id INTEGER PRIMARY KEY,account_id,jid,phone,customer_id,is_group DEFAULT 0,pinned_at,wa_pinned_at)");
  mem.prepare("INSERT INTO wa_chats VALUES(1,1,'8613800138000@s.whatsapp.net','8613800138000',NULL,0,'2026-12-26 10:00:00','')").run();
  mem.prepare("INSERT INTO wa_chats VALUES(2,1,'99999@lid','+86 138-0013-8000',NULL,0,'','')").run();
  mem.prepare("INSERT INTO wa_chats VALUES(3,1,'88888@lid','+86 13900139000',NULL,0,'','')").run();
  assert.strictEqual(isPinnedChat(mem, mem.prepare('SELECT * FROM wa_chats WHERE id=1').get()), true);
  assert.strictEqual(isPinnedChat(mem, mem.prepare('SELECT * FROM wa_chats WHERE id=2').get()), true);
  assert.strictEqual(isPinnedChat(mem, mem.prepare('SELECT * FROM wa_chats WHERE id=3').get()), false);
  mem.close();
  const waSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'wa.js'), 'utf8');
  const campSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'springFestivalCampaign.js'), 'utf8');
  assert(waSrc.includes('isPinnedChat(db, chat)'));
  assert(campSrc.includes('isPinnedChat(crm,chat)'));
  // 自动回复发送后默认进未读（含 echo 竞态兜底）
  assert(waSrc.includes('unread=MAX(COALESCE(unread,0), 1)'));
});

t('单会话机器人开关默认开启，关闭后同号关联拦截，且置顶/已绑定客户禁止开启', () => {
  const { DatabaseSync } = require('node:sqlite');
  const { isBotDisabled } = require('../src/waCustomerBinding');
  const mem = new DatabaseSync(':memory:');
  mem.exec("CREATE TABLE wa_chats(id INTEGER PRIMARY KEY,account_id,jid,phone,customer_id,is_group DEFAULT 0,pinned_at,wa_pinned_at,bot_enabled DEFAULT 1)");
  mem.prepare("INSERT INTO wa_chats VALUES(1,1,'8613800138000@s.whatsapp.net','8613800138000',NULL,0,'','',1)").run();
  mem.prepare("INSERT INTO wa_chats VALUES(2,1,'8613900139000@s.whatsapp.net','8613900139000',NULL,0,'','',0)").run();
  mem.prepare("INSERT INTO wa_chats VALUES(3,1,'77777@lid','+86 139-0013-9000',NULL,0,'','',1)").run();
  assert.strictEqual(isBotDisabled(mem, mem.prepare('SELECT * FROM wa_chats WHERE id=1').get()), false);
  assert.strictEqual(isBotDisabled(mem, mem.prepare('SELECT * FROM wa_chats WHERE id=2').get()), true);
  assert.strictEqual(isBotDisabled(mem, mem.prepare('SELECT * FROM wa_chats WHERE id=3').get()), true);
  mem.close();
  assert(routes.includes('/whatsapp/chat/:id/bot-toggle') && routes.includes('已置顶或已绑定客户的会话不允许开启机器人'));
  assert(waPage.includes('/bot-toggle') && waPage.includes('机器人：关（人工）'));
});

t('新询盘优先主推现货款式：上下文输出主推现货块且提示词写明优先推现货', () => {
  const { DatabaseSync } = require('node:sqlite');
  const ctxHelper = require('./context');
  const mem = new DatabaseSync(':memory:');
  mem.exec("CREATE TABLE product_categories(id INTEGER PRIMARY KEY, name TEXT); CREATE TABLE products(id INTEGER PRIMARY KEY, name TEXT, name_en TEXT, model TEXT, unit TEXT, price REAL, currency TEXT, material TEXT, finish TEXT, moq REAL, moq_unit TEXT, lead_time_days INTEGER, pcs_per_ctn INTEGER, stock REAL, ready_stock INTEGER DEFAULT 0, positioning TEXT, specs TEXT, description TEXT, notes TEXT, category_id INTEGER, status TEXT DEFAULT '在售', updated_at TEXT); CREATE TABLE knowledge_articles(id INTEGER PRIMARY KEY, title TEXT, category TEXT, tags TEXT, content TEXT, product_id INTEGER, updated_at TEXT);");
  mem.prepare("INSERT INTO products(id,name,name_en,model,pcs_per_ctn,stock,ready_stock,status,updated_at) VALUES(1,'黑执手锁','Black Door Lock','BK-101',20,500,1,'在售','2026-12-29')").run();
  const out = ctxHelper.formatBusinessContext(mem, 'hello door lock');
  assert(out.includes('【主推现货款式') && out.includes('BK-101') && out.includes('【现货·3天发货】'));
  assert(qualify.includes('新询盘优先主推现货'));
  mem.close();
});

t('修复2：文件问询转人工 + 春节口径种子 + TT1073D参数/无数据转人工 + hold承接语 + 报价触发', () => {
  // 1) SONCAP / Form M 文件问询强制转人工强提醒
  assert.strictEqual(L.isCustomsDocInquiry('Do you provide SONCAP / Form M documents for Nigeria?'), true);
  assert.strictEqual(L.isCustomsDocInquiry('Can you issue SASO / SABER certificate?'), true);
  assert.strictEqual(L.isCustomsDocInquiry('How much is 8545 lock body?'), false);
  const dDoc = L.decideQualification(
    { precision: 'unknown', purpose: 'other', confidence: 0.6, signals: {}, riskFlags: [] },
    null, cfg6, { customerBound: false, customerText: 'Do you provide SONCAP / Form M documents for Nigeria?', businessContext: '' }
  );
  assert.strictEqual(dDoc.action, 'hold');
  assert.strictEqual(dDoc.notify, true);
  assert.strictEqual(dDoc.holdKind, 'document');

  // 2) 春节 2027-01-15/02-25 与 TT1073D 幂等种子 & 检索命中
  const { DatabaseSync } = require('node:sqlite');
  const { applyBotDataSeeds } = require('../src/botDataSeeds');
  const mem = new DatabaseSync(':memory:');
  mem.exec(`
    CREATE TABLE users(id INTEGER PRIMARY KEY, role TEXT, active INTEGER);
    INSERT INTO users VALUES(1, 'admin', 1);
    CREATE TABLE product_categories(id INTEGER PRIMARY KEY, name TEXT, sort_order INTEGER DEFAULT 0);
    INSERT INTO product_categories VALUES(5, '智能锁', 5);
    CREATE TABLE products(id INTEGER PRIMARY KEY, name TEXT, name_en TEXT, model TEXT, unit TEXT, price REAL, currency TEXT, material TEXT, finish TEXT, color TEXT, moq REAL, moq_unit TEXT, lead_time_days INTEGER, pcs_per_ctn REAL, stock REAL, ready_stock INTEGER DEFAULT 0, positioning TEXT, specs TEXT, description TEXT, notes TEXT, image TEXT, hs_code TEXT, status TEXT, category_id INTEGER, created_at TEXT, updated_at TEXT);
    CREATE TABLE knowledge_articles(id INTEGER PRIMARY KEY, title TEXT, category TEXT, tags TEXT, content TEXT, product_id INTEGER, created_by INTEGER, created_at TEXT, updated_at TEXT);
  `);
  const s1 = applyBotDataSeeds(mem);
  assert.strictEqual(s1.springArticle, 'inserted');
  assert.strictEqual(s1.tt1073d, 'inserted');
  assert.strictEqual(s1.chatTechniques, 'inserted');
  const s2 = applyBotDataSeeds(mem);
  assert.strictEqual(s2.springArticle, 'unchanged');
  assert.strictEqual(s2.tt1073d, 'unchanged');
  assert.strictEqual(s2.chatTechniques, 'unchanged');

  const springCtx = C.formatBusinessContext(mem, 'If I order Jan 10, when will you ship?');
  assert(springCtx.includes('2027年1月15日') && springCtx.includes('2027年2月25日'));

  const ttCtx = C.formatBusinessContext(mem, 'Your smart lock TT1073D has fingerprint, right? Confirm.');
  assert(ttCtx.includes('TT1073D') && /无指纹|no\s+fingerprint/i.test(ttCtx));
  // TT1073D 已有核实参数 → 不触发无数据拦截，放行按真实参数答“键盘+刷卡、无指纹”
  assert.strictEqual(L.isUnverifiedFeatureInquiry('Your smart lock TT1073D has fingerprint, right? Confirm.', ttCtx), false);
  // 未知型号或无核实参数（如盐雾小时数/未知型号指纹/TT1073D WiFi）→ 强提醒转人工不猜
  assert.strictEqual(L.isUnverifiedFeatureInquiry('Does smart lock XYZ999 support fingerprint?', ttCtx), true);
  assert.strictEqual(L.isUnverifiedFeatureInquiry('Does TT1073D support WiFi?', ttCtx), true);
  assert.strictEqual(L.isUnverifiedFeatureInquiry('Gulf heat 45°C. Salt spray test hours?', springCtx), true);
  const dSpec = L.decideQualification(
    { precision: 'unknown', purpose: 'other', confidence: 0.5, signals: {}, riskFlags: [] },
    null, cfg6, { customerBound: false, customerText: 'Does smart lock XYZ999 support fingerprint?', businessContext: ttCtx }
  );
  assert.strictEqual(dSpec.action, 'hold');
  assert.strictEqual(dSpec.notify, true);
  assert.strictEqual(dSpec.holdKind, 'spec');
  // TT1073D 指纹误确认防呆检查
  assert.strictEqual(L.hasFalseFingerprintClaim('Your smart lock TT1073D has fingerprint, right?', 'Yes, TT1073D has fingerprint unlock.', ttCtx), true);
  assert.strictEqual(L.hasFalseFingerprintClaim('Your smart lock TT1073D has fingerprint, right?', 'TT1073D uses keypad and RFID card unlock only, with no fingerprint.', ttCtx), false);
  mem.close();

  // 3) hold 承接语：多语种、识别不了或中文默认英文、永不含中文、全通过 unsafeDraft
  for (const kind of ['default', 'document', 'spec', 'quote', 'sample']) {
    for (const lang of ['en', 'fr', 'ar', 'es', 'pt', 'ru', 'sw', 'zh', 'zh-CN', '', 'xx']) {
      const ack = L.holdAckReply(lang, kind);
      assert.ok(ack && !L.hasChinese(ack), `holdAckReply 不应含中文: ${kind}/${lang}`);
      assert.strictEqual(L.unsafeDraft(ack), '', `holdAckReply 必须通过 unsafeDraft: ${kind}/${lang}`);
    }
  }
  assert.strictEqual(L.holdAckReply('zh', 'default'), L.holdAckReply('en', 'default'));

  // 4) 场景 9：型号 + 数量齐 → 强制转人工报价强提醒（即使 AI 判 unknown）
  const d9 = L.decideQualification(
    { precision: 'unknown', purpose: 'quote', confidence: 0.65, signals: { purchaseIntent: 'clear', productSpecific: true, quantityGiven: true }, riskFlags: [] },
    null, cfg6, { customerBound: false, customerText: 'How much is 8545 lock body, 500 pcs?', businessContext: '' }
  );
  assert.strictEqual(d9.action, 'hold');
  assert.strictEqual(d9.notify, true);
  assert.strictEqual(d9.holdKind, 'quote');
});

t('进口经验+货代仓筛选首问 + 多语种/永不中文 + 降优先级/不重复追问/恢复正常优先级', () => {
  const EXACT_EN = 'Have you imported from China before? Which forwarder warehouse do you use?';
  assert.strictEqual(L.FORWARDER_FIRST_ASK_EN, EXACT_EN);

  // 1) 多语种首问与语言归一化：非中文外语发等义句，中文/空/不可识别默认精确英文原文，永不含中文
  for (const lang of ['en', 'fr', 'ar', 'es', 'pt', 'ru', 'sw', 'zh', 'zh-CN', 'unknown', 'und', 'other', '', 'xx']) {
    const q = L.forwarderFirstAsk(lang);
    assert.ok(q && !L.hasChinese(q), '首问绝不可含中文: ' + lang);
    assert.strictEqual(L.unsafeDraft(q), '', '首问必须通过 unsafeDraft: ' + lang);
    assert.strictEqual(L.isForwarderFirstAsk(q), true, '应识别为合法首问: ' + lang);
  }
  for (const fallbackLang of ['zh', 'zh-CN', 'chinese', 'unknown', 'und', 'other', '', 'xx']) {
    assert.strictEqual(L.normalizeReplyLanguage(fallbackLang), 'en', '不可识别/中文应归一 en: ' + fallbackLang);
    assert.strictEqual(L.forwarderFirstAsk(fallbackLang), EXACT_EN, '应回退精确英文原文: ' + fallbackLang);
  }
  assert.ok(/Avez-vous déjà importé de Chine/.test(L.forwarderFirstAsk('fr')));
  assert.ok(/الاستيراد من الصين/.test(L.forwarderFirstAsk('ar')));
  assert.ok(/¿Ha importado de China antes\?/.test(L.forwarderFirstAsk('es')));

  // 2) hasBlockedQuestion：仅在首次允许进口经验+货代仓两问，其余轮次严格 1 问号，且问过或低优先级后绝不重复追问
  assert.strictEqual(L.hasBlockedQuestion(EXACT_EN, [], { allowForwarderFirstAsk: true, allowShippingQuestion: false }), false);
  assert.strictEqual(L.hasBlockedQuestion('Happy to help. ' + EXACT_EN, [], { allowForwarderFirstAsk: true, allowShippingQuestion: false }), false);
  assert.strictEqual(L.hasBlockedQuestion('What locks do you need? What quantity do you want?', [], { allowForwarderFirstAsk: true }), true);
  assert.strictEqual(L.hasBlockedQuestion(EXACT_EN, [], { allowForwarderFirstAsk: false }), true);
  assert.strictEqual(L.hasBlockedQuestion('Which forwarder warehouse do you use?', [EXACT_EN], { allowForwarderFirstAsk: false }), true);
  assert.strictEqual(L.hasBlockedQuestion('Have you imported from China before?', [EXACT_EN], { allowForwarderFirstAsk: false }), true);
  assert.strictEqual(L.hasBlockedQuestion('Which forwarder warehouse do you use?', [], { forwarderLowPriority: true }), true);
  assert.strictEqual(L.hasBlockedQuestion('Are you focusing on high-end or fast-moving models?', [EXACT_EN], { allowForwarderFirstAsk: false }), false);

  // 3) 答不出/无货代仓 → 降优先级，不判 qualified，不触发强提醒转人工
  const dNone = L.decideQualification(
    {
      precision: 'high', purpose: 'catalog', confidence: 0.9, riskFlags: [],
      signals: { purchaseIntent: 'clear', productSpecific: true, quantityGiven: true, destinationGiven: true, forwarderWarehouse: 'none' },
    },
    { ask_rounds: 1, signals: JSON.stringify({ forwarderAsked: true }) },
    cfg6,
    { customerBound: false, customerText: 'No, I never imported from China and I have no forwarder warehouse.', forwarderAsked: true }
  );
  assert.strictEqual(dNone.priority, 'low');
  assert.strictEqual(dNone.forwarderWarehouse, 'none');
  assert.strictEqual(dNone.lowPriorityReason, 'no_forwarder_warehouse');
  assert.strictEqual(dNone.precision, 'unknown');
  assert.strictEqual(dNone.action, 'ask');
  assert.strictEqual(dNone.notify, undefined);

  // 4) 首问已发但客户回避未答 → 降优先级，不判 qualified，不强转人工
  const dEvaded = L.decideQualification(
    {
      precision: 'unknown', purpose: 'catalog', confidence: 0.5, riskFlags: [],
      signals: { purchaseIntent: 'possible', forwarderWarehouse: 'unknown' },
    },
    { ask_rounds: 1, signals: JSON.stringify({ forwarderAsked: true }) },
    cfg6,
    { customerBound: false, customerText: 'Just send me the catalog first please.', previousQuestions: [EXACT_EN], forwarderAsked: true }
  );
  assert.strictEqual(dEvaded.priority, 'low');
  assert.strictEqual(dEvaded.forwarderWarehouse, 'evaded');
  assert.strictEqual(dEvaded.lowPriorityReason, 'forwarder_warehouse_evaded');
  assert.strictEqual(dEvaded.notify, undefined);

  // 5) 后来补上货代仓 → 恢复正常优先级，可正常判定 qualified/继续筛选
  const dRecovered = L.decideQualification(
    {
      precision: 'high', purpose: 'stock', confidence: 0.9, riskFlags: [],
      signals: { purchaseIntent: 'clear', productSpecific: true, quantityGiven: true, destinationGiven: true, forwarderWarehouse: 'provided' },
    },
    { ask_rounds: 2, priority: 'low', signals: JSON.stringify({ forwarderAsked: true, forwarderWarehouse: 'none', priority: 'low', lowPriorityReason: 'no_forwarder_warehouse' }) },
    cfg6,
    { customerBound: false, customerText: 'Actually I have a shipping agent warehouse in Guangzhou now.', forwarderAsked: true }
  );
  assert.strictEqual(dRecovered.priority, 'normal');
  assert.strictEqual(dRecovered.forwarderWarehouse, 'provided');
  assert.strictEqual(dRecovered.lowPriorityReason, '');
  assert.strictEqual(dRecovered.precision, 'high');
  assert.strictEqual(dRecovered.status, 'qualified');

  // 6) ensureForwarderFirstAskReply 保留事实前缀并规范化英文首问
  assert.strictEqual(
    L.ensureForwarderFirstAskReply('Our MOQ is 200 pcs/model, no mixed models. What models do you want?', 'en'),
    'Our MOQ is 200 pcs/model, no mixed models. ' + EXACT_EN
  );
  assert.strictEqual(L.ensureForwarderFirstAskReply('您好请问您需要什么锁？', 'zh'), EXACT_EN);
  assert(qualify.includes(EXACT_EN));
  assert(worker.includes("priority TEXT DEFAULT 'normal'"));
});

t('修复3：零售小量/end_user 不触发 qualified_handoff，告知 MOQ 200 门槛并问批发/进口批量；批发>=200不退化', () => {
  // 1) 数量解析：件/套/门/复数锁/箱(20pcs/ctn)/整柜，绝不误把 8545 型号当数量，排除 20 pcs/ctn 装箱规格
  assert.strictEqual(L.extractOrderQuantityPcs('Hi, I need 14 sets of 8545 lever locks for my own house, send price list.'), 14);
  assert.strictEqual(L.extractOrderQuantityPcs('How much for 8545 lever locks?'), null);
  assert.strictEqual(L.extractOrderQuantityPcs('我想买14套门锁自己家用，发一下价目表'), 14);
  assert.strictEqual(L.extractOrderQuantityPcs('Can I start with 5 cartons mixed models?'), 100);
  assert.strictEqual(L.extractOrderQuantityPcs('We need 10 cartons of 8545 lock body'), 200);
  assert.strictEqual(L.extractOrderQuantityPcs('How much is 8545 lock body, 500 pcs?'), 500);
  assert.strictEqual(L.extractOrderQuantityPcs('8545 lock body, 1000 pcs, matte black'), 1000);
  assert.strictEqual(L.extractOrderQuantityPcs('Need hinges + 8545 bodies + cylinders matching for 200 doors, project in Amman.'), 200);
  assert.strictEqual(L.extractOrderQuantityPcs('Can you pack 20 pcs/ctn? We need 1,500 pcs.'), 1500);
  assert.strictEqual(L.extractOrderQuantityPcs('I need 14 door locks for my apartment'), 14);
  assert.strictEqual(L.extractOrderQuantityPcs('We want 1x20ft container of door locks'), 10000);
  assert.strictEqual(L.extractOrderQuantityPcs('How much is 8545 lock body?'), null);

  // 2) 终端自用识别：命中自用描述，不误伤面向家装市场的批发商
  assert.strictEqual(L.isEndUserText('I need 14 sets for my own house renovation'), true);
  assert.strictEqual(L.isEndUserText('Buying 10 sets for personal use'), true);
  assert.strictEqual(L.isEndUserText('14套自己家里装修用'), true);
  assert.strictEqual(L.isEndUserText('We wholesale home door locks for houses and apartments, 500 pcs'), false);

  // 3) isQuoteModelQtyReady：零售/低于MOQ200/end_user 一律返回 false；批发>=200 或明确批发商保持 true
  const retailVerdict = {
    precision: 'high', purpose: 'quote', confidence: 0.92, riskFlags: [],
    signals: { purchaseIntent: 'clear', productSpecific: true, quantityGiven: true, destinationGiven: true, buyerRole: 'end_user' },
  };
  assert.strictEqual(L.isQuoteModelQtyReady(retailVerdict, { customerText: 'I need 14 sets of 8545 lever locks for my own house, send price list' }), false);
  // 即使 AI 漏标 buyerRole=end_user（标为 unknown），仅凭 14 sets (<200) 也拦截
  assert.strictEqual(L.isQuoteModelQtyReady(
    { ...retailVerdict, signals: { ...retailVerdict.signals, buyerRole: 'unknown' } },
    { customerText: 'How much for 14 sets of 8545 lock?' }
  ), false);
  // 未报具体数量但明确 end_user 也拦截
  assert.strictEqual(L.isQuoteModelQtyReady(
    retailVerdict,
    { customerText: 'How much for 8545 lock for my own house?' }
  ), false);
  // 批发报价（具体型号 + 500 pcs）保持 true
  const wholesaleVerdict = {
    precision: 'unknown', purpose: 'quote', confidence: 0.7, riskFlags: [],
    signals: { purchaseIntent: 'clear', productSpecific: true, quantityGiven: true, buyerRole: 'unknown' },
  };
  assert.strictEqual(L.isQuoteModelQtyReady(wholesaleVerdict, { customerText: 'How much is 8545 lock body, 500 pcs?' }), true);
  assert.strictEqual(L.isQuoteModelQtyReady(
    { ...wholesaleVerdict, signals: { ...wholesaleVerdict.signals, buyerRole: 'importer_distributor' } },
    { customerText: 'Quote for 8545 lock body, 1000 pcs CIF Lagos' }
  ), true);

  // 4) decideQualification：零售 14 套无论 purpose=quote 还是 purpose=catalog，均不触发 qualified_handoff、不升 high
  for (const purpose of ['quote', 'catalog']) {
    const dRetail = L.decideQualification(
      { ...retailVerdict, purpose },
      null, cfg6,
      { customerBound: false, customerText: 'Hi, I need 14 sets of 8545 locks for my own house. Send price list.' }
    );
    assert.strictEqual(dRetail.action, 'ask', '零售14套应走ask筛选而非hold转人工: ' + purpose);
    assert.strictEqual(dRetail.status, 'pending');
    assert.strictEqual(dRetail.precision, 'unknown');
    assert.strictEqual(dRetail.priority, 'low');
    assert.strictEqual(dRetail.retailOrBelowMoq, true);
    assert.strictEqual(dRetail.orderQuantityPcs, 14);
    assert.strictEqual(dRetail.notify, undefined, '零售14套绝不可触发 qualified_handoff: ' + purpose);
  }

  // 5) 批发报价（具体型号 + 500 pcs）保持 hold + notify=true + holdKind='quote' 不退化
  const dWholesale = L.decideQualification(
    wholesaleVerdict,
    null, cfg6,
    { customerBound: false, customerText: 'How much is 8545 lock body, 500 pcs?' }
  );
  assert.strictEqual(dWholesale.action, 'hold');
  assert.strictEqual(dWholesale.notify, true);
  assert.strictEqual(dWholesale.holdKind, 'quote');
  assert.strictEqual(dWholesale.retailOrBelowMoq, false);

  // 6) 多轮恢复：首轮 14 套被降为低优先级后，第二轮客户改口批发 500 pcs 应立即恢复触发正式报价转人工
  const dUpgraded = L.decideQualification(
    { ...wholesaleVerdict, signals: { ...wholesaleVerdict.signals, buyerRole: 'importer_distributor' } },
    { ask_rounds: 1, priority: 'low', signals: JSON.stringify({ buyerRole: 'end_user', orderQuantityPcs: 14, retailOrBelowMoq: true }) },
    cfg6,
    { customerBound: false, customerText: 'Actually I am a wholesaler, quote 8545 lock body 500 pcs.' }
  );
  assert.strictEqual(dUpgraded.action, 'hold');
  assert.strictEqual(dUpgraded.notify, true);
  assert.strictEqual(dUpgraded.holdKind, 'quote');
  assert.strictEqual(dUpgraded.retailOrBelowMoq, false);

  // 7) 零售 MOQ 引导话术：7 语种 + 中文/未知回退英文，均无中文、通过 unsafeDraft 与 hasRetailMoqGuidance
  for (const lang of ['en', 'fr', 'ar', 'es', 'pt', 'ru', 'sw', 'zh', 'zh-CN', '', 'unknown']) {
    const r = L.retailMoqReply(lang);
    assert.ok(r && !L.hasChinese(r), 'retailMoqReply 不可含中文: ' + lang);
    assert.strictEqual(L.unsafeDraft(r), '', 'retailMoqReply 必须通过 unsafeDraft: ' + lang);
    assert.strictEqual(L.hasRetailMoqGuidance(r), true, 'retailMoqReply 必须满足 MOQ200+不混款+批发询问: ' + lang);
  }
  assert.strictEqual(L.retailMoqReply('zh'), L.RETAIL_MOQ_REPLY_EN);
  assert.strictEqual(L.hasRetailMoqGuidance('Our MOQ is 200 pcs/model (no mixed models). Are you buying for wholesale or import bulk orders?'), true);
  assert.strictEqual(L.hasRetailMoqGuidance('What models do you want?'), false);
});

t('2026-12-29 第1天对抗训练回归：阿语放假不误杀地址、春节hold必带1-15/2-25、定位不重问、葡语数量与零售二轮不死锁', () => {
  const { renderCompanyLocation, verifiedCompanyAddress } = require('../src/waCompanyLocation');
  const address = verifiedCompanyAddress('International Trade Mart, Yiwu, Zhejiang, China');
  // 1) 阿语“工厂在放假”不应触发未核实地址拦截；真正阿语假地址仍拦截
  const arHoliday = 'مصنعنا في إجازة عيد الربيع من 15 يناير إلى 25 فبراير.';
  assert.strictEqual(renderCompanyLocation(arHoliday, address, 'ar'), arHoliday);
  assert.strictEqual(renderCompanyLocation('مصنعنا في قوانغتشو', address, 'ar'), null);

  // 2) 春节问询识别与 7 语种春节硬口径（含 1-15 放假 / 2-25 开工，零中文，通过 unsafeDraft）
  assert.strictEqual(L.isSpringFestivalInquiry('我1月10号下600套8550锁体，春节前一定能出货吗？'), true);
  assert.strictEqual(L.isSpringFestivalInquiry('إذا أكدت الطلب يوم 12 يناير، هل تشحنون قبل العيد الصيني؟'), true);
  assert.strictEqual(L.isSpringFestivalInquiry('We plan to order in February after your holiday—when do you reopen?'), true);
  for (const lang of ['en', 'fr', 'ar', 'es', 'pt', 'ru', 'sw', 'zh', '']) {
    const notice = L.springFestivalNotice(lang);
    assert.ok(notice && !L.hasChinese(notice), 'springFestivalNotice 不可含中文: ' + lang);
    assert.strictEqual(L.hasSpringFestivalDates(notice), true, 'springFestivalNotice 必含 1-15 与 2-25: ' + lang);
    assert.strictEqual(L.unsafeDraft(notice), '', 'springFestivalNotice 必须通过 unsafeDraft: ' + lang);
    const ackWithCny = L.holdAckReply(lang, 'quote', { includeSpringFestival: true });
    assert.strictEqual(L.hasSpringFestivalDates(ackWithCny), true, 'holdAckReply(quote+CNY) 必带春节停工日期: ' + lang);
    assert.strictEqual(L.unsafeDraft(ackWithCny), '', 'holdAckReply(quote+CNY) 必须通过 unsafeDraft: ' + lang);
    const curated = L.holdAckReply(lang, 'curated_catalog');
    assert.ok(curated && !L.hasChinese(curated) && L.unsafeDraft(curated) === '', 'curated_catalog 承接语合法: ' + lang);
    const reiterate = L.retailMoqReiterateReply(lang);
    assert.ok(reiterate && !L.hasChinese(reiterate) && L.unsafeDraft(reiterate) === '' && /\b200\b/.test(reiterate), '零售二轮重申合法: ' + lang);
  }

  // 3) 葡语数量解析（400 peças）
  assert.strictEqual(L.extractOrderQuantityPcs('Quero cotação para 400 peças da TT1073D'), 400);

  // 4) 客户已明确大众高流通定位时，hasBlockedQuestion 禁止重复反问定位
  assert.strictEqual(L.hasBlockedQuestion('Vous visez plutôt un positionnement haut de gamme ou des modèles grand public ?', [], { positioningGiven: true }), true);
  assert.strictEqual(L.hasBlockedQuestion('What is the main issue with your current supplier?', [], { positioningGiven: true }), false);

  // 5) 无货代仓低优先级不触发 isQuoteModelQtyReady 强提醒
  const noFwVerdict = {
    precision: 'unknown', purpose: 'quote', confidence: 0.72, riskFlags: [],
    signals: { purchaseIntent: 'clear', productSpecific: true, quantityGiven: true, forwarderWarehouse: 'none' },
  };
  assert.strictEqual(L.isQuoteModelQtyReady(noFwVerdict, { customerText: 'No forwarder warehouse, 300 pcs in Feb' }), false);

  // 6) sanitizeKnowledgeForBot 净化“判定 high 后发完整目录”旧句
  const sanitized = C.sanitizeKnowledgeForBot('硬规则：未判 high 前不直接扔整本目录。判定 high 后发完整目录。');
  assert.ok(!sanitized.includes('判定 high 后发完整目录'));
  assert.ok(sanitized.includes('精选 3–5 款'));
});

if (!process.exitCode) console.log('\n全部 ' + pass + ' 项通过 ✓');

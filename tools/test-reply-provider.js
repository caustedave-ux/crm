'use strict';

const assert = require('node:assert/strict');
const { createProvider } = require('../auto-reply/replyProvider');
const cli = require('../src/codexAssistant');
const fixture = {
  language: 'en', purpose: 'quote', precision: 'unknown', confidence: 0.64,
  signals: {
    purchaseIntent: 'possible', productSpecific: true, quantityGiven: false, destinationGiven: false,
    tradeTerms: false, importExperience: 'unknown', forwarderWarehouse: 'unknown', buyerRole: 'unknown', existingCustomer: false,
    wantsSampleOrTour: false, consecutiveOffTopic: false,
  },
  riskFlags: [], evidence: '仅询问锁芯价格', reply: 'What size of cylinder do you need?',
};

(async () => {
  const { decideQualification } = require('../auto-reply/logic');
  const suspicious = { ...fixture, precision: 'high', confidence: 0.99, riskFlags: ['identity_risk'] };
  assert.equal(decideQualification(suspicious, null, {}).action, 'hold');
  const messages = [{ role: 'system', content: 'rules' }, { role: 'user', content: 'Lock cylinder price?' }];
  let time = 100, calls = 0, backups = 0, loggedIn = true;
  let ready = true;
  let result = JSON.stringify(fixture);
  const logs = [];
  const fake = {
    configStatus: () => ({ ready: ready && loggedIn, provider: 'CC Switch test', model: 'test' }),
    runCodex: async (prompt, opts) => {
      calls++;
      assert.ok(prompt.includes('Lock cylinder price?'));
      assert.equal(opts.schema.additionalProperties, false);
      assert.equal(opts.model, 'test');
      if (result instanceof Error) throw result;
      return result;
    },
  };
  const request = createProvider(fake, () => time);
  const config = {
    mode: 'auto', model: 'test', log: (...args) => logs.push(args),
    deepSeek: async () => {
      backups++;
      return { ok: true, text: JSON.stringify(fixture) };
    },
  };
  const judge = () => request(messages, { json: true }, config);
  assert.equal((await judge()).provider, 'codex');
  assert.equal(backups, 0);
  result = new Error('private customer data');
  assert.equal((await judge()).provider, 'deepseek');
  assert.equal((await judge()).provider, 'deepseek');
  assert.equal(calls, 2);
  assert.equal(backups, 2);
  assert.ok(!JSON.stringify(logs).includes('private'));
  time += 60000;
  result = JSON.stringify(fixture);
  assert.equal((await judge()).provider, 'codex');
  for (const invalid of ['{}', 'bad json', JSON.stringify({ ...fixture, precision: 'unsafe' }),
    JSON.stringify({ ...fixture, signals: { ...fixture.signals, existingCustomer: 'false' } })]) {
    result = invalid;
    assert.equal((await judge()).provider, 'deepseek');
    time += 60000;
  }
  loggedIn = false;
  assert.equal((await judge()).provider, 'deepseek');
  config.mode = 'codex';
  const count = backups;
  assert.equal((await judge()).ok, false);
  assert.equal(backups, count);
  loggedIn = true;
  result = JSON.stringify({reply: 'Any questions about the sizes?'});
  assert.equal((await request(messages, {}, config)).value.reply, 'Any questions about the sizes?');
  config.mode = 'deepseek';
  assert.equal((await judge()).provider, 'deepseek');
  config.mode = 'auto';
  config.deepSeek = async () => ({ ok: true, text: '{}' });
  assert.equal((await judge()).ok, false);
  config.mode = 'invalid';
  assert.equal((await judge()).ok, false);

  // 同一条消息由 worker 安排下一轮，不在 provider 里叠加重试或回传模型原文。
  config.mode = 'deepseek';
  const requests = [];
  let payload;
  config.deepSeek = async (input, options) => {
    requests.push({ system: input[0].content, options });
    assert.deepEqual(input[1], messages[1]);
    return { ok: true, text: payload };
  };
  const formatTest = async (output, expected) => {
    payload = typeof output === 'string' ? output : JSON.stringify(output);
    const countBefore = requests.length;
    const failed = await judge();
    assert.equal(requests.length, countBefore + 1);
    assert.deepEqual(failed, { ok: false, error: 'DeepSeek 输出格式无效（' + expected + '）' });
    return failed.error;
  };
  await formatTest('bad json private', 'JSON 解析失败');
  await formatTest({ ...fixture, purpose: 'catalog/quote/stock/other' }, 'purpose');
  await formatTest({ ...fixture, confidence: '0.95' }, 'confidence');
  await formatTest({ ...fixture, riskFlags: [' '] }, 'riskFlags');
  await formatTest({ ...fixture, reply: '  ' }, 'reply 为空');
  // 容错测试：DeepSeek 偶发在 reply 前多出一个 } 导致原始 JSON 语法异常，应自动修复并通过 Zod 校验
  payload = JSON.stringify(fixture).replace(',"reply":', '},"reply":');
  assert.equal((await judge()).value.reply, fixture.reply);
  await formatTest({ ...fixture, signals: { ...fixture.signals, existingCustomer: 'false' } }, 'signals.existingCustomer');
  const error = await formatTest({ ...fixture, signals: { ...fixture.signals, buyerRole: 'private' } }, 'signals.buyerRole');
  const schemaFrom = req => JSON.parse(req.system.split('\n').at(-1));
  const fields = schemaFrom(requests[0]);
  assert.equal(requests[0].options.json, true);
  assert.ok(fields.required.includes('signals'));
  assert.ok(fields.properties.signals.properties.buyerRole.enum.includes('unknown'));
  assert.equal(fields.properties.signals.properties.existingCustomer.type, 'boolean');
  payload = JSON.stringify({ ...fixture, language: 'ar', reply: 'أي منتج يهمك؟' });
  const corrected = await request(messages, { json: true, previousFailure: '资格判定失败：' + error }, config);
  assert.equal(corrected.value.language, 'ar');
  assert.match(requests.at(-1).system, /signals\.buyerRole 必须符合/);
  assert.equal(requests.at(-1).options.temperature, 0.1);
  payload = JSON.stringify({ ...suspicious, precision: 'unknown', reply: '' });
  const risk = await request(messages, { json: true, previousFailure: '输出格式无效（private）' }, config);
  assert.equal(decideQualification(risk.value, null, {}).action, 'hold');
  assert.ok(!requests.at(-1).system.includes('上次输出'));
  assert.ok(!JSON.stringify([requests, logs]).includes('private'));
  payload = JSON.stringify({ reply: 'What finish do you prefer?' });
  assert.equal((await request(messages, {}, config)).value.reply, 'What finish do you prefer?');
  assert.deepEqual(schemaFrom(requests.at(-1)).required, ['reply']);
  assert.equal(schemaFrom(requests.at(-1)).properties.reply.maxLength, 1000);
  assert.equal(messages[0].content, 'rules');

  // 贯穿实际判定与跟进入口，数据和两个模型均在本地模拟。
  const settings = { codex_model: 'test' };
  const crm = { prepare: () => ({ get: key => key in settings ? { value: settings[key] } : undefined }) };
  const Q = require('../auto-reply/qualify');
  Q.init({}, crm, () => {});
  assert.ok(!Q.SYSTEM_PROMPT.includes('catalog/quote/stock/other'));
  const ctx = { customerText: 'Lock cylinder price?', language: 'en' };
  Object.assign(cli, fake);
  result = JSON.stringify(fixture);
  const judged = await Q.judge(ctx);
  assert.equal(judged.provider, 'codex');
  assert.equal(judged.verdict.reply, fixture.reply);
  result = JSON.stringify({ reply: 'Which finish works best for you?' });
  assert.equal((await Q.generateFollowup(ctx)).text, 'Which finish works best for you?');
  const location = require('../src/waCompanyLocation');
  const shop = 'F2-13453, 6 street 2 floor, 25gate, Yiwu trading mart, Zhejiang, China';
  settings[location.SHOP_KEY] = shop;
  settings['company.address'] = 'Registered office, Yiwu, China';
  const visit = { ...ctx, customerText: 'Where is your Yiwu shop?', transcript: 'Lock cylinder price?' };
  result = JSON.stringify({ ...fixture, reply: 'Our Yiwu shop is at [[YIWU_SHOP_ADDRESS]].' });
  const message = (await Q.judge(visit)).verdict.reply;
  assert.equal(message, 'Our Yiwu shop is at ' + shop + '.');
  assert.equal(require('../auto-reply/logic').unsafeDraft(message), '');
  result = JSON.stringify({ reply: 'Notre boutique à Yiwu est ici : [[YIWU_SHOP_ADDRESS]]' });
  assert.equal((await Q.generateFollowup({ ...visit, language: 'fr' })).text, 'Notre boutique à Yiwu est ici : ' + shop);
  for (const wrong of ['Our factory is at [[YIWU_SHOP_ADDRESS]]', '仓库地址为[[YIWU_SHOP_ADDRESS]]',
      'Our store is at [[COMPANY_ADDRESS]]', 'Our shop is at 111 Fake Street, Yiwu.']) {
    assert.equal(location.renderCompanyLocation(wrong, settings['company.address'], 'en', shop), null);
  }
  assert.equal(location.renderCompanyLocation('[[YIWU_SHOP_ADDRESS]]', ''), null);
  assert.equal(location.renderCompanyLocation('[[COMPANY_ADDRESS]]', settings['company.address'], 'en', shop), settings['company.address']);
  console.log('店面地址原文、公司地址隔离和工厂仓库拦截通过');
  settings.wa_reply_provider = 'deepseek';
  assert.equal((await Q.judge(ctx)).ok, false); // 未设置真实密钥
  console.log('模型切换、冷却、输出校验、判定与跟进测试通过');
})().catch(err => { console.error(err); process.exitCode = 1; });

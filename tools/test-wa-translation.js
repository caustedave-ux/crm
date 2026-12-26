'use strict';
const assert = require('node:assert/strict');
const { createTranslator, closeWorker } = require('../src/waTranslation');

async function run() {
  const never = async () => { throw Error('unexpected translation request'); };
  const quantities = createTranslator(never, never);
  for (const [original, expected] of [
    ['10ctns', '10箱'], ['1 CTN', '1箱'], ['10CTNS?', '10箱?'], ['1,200pcs', '1,200件'],
    ['2ctn 60cm', '2箱 60厘米'], ['1.5mm', '1.5毫米'], ['5 Sets', '5套'],
    ['10ctns, 24pcs/ctn', '10箱, 每箱24件'], ['2PKT', '2包'], ['1pair', '1对'],
  ]) {
    assert.equal((await quantities(original)).text, expected);
  }
  const other = createTranslator(async () => 'normal translation');
  for (const text of ['AB-10CTNS', '10ctns-A', 'https://example.org/10ctns', '10ctns@example.org', '10pcsExtra']) {
    assert.equal((await other(text)).provider, 'google');
  }
  assert.equal((await other('10ctns', 'fr')).provider, 'google');
  const recentChatCorrections = createTranslator(never, async () => '通用翻译结果');
  for (const [source, expected] of [
    ['Bonjour ! Puis-je en savoir plus à ce sujet ?', '你好！可以介绍一下这个产品吗？'],
    ['مرحبا! هل يمكنني الحصول على مزيد من المعلومات حول هذا؟', '你好！可以介绍一下这个产品吗？'],
    ['Oui', '是的'], ['شحال تمن', '多少钱？'],
    ['What is your MOQ?', '你们的最小起订量是多少？'],
    ['What is your shipper address in China?', '您的货代在中国的地址是什么？'],
    ['To ensure my quote is accurate, can you tell me the address of your freight forwarder in China? If this is your first time importing, please also let me know.',
      '为了确保报价准确，您能告诉我您在中国的货代地址吗？如果您是第一次从中国进口，也请告诉我。'],
  ]) {
    const translated = await recentChatCorrections(source, 'zh-CN');
    assert.equal(translated.text, expected, '来信直接翻译校正：' + source);
    assert.equal(translated.provider, 'offline');
  }
  assert.equal((await recentChatCorrections('Can you tell me the address of your freight forwarder in China if the order is over 100 cartons?', 'zh-CN')).text,
    '通用翻译结果');
  console.log('包装数量、每箱件数、尺寸、型号与目标语言隔离通过');
  let clock = 0, attempts = 0, translated = 0;
  const service = createTranslator(async () => {
    if (++attempts === 1) throw Object.assign(new Error('limited'), { status: 429 });
    return '恢复';
  }, async () => { translated++; return '离线'; }, () => clock);
  const first = await Promise.all([service('test'), service('test')]);
  assert.equal(first[0].provider, 'offline');
  assert.deepEqual(first[0], first[1]);
  assert.equal(translated, 1);
  assert.equal((await service('test')).text, '离线');
  assert.equal(translated, 1);
  await service('test', 'fr');
  assert.equal(translated, 2);
  assert.equal(attempts, 1);
  clock += 300001;
  assert.equal((await service('new')).provider, 'google');
  assert.equal(attempts, 2);

  const unavailable = async () => { throw new Error('network'); };
  const retry = createTranslator(unavailable, async () => ++translated === 3 ? '' : '成功');
  assert.equal((await retry('retry')).ok, false);
  assert.equal((await retry('retry')).text, '成功');
  assert.equal((await retry('')).ok, false);
  console.log('限流、恢复、并发合并、分语言缓存与失败重试通过');
  const compose = require('../src/waCompose');
  const { tradePhrase } = require('../src/waTradePhrases');
  await compose.ready;
  for (const lang of Object.keys(compose.languages)) {
    const source = lang === 'en' ? 'zh' : 'en';
    const examples = [
      ['Yes', '是的'], ['No', '不是'], ['Good morning!', '早上好！'], ['I will check.', '我查一下'],
      ['Please confirm the quantity.', '请确认数量。'],
      ['We can ship today.', '我们今天可以发货。'], ['We will ship today.', '我们今天会发货。'],
      ['I can ship tomorrow.', '我可以明天发货。'], ['I will ship tomorrow.', '我明天会发货。'],
      ['MOQ: 100 pcs', '起订量是100件'], ['Unit price: 2.50 USD', '单价是2.50美元'],
      ['Shipping cost: $30', '运费：$30'], ['Quantity: 500', '数量500'],
    ];
    for (const [english, chinese] of examples) {
      const input = source === 'zh' ? chinese : english;
      const corrected = tradePhrase(input, lang);
      assert.ok(corrected && !/@|undefined/.test(corrected), lang + ' ' + input);
      assert.equal(tradePhrase(english, lang), tradePhrase(chinese, lang));
      const output = await compose.prepare(input, 'auto:' + lang, () => lang, never);
      assert.equal(output.text, corrected, lang + ' ' + input);
      assert.deepEqual(output.text.match(/\d+(?:\.\d+)?/g), input.match(/\d+(?:\.\d+)?/g));
      if (input.includes('$')) assert.ok(output.text.includes('$30'));
    }
    assert.notEqual(tradePhrase('We can ship today', lang), tradePhrase('We will ship today', lang));
    assert.notEqual(tradePhrase('We can ship today', lang), tradePhrase('We can ship tomorrow', lang));
  }
  assert.equal(tradePhrase('今天可以发货', 'en'), 'We can ship today.');
  assert.equal(tradePhrase('We can ship today', 'fr'), 'Nous pouvons expédier aujourd’hui.');
  assert.equal(tradePhrase('我们明天会发货', 'ar'), 'سنشحن البضاعة غدًا.');
  assert.equal(tradePhrase('We can ship tomorrow', 'es'), 'Podemos hacer el envío mañana.');
  for (const [source, expected] of [
    ['Hello! Can I get more info on this?', '你好！可以介绍一下这个产品吗？'],
    ['Bonjour ! Puis-je en savoir plus à ce sujet ?', '你好！可以介绍一下这个产品吗？'],
    ['مرحبا! هل يمكنني الحصول على مزيد من المعلومات حول هذا؟', '你好！可以介绍一下这个产品吗？'],
    ['Olá! Posso saber mais informações sobre isto?', '你好！可以介绍一下这个产品吗？'],
    ['Bonjour', '你好'], ['Prix', '价格'], ['Le prix', '价格'],
    ['شحال', '多少钱？'], ['شحال تمن', '多少钱？'], ['ثمن', '价格'], ['تمام', '好的'],
    ['What is your MOQ?', '你们的最小起订量是多少？'],
    ['How long is production?', '生产需要多长时间？'],
    ['Catalogue and prices?', '产品目录和价格？'],
    ['Please check', '请核实一下'], ['For resale', '用于转售'],
    ['Give me your last price', '请给我你能提供的最低价格。'],
    ['Hi, I’m Amina, the door hardware supplier/manufacturer from Yiwu, how can I help you?',
      '您好，我是amina，来自义乌的门用五金供应商/制造商。请问有什么可以帮您？'],
    ['To ensure my quote is accurate, can you tell me the address of your freight forwarder in China? If this is your first time importing, please also let me know.',
      '为了确保报价准确，您能告诉我您在中国的货代地址吗？如果您是第一次从中国进口，也请告诉我。'],
  ]) {
    assert.equal(tradePhrase(source, 'zh-CN'), expected, '近期聊天译文校正：' + source);
    assert.equal((await compose.prepare(source, 'zh', () => '', never)).text, expected);
  }
  assert.equal(tradePhrase('Can you tell me the address of your freight forwarder in China if the order is over 100 cartons?', 'zh'), '',
    '含额外条件的货代问题不套用固定译文');
  assert.equal(tradePhrase('I am very interested in your product and shipping terms.', 'zh'), '',
    '普通整句仍由翻译服务处理');
  for (const input of ['明天能发货吗？', '我们今天不能发货', '如果到账，今天可以发货', 'We can ship today?',
    'We cannot ship today', 'We can ship today if paid', 'Unit price: $2.50 for 20 pcs', 'MOQ: 10 cartons',
    '运费：$30\n不含税', '起订量是100件，另收运费', 'Shipping cost: $30 EUR']) {
    assert.equal(tradePhrase(input, 'fr'), '', input);
  }
  console.log(Object.keys(compose.languages).length + ' 种目标语言的中英文短句、发货语气、日期、报价字段和条件句边界通过');
  const paths = [];
  const sourceAware = createTranslator(async (text, target, source) => {
    paths.push([source, target].join('-'));
    return text;
  }, async (_text, target, source) => {
    paths.push([source, target].join('-'));
    return 'Bonjour';
  });
  assert.equal((await sourceAware('Hello', 'fr', 'en')).text, 'Bonjour');
  assert.deepEqual(paths, ['en-fr', 'en-fr']);
  if (!process.argv.includes('--offline')) return;
  const offline = createTranslator(unavailable);
  for (const [text, expected] of [
    ['سلام', /你好/], ['كم السعر؟', /价格/], ['What is your MOQ?', /起订量/],
    ['Bonjour, je voudrais 200 pièces.', /200\s*件/], ['We need 50 cartons.', /50\s*箱/],
    ['Please confirm 25 cartons.', /25\s*箱/],
    ['We need 10ctns', /10箱/], ['We need 10ctns, 24pcs/ctn', /10箱.*每箱24件/],
    ['Please quote 100pcs of AB-123', /100件.*AB-123/],
    ['Please quote 200 pcs of AB-123 at $2.50', /200.*AB-123.*\$2\.50/],
  ]) {
    const out = await offline(text);
    assert.equal(out.provider, 'offline');
    assert.match(out.text, expected);
  }
  for (const lang of ['en', 'fr', 'ar', 'es', 'ru']) {
    const out = await offline('你好，请确认数量。', lang);
    assert.equal(out.provider, 'offline');
    assert.doesNotMatch(out.text, /\p{Script=Han}/u);
  }
  for (const [input, lang, expected] of [
    ['Please confirm 20 cartons.', 'fr', /confirm.*20.*cartons/i],
    ['Hello', 'fr', /bonjour/i], ['No', 'fr', /^Non$/],
    ['We can ship today.', 'fr', /pouvons expédier aujourd/i],
    ['I will ship tomorrow.', 'fr', /expédierai demain/i],
    ['Please confirm your order.', 'ar', /\p{Script=Arabic}/u],
    ['Thank you!', 'es', /gracias/i], ['What is your MOQ?', 'zh', /起订量/],
  ]) {
    const result = await compose.prepare(input, 'auto:' + lang, () => lang, offline);
    assert.match(result.text || '', expected, input + ' ' + JSON.stringify(result));
    assert.ok(!result.original);
  }
  console.log('断网下英文转法语、阿语、西语和中文通过');
  for (const target of ['en', 'fr', 'ar', 'es', 'ru', 'sw', 'pt', 'ja', 'de', 'hi']) {
    const input = '您好，请问您需要多少个？';
    const prepared = await compose.prepare(input, 'auto:' + target, () => target, offline);
    assert.equal(prepared.original, input, target + ' ' + prepared.error);
    assert.ok(prepared.text && prepared.text !== input);
  }
  console.log('断网下阿语、英语、法语收件，金额、型号、五种语言草稿及十种目标语言的中文发送预处理通过');
}
run().catch(err => { console.error(err); process.exitCode = 1; }).finally(closeWorker);

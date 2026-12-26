'use strict';

// 只匹配整句。每组顺序依次为
// 简答（是、否、早安、我会核实、请确认数量）、时间、发货（我们可以、我可以、我们将、我将）、
// 报价字段（起订量、单价、运费、数量）。@ 由今天或明天替换，放在各语种自然的位置。
const phrases = {
  en: [
    ['Yes', 'No', 'Good morning', 'I will check.', 'Please confirm the quantity.'], ['today', 'tomorrow'],
    ['We can ship @.', 'I can ship @.', 'We will ship @.', 'I will ship @.'],
    ['Minimum order quantity', 'Unit price', 'Shipping cost', 'Quantity'],
  ],
  fr: [
    ['Oui', 'Non', 'Bonjour', 'Je vais vérifier.', 'Veuillez confirmer la quantité.'], ['aujourd’hui', 'demain'],
    ['Nous pouvons expédier @.', 'Je peux expédier @.', 'Nous expédierons @.', 'J’expédierai @.'],
    ['Quantité minimale de commande', 'Prix unitaire', 'Frais de port', 'Quantité'],
  ],
  ar: [
    ['نعم', 'لا', 'صباح الخير', 'سأتحقق من ذلك.', 'يرجى تأكيد الكمية.'], ['اليوم', 'غدًا'],
    ['يمكننا شحن البضاعة @.', 'يمكنني شحن البضاعة @.', 'سنشحن البضاعة @.', 'سأشحن البضاعة @.'],
    ['الحد الأدنى لكمية الطلب', 'سعر الوحدة', 'تكلفة الشحن', 'الكمية'],
  ],
  es: [
    ['Sí', 'No', 'Buenos días', 'Lo comprobaré.', 'Por favor, confirme la cantidad.'], ['hoy', 'mañana'],
    ['Podemos hacer el envío @.', 'Puedo hacer el envío @.', 'Haremos el envío @.', 'Haré el envío @.'],
    ['Cantidad mínima de pedido', 'Precio unitario', 'Coste de envío', 'Cantidad'],
  ],
  ru: [
    ['Да', 'Нет', 'Доброе утро', 'Я проверю.', 'Пожалуйста, подтвердите количество.'], ['сегодня', 'завтра'],
    ['Мы можем отправить товар @.', 'Я могу отправить товар @.', 'Мы отправим товар @.', 'Я отправлю товар @.'],
    ['Минимальный объём заказа', 'Цена за единицу', 'Стоимость доставки', 'Количество'],
  ],
  pt: [
    ['Sim', 'Não', 'Bom dia', 'Vou verificar.', 'Por favor, confirme a quantidade.'], ['hoje', 'amanhã'],
    ['Podemos enviar a mercadoria @.', 'Posso enviar a mercadoria @.', 'Enviaremos a mercadoria @.', 'Enviarei a mercadoria @.'],
    ['Quantidade mínima de pedido', 'Preço unitário', 'Custo de envio', 'Quantidade'],
  ],
  sw: [
    ['Ndiyo', 'Hapana', 'Habari za asubuhi', 'Nitaangalia.', 'Tafadhali thibitisha kiasi.'], ['leo', 'kesho'],
    ['Tunaweza kutuma bidhaa @.', 'Ninaweza kutuma bidhaa @.', 'Tutatuma bidhaa @.', 'Nitatuma bidhaa @.'],
    ['Kiasi cha chini cha agizo', 'Bei kwa kila bidhaa', 'Gharama ya usafirishaji', 'Kiasi'],
  ],
  de: [
    ['Ja', 'Nein', 'Guten Morgen', 'Ich werde das prüfen.', 'Bitte bestätigen Sie die Menge.'], ['heute', 'morgen'],
    ['Wir können die Ware @ versenden.', 'Ich kann die Ware @ versenden.', 'Wir werden die Ware @ versenden.', 'Ich werde die Ware @ versenden.'],
    ['Mindestbestellmenge', 'Stückpreis', 'Versandkosten', 'Menge'],
  ],
  it: [
    ['Sì', 'No', 'Buongiorno', 'Verificherò.', 'La prego di confermare la quantità.'], ['oggi', 'domani'],
    ['Possiamo spedire @.', 'Posso spedire @.', 'Spediremo @.', 'Spedirò @.'],
    ['Quantità minima ordinabile', 'Prezzo unitario', 'Spese di spedizione', 'Quantità'],
  ],
  tr: [
    ['Evet', 'Hayır', 'Günaydın', 'Kontrol edeceğim.', 'Lütfen miktarı onaylayın.'], ['bugün', 'yarın'],
    ['Ürünleri @ gönderebiliriz.', 'Ürünleri @ gönderebilirim.', 'Ürünleri @ göndereceğiz.', 'Ürünleri @ göndereceğim.'],
    ['Minimum sipariş miktarı', 'Birim fiyat', 'Kargo ücreti', 'Miktar'],
  ],
  nl: [
    ['Ja', 'Nee', 'Goedemorgen', 'Ik zal het controleren.', 'Bevestig alstublieft de hoeveelheid.'], ['vandaag', 'morgen'],
    ['We kunnen de goederen @ verzenden.', 'Ik kan de goederen @ verzenden.', 'We zullen de goederen @ verzenden.', 'Ik zal de goederen @ verzenden.'],
    ['Minimale bestelhoeveelheid', 'Prijs per stuk', 'Verzendkosten', 'Hoeveelheid'],
  ],
  id: [
    ['Ya', 'Tidak', 'Selamat pagi', 'Saya akan memeriksanya.', 'Mohon konfirmasi jumlahnya.'], ['hari ini', 'besok'],
    ['Kami bisa mengirim barang @.', 'Saya bisa mengirim barang @.', 'Kami akan mengirim barang @.', 'Saya akan mengirim barang @.'],
    ['Jumlah pesanan minimum', 'Harga satuan', 'Biaya pengiriman', 'Jumlah'],
  ],
  ms: [
    ['Ya', 'Tidak', 'Selamat pagi', 'Saya akan menyemaknya.', 'Sila sahkan kuantiti.'], ['hari ini', 'esok'],
    ['Kami boleh menghantar barang @.', 'Saya boleh menghantar barang @.', 'Kami akan menghantar barang @.', 'Saya akan menghantar barang @.'],
    ['Kuantiti pesanan minimum', 'Harga seunit', 'Kos penghantaran', 'Kuantiti'],
  ],
  vi: [
    ['Vâng', 'Không', 'Chào buổi sáng', 'Tôi sẽ kiểm tra.', 'Vui lòng xác nhận số lượng.'], ['hôm nay', 'ngày mai'],
    ['Chúng tôi có thể gửi hàng @.', 'Tôi có thể gửi hàng @.', 'Chúng tôi sẽ gửi hàng @.', 'Tôi sẽ gửi hàng @.'],
    ['Số lượng đặt hàng tối thiểu', 'Đơn giá', 'Phí vận chuyển', 'Số lượng'],
  ],
  th: [
    ['ใช่', 'ไม่', 'สวัสดีตอนเช้า', 'จะตรวจสอบให้', 'กรุณายืนยันจำนวน'], ['วันนี้', 'พรุ่งนี้'],
    ['เราสามารถจัดส่งสินค้าได้@', 'ฉันสามารถจัดส่งสินค้าได้@', 'เราจะจัดส่งสินค้า@', 'ฉันจะจัดส่งสินค้า@'],
    ['จำนวนสั่งซื้อขั้นต่ำ', 'ราคาต่อหน่วย', 'ค่าจัดส่ง', 'จำนวน'],
  ],
  tl: [
    ['Oo', 'Hindi', 'Magandang umaga', 'Susuriin ko.', 'Pakikumpirma ang dami.'], ['ngayon', 'bukas'],
    ['Maaari naming ipadala ang mga produkto @.', 'Maaari kong ipadala ang mga produkto @.', 'Ipapadala namin ang mga produkto @.', 'Ipapadala ko ang mga produkto @.'],
    ['Pinakamababang dami ng order', 'Presyo bawat yunit', 'Gastos sa pagpapadala', 'Dami'],
  ],
  hi: [
    ['हाँ', 'नहीं', 'सुप्रभात', 'मैं जाँच करूँगा।', 'कृपया मात्रा की पुष्टि करें।'], ['आज', 'कल'],
    ['हम @ माल भेज सकते हैं।', 'मैं @ माल भेज सकता हूँ।', 'हम @ माल भेजेंगे।', 'मैं @ माल भेजूँगा।'],
    ['न्यूनतम ऑर्डर मात्रा', 'प्रति इकाई मूल्य', 'शिपिंग शुल्क', 'मात्रा'],
  ],
  bn: [
    ['হ্যাঁ', 'না', 'সুপ্রভাত', 'আমি যাচাই করব।', 'অনুগ্রহ করে পরিমাণ নিশ্চিত করুন।'], ['আজ', 'আগামীকাল'],
    ['আমরা @ পণ্য পাঠাতে পারি।', 'আমি @ পণ্য পাঠাতে পারি।', 'আমরা @ পণ্য পাঠাব।', 'আমি @ পণ্য পাঠাব।'],
    ['অর্ডারের সর্বনিম্ন পরিমাণ', 'একক মূল্য', 'পরিবহন খরচ', 'পরিমাণ'],
  ],
  ur: [
    ['جی ہاں', 'نہیں', 'صبح بخیر', 'میں تصدیق کروں گا۔', 'براہ کرم مقدار کی تصدیق کریں۔'], ['آج', 'کل'],
    ['ہم @ سامان بھیج سکتے ہیں۔', 'میں @ سامان بھیج سکتا ہوں۔', 'ہم @ سامان بھیجیں گے۔', 'میں @ سامان بھیجوں گا۔'],
    ['آرڈر کی کم از کم مقدار', 'فی یونٹ قیمت', 'ترسیل کی لاگت', 'مقدار'],
  ],
  fa: [
    ['بله', 'خیر', 'صبح بخیر', 'بررسی خواهم کرد.', 'لطفاً تعداد را تأیید کنید.'], ['امروز', 'فردا'],
    ['می‌توانیم کالا را @ ارسال کنیم.', 'می‌توانم کالا را @ ارسال کنم.', 'کالا را @ ارسال خواهیم کرد.', 'کالا را @ ارسال خواهم کرد.'],
    ['حداقل مقدار سفارش', 'قیمت واحد', 'هزینه ارسال', 'تعداد'],
  ],
  he: [
    ['כן', 'לא', 'בוקר טוב', 'אבדוק זאת.', 'נא לאשר את הכמות.'], ['היום', 'מחר'],
    ['נוכל לשלוח את הסחורה @.', 'אוכל לשלוח את הסחורה @.', 'נשלח את הסחורה @.', 'אשלח את הסחורה @.'],
    ['כמות הזמנה מינימלית', 'מחיר ליחידה', 'עלות משלוח', 'כמות'],
  ],
  pl: [
    ['Tak', 'Nie', 'Dzień dobry', 'Sprawdzę to.', 'Proszę potwierdzić ilość.'], ['dzisiaj', 'jutro'],
    ['Możemy wysłać towar @.', 'Mogę wysłać towar @.', 'Wyślemy towar @.', 'Wyślę towar @.'],
    ['Minimalna wielkość zamówienia', 'Cena jednostkowa', 'Koszt wysyłki', 'Ilość'],
  ],
  ro: [
    ['Da', 'Nu', 'Bună dimineața', 'Voi verifica.', 'Vă rugăm să confirmați cantitatea.'], ['astăzi', 'mâine'],
    ['Putem expedia marfa @.', 'Pot expedia marfa @.', 'Vom expedia marfa @.', 'Voi expedia marfa @.'],
    ['Cantitate minimă de comandă', 'Preț unitar', 'Cost de transport', 'Cantitate'],
  ],
  uk: [
    ['Так', 'Ні', 'Доброго ранку', 'Я перевірю.', 'Будь ласка, підтвердьте кількість.'], ['сьогодні', 'завтра'],
    ['Ми можемо відправити товар @.', 'Я можу відправити товар @.', 'Ми відправимо товар @.', 'Я відправлю товар @.'],
    ['Мінімальний обсяг замовлення', 'Ціна за одиницю', 'Вартість доставки', 'Кількість'],
  ],
  ja: [
    ['はい', 'いいえ', 'おはようございます', '確認いたします。', '数量をご確認ください。'], ['本日', '明日'],
    ['弊社は@発送できます。', '私は@発送できます。', '弊社は@発送いたします。', '私が@発送いたします。'],
    ['最小注文数量', '単価', '送料', '数量'],
  ],
  ko: [
    ['네', '아니요', '좋은 아침입니다', '확인하겠습니다.', '수량을 확인해 주세요.'], ['오늘', '내일'],
    ['저희는 @ 발송할 수 있습니다.', '저는 @ 발송할 수 있습니다.', '저희는 @ 발송하겠습니다.', '제가 @ 발송하겠습니다.'],
    ['최소 주문 수량', '단가', '배송비', '수량'],
  ],
  zh: [
    ['是的', '不', '早上好', '我会核实。', '请确认数量。'], ['今天', '明天'],
    ['我们@可以发货。', '我@可以发货。', '我们@会发货。', '我@会发货。'],
    ['起订量', '单价', '运费', '数量'],
  ],
};

const shortReplies = [
  /^(?:yes|是的|是)$/, /^(?:no|不|不是)$/, /^(?:good morning|早上好|早安)$/,
  /^(?:i will check|i'll check|我会核实|我会确认一下|我查一下|我核实一下|我会检查)$/,
  /^(?:please confirm (?:the )?quantity|请确认(?:一下)?数量)$/,
];
const fieldNames = {
  'minimum order quantity': 0, moq: 0, 起订量: 0, 最小起订量: 0, 最低起订量: 0,
  'unit price': 1, 单价: 1, 'shipping cost': 2, 'shipping fee': 2, freight: 2, 运费: 2,
  quantity: 3, qty: 3, 数量: 3,
};

// 只接受已知字段 + 数值 + 明确的币种或件数单位。不能丢弃额外条件，也不从 $ 推断美元。
const fieldPattern = /^(?:the )?([a-z ]+?|[\u4e00-\u9fff]+?)(?:\s*(?:is |为|是|:|：)?\s*([$€£¥])?(\d+(?:[.,]\d+)*)\s*(usd|eur|cny|gbp|美元|欧元|人民币|英镑|件|个|pcs?|pieces?)?)?$/i;
const units = { 美元: 'USD', 欧元: 'EUR', 人民币: 'CNY', 英镑: 'GBP' };

function tradePhrase(input, target) {
  const lang = target === 'zh-CN' ? 'zh' : target;
  if (!Object.hasOwn(phrases, lang)) return '';
  const [replies, days, shipping, labels] = phrases[lang];
  const key = input.normalize('NFKC').trim().replace(/[.。!！]+$/, '')
    .replace(/[ \t\u00a0]+/g, ' ').replace(/\s*,\s*/g, ', ')
    .replace(/\s+([!?؟])/gu, '$1').trim().toLowerCase();
  const lookupKey = key.replace(/[?？؟]+$/, '').trim();
  if (!key || key.length > 400 || /[\r\n]/.test(key)) return '';
  if (lang === 'zh') {
    const common = new Map([
      ['hello! can i get more info on this', '你好！可以介绍一下这个产品吗？'],
      ['hello can i get more info on this', '你好！可以介绍一下这个产品吗？'],
      ['bonjour! puis-je en savoir plus à ce sujet', '你好！可以介绍一下这个产品吗？'],
      ['olá! posso saber mais informações sobre isto', '你好！可以介绍一下这个产品吗？'],
      ['مرحبا! هل يمكنني الحصول على مزيد من المعلومات حول هذا', '你好！可以介绍一下这个产品吗？'],
      ['مرحبًا! هل يمكنني الحصول على مزيد من المعلومات حول هذا', '你好！可以介绍一下这个产品吗？'],
      ['مرحبًا! هل يمكنني الحصول على مزيد من المعلومات حول هذا؟', '你好！可以介绍一下这个产品吗？'],
      ['bonjour', '你好'], ['bonjour!', '你好'], ['bonjour !', '你好'], ['prix', '价格'], ['le prix', '价格'],
      ['what is your moq', '你们的最小起订量是多少？'], ['what is the minimum order', '最小起订量是多少？'],
      ['how much', '多少钱？'], ['catalogue and prices', '产品目录和价格？'],
      ['how long is production', '生产需要多长时间？'], ['please check', '请核实一下'],
      ['for resale', '用于转售'], ['give me your last price', '请给我你能提供的最低价格。'],
      ['this one', '这个'], ['both', '两个都要'], ['hello friend', '你好，朋友'],
      ['مرحبا', '你好'], ['مرحبًا', '你好'], ['سلام', '你好'], ['سلام عليكم', '你好'],
      ['السلام عليكم', '你好'], ['السعر', '价格'], ['ثمن', '价格'], ['تمن', '价格'],
      ['سعر', '价格'], ['شحال', '多少钱？'], ['شحال تمن', '多少钱？'], ['كم السعر', '多少钱？'],
      ['كم سعره', '多少钱？'], ['نعم', '是的'], ['لا', '不'], ['تمام', '好的'],
      ['oui', '是的'], ['non', '不是'], ['merci', '谢谢'], ['hola', '你好'], ['olá', '你好'],
      ['obrigado', '谢谢'], ['obrigada', '谢谢'],
    ]);
    if (common.has(lookupKey)) return common.get(lookupKey);
    const freightFrench = /^(?:pour s'assurer|pour garantir) que (?:mon|notre) (?:devis|offre|prix) est précis,? pouvez-vous me (?:dire|donner) l'adresse de votre (?:transitaire|agent de fret) en chine\?? ?si c'est votre première (?:importation|fois que vous importez)(?: de chine)?,? (?:veuillez|merci de) (?:aussi )?(?:me le|me) (?:faire savoir|dire|confirmer)$/u;
    if (freightFrench.test(key)) return '为了确保报价准确，您能告诉我您在中国的货代地址吗？如果您是第一次从中国进口，也请告诉我。';
    const freightFrenchWrongAgent = /^pour s'assurer que ma note est précise, pouvez-vous me dire l'adresse de votre fournisseur de marchandises en chine\?? ?si c'est votre première importation, veuillez aussi me faire savoir$/u;
    if (freightFrenchWrongAgent.test(key)) return '为了确保报价准确，您能告诉我您在中国的货代地址吗？如果您是第一次从中国进口，也请告诉我。';
    const intro = /^(?:hi[,! ]*)?i(?:'|’)m ([\p{L}][\p{L}'’-]{0,30}), (?:the )?door hardware (?:supplier|manufacturer)(?:\s*\/\s*(?:supplier|manufacturer)| and (?:supplier|manufacturer))? from yiwu, how can i help you\??$/u.exec(key);
    if (intro) return '您好，我是' + intro[1] + '，来自义乌的门用五金供应商/制造商。请问有什么可以帮您？';
    const forwarder = /to ensure (?:my )?quote is accurate,? can you tell me the address of your freight forwarder in china\?? ?if this is your first time importing,? please also let me know$/u;
    if (forwarder.test(key)) return '为了确保报价准确，您能告诉我您在中国的货代地址吗？如果您是第一次从中国进口，也请告诉我。';
    const address = /^(?:what is|what's) your shipper address in china$/u;
    if (address.test(lookupKey)) return '您的货代在中国的地址是什么？';
  }
  if (key.length > 120) return '';
  const reply = shortReplies.findIndex(pattern => pattern.test(key));
  if (reply >= 0) return replies[reply];

  const en = /^(we|i) (can|will) (?:ship|dispatch)(?: it| the goods| the order)? (today|tomorrow)$/.exec(key);
  const zh = /^(我们|我)?(?:(今天|明天)(可以|能|会|将)|(可以|能|会|将)(今天|明天))发货$/.exec(key);
  if (en || zh) {
    const singular = en ? en[1] === 'i' : zh[1] === '我';
    const will = en ? en[2] === 'will' : ['将', '会'].includes(zh[3] || zh[4]);
    const tomorrow = en ? en[3] === 'tomorrow' : (zh[2] || zh[5]) === '明天';
    return shipping[(will ? 2 : 0) + Number(singular)].replace('@', days[Number(tomorrow)]);
  }

  const parts = fieldPattern.exec(key);
  if (!parts || !Object.hasOwn(fieldNames, parts[1])) return '';
  const index = fieldNames[parts[1]];
  if (!parts[3]) return labels[index];
  const [, , symbol = '', amount, unit = ''] = parts;
  const money = index === 1 || index === 2;
  const pieces = /^(?:pcs?|pieces?|件|个)$/.test(unit);
  if ((symbol && unit) || (money ? pieces : symbol || (unit && !pieces))) return '';
  const suffix = pieces ? (lang === 'zh' ? '件' : 'pcs') : units[unit] || unit.toUpperCase();
  return labels[index] + (lang === 'zh' ? '：' : ': ') + symbol + amount + (suffix ? ' ' + suffix : '');
}

module.exports = { tradePhrase };

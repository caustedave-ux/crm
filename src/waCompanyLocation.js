'use strict';

const SHOP_TOKEN = '[[YIWU_SHOP_ADDRESS]]';
const SHOP_KEY = 'bot.yiwu_shop_address';
const CITY_TOKEN = '[[COMPANY_CITY]]';
const ADDRESS_TOKEN = '[[COMPANY_ADDRESS]]';
const FACTORY_TOKEN = '[[FACTORY_CITY]]';
const LOCATION_ERROR = '我方地址未经核实，需人工确认';
const YIWU = /义乌|\bYiwu\b/i;

// Check first-party claims without treating the customer's warehouse or delivery city as our own.
const OWN_LOCATION = [
  /(?:our|notre|nossa|nuestra)\s+(?:yiwu\s+)?(?:shop|store|showroom|booth|stall|boutique|magasin|loja|tienda)\s*(?:[:：]|address|is (?:in|at|located)|est (?:à|situ)|fica|está)|我们(?:的)?(?:义乌)?(?:展厅|店面|店铺|门店|商铺|摊位)(?:地址|位于|在)/iu,
  /\bwe(?: are|['’]re)\s+(?:based|located)\b/iu,
  /\b[Ww]e(?: are|['’]re)\s+in\s+(?=[A-Z])/u,
  /(?:^\s*|\bour\s+)(?:office|factory|showroom|warehouse|address)\s*[:：]/iu,
  /\bour\s+(?:company|office|factory|showroom|warehouse)(?:\s+and\s+(?:office|factory|showroom|warehouse))?\s+(?:is|are)\s+(?:in|at|near|based|located)\b|\bour\s+address\s+is\b/iu,
  /\bnous sommes\s+(?:basés?|situés?)\b|\bnotre\s+(?:adresse|usine|showroom|entrepôt)\s+(?:est|se trouve)\b/iu,
  /\b(?:nuestra|nossa)\s+(?:dirección|endereço|fábrica|empresa)\s+(?:es|é|está|fica)\b|\bestamos\s+(?:ubicados|localizados|situados)\b/iu,
  /(?:我们的?|我方的?|我司的?|本公司)(?:公司|工厂|展厅|仓库)?(?:和(?:工厂|展厅|仓库))?(?:的?(?:联系地址|地址|所在地)\s*(?:是|为|[：:])|\s*(?:位于|坐落|设在|在)(?!售|生产|准备|处理|安排|核算|确认))/u,
  /^\s*(?:公司|工厂|展厅|仓库)(?:和(?:工厂|展厅|仓库))?\s*(?:位于|坐落|设在|在)(?!售|生产|准备|处理|安排|核算|确认)/u,
  /(?:شركتنا|مصنعنا|معرضنا|مستودعنا|عنواننا)\s*(?:(?:يقع|تقع|هو|[:：])|في(?!\s*(?:إجازة|اجازة|عطلة|فترة|موسم|شهر|يناير|فبراير|مارس|أبريل|ابريل|مايو|يونيو|يوليو|أغسطس|اغسطس|سبتمبر|أكتوبر|اكتوبر|نوفمبر|ديسمبر|العيد|الإنتاج|الانتاج|حالة|انتظار|الوقت)))/u,
];
const OTHER_CITY = /中山|佛山|广东|广州|深圳|宁波|杭州|上海|永康|\b(?:Zhongshan|Foshan|Guangdong|Guangzhou|Shenzhen|Ningbo|Hangzhou|Shanghai|Yongkang)\b/iu;
const FACTORY_RE = /工厂|\b(?:factory|usine|fábrica)\b|مصنع/iu;
const WAREHOUSE_RE = /仓库|发货地|\b(?:warehouse|entrepôt|almacén|ship(?:ping)? from)\b|مستودع/iu;

function verifiedCompanyAddress(value) {
  const address = String(value || '').trim();
  return YIWU.test(address) && !OTHER_CITY.test(address) ? address : '';
}

// Keep the shop separate from the legal contact address used on documents.
function shopAddress(getSetting) {
  return verifiedCompanyAddress(getSetting(SHOP_KEY, ''));
}

function companyLocationPrompt(address, shop = '') {
  return [
    '【我方已核实地址】',
    '- 工厂所在地：中国浙江省温州市（Wenzhou, Zhejiang, China）。客户问工厂在哪时，用客户语言回答并原样输出占位符 ' + FACTORY_TOKEN + '，系统会自动填入温州市。',
    '- 义乌展厅/公司所在地：中国浙江省义乌市（Yiwu, Zhejiang, China）。客户问我方在哪时，地名原样输出占位符 ' + CITY_TOKEN + '。' +
      (address ? '客户明确索要公司登记地址时，用 ' + ADDRESS_TOKEN + ' 代替整段地址。' : ''),
    shop ? '- 义乌展厅（13453）：客户询问义乌展厅、店面、摊位、门牌或来访地址时，用客户语言说明这是义乌展厅，整段地址只写 ' + SHOP_TOKEN + '，程序会原样填入（13453 展厅地址）。不要自行翻译、拼写或编造导航信息。' : '义乌展厅详细地址需业务员确认。',
    '严禁混淆工厂与展厅（工厂在温州用 ' + FACTORY_TOKEN + '，13453 是义乌展厅用 ' + SHOP_TOKEN + '）。仓库或发货地位置需由业务员确认。客户自己的收货城市或货代地址可按对话事实原样复述，与我方地址分句。',
  ].join('\n');
}

function renderCompanyLocation(text, address, language, shop = '') {
  const source = String(text || '');
  const clauses = source.split(/[。！？!?\n]+|\.\s+/u);
  for (const clause of clauses) {
    const usesCity = clause.includes(CITY_TOKEN);
    const usesAddress = clause.includes(ADDRESS_TOKEN);
    const usesShop = clause.includes(SHOP_TOKEN);
    const usesFactory = clause.includes(FACTORY_TOKEN);
    const hasToken = usesCity || usesAddress || usesShop || usesFactory;
    const namesShop = /展厅|店面|门店|店铺|商铺|摊位|商位|店址|\b(?:showroom|shop|store|booth|stall|boutique|magasin|loja|tienda)\b|متجرنا|محلنا|معرضنا/iu.test(clause);
    if (usesShop && (!verifiedCompanyAddress(shop) || usesAddress || usesFactory || FACTORY_RE.test(clause) || WAREHOUSE_RE.test(clause) ||
        /办公室|办公地址|注册地址|\b(?:office|registered address|bureau|escritório|oficina)\b|مكتبنا/iu.test(clause))) return null;
    if (usesFactory && (WAREHOUSE_RE.test(clause) || OTHER_CITY.test(clause) || (namesShop && !usesShop))) return null;
    if (namesShop && usesAddress && !usesShop) return null;
    if ((usesCity || usesAddress) && (FACTORY_RE.test(clause) || WAREHOUSE_RE.test(clause))) return null;
    const ownLocation = OWN_LOCATION.some(pattern => pattern.test(clause)) ||
      (OTHER_CITY.test(clause) && /\b(?:we are|we['’]re|nous sommes|estamos)\s+(?:in|à|en|em)\s+/iu.test(clause));
    if ((usesAddress && !address) || (hasToken && (WAREHOUSE_RE.test(clause) || OTHER_CITY.test(clause))) ||
      (ownLocation && !hasToken)) return null;
  }
  const isZh = /^zh\b/i.test(String(language || '')) || /[\u3400-\u9fff]/u.test(source);
  const city = isZh ? '中国浙江省义乌市' : 'Yiwu, Zhejiang, China';
  const factoryCity = isZh ? '中国浙江省温州市' : 'Wenzhou, Zhejiang, China';
  const rendered = source
    .replaceAll(CITY_TOKEN, city)
    .replaceAll(FACTORY_TOKEN, factoryCity)
    .replaceAll(ADDRESS_TOKEN, () => address)
    .replaceAll(SHOP_TOKEN, () => shop);
  return /\[\[[A-Z_]*(?:ADDRESS|CITY)\]\]/i.test(rendered) ? null : rendered;
}

module.exports = { SHOP_KEY, SHOP_TOKEN, FACTORY_TOKEN, shopAddress, LOCATION_ERROR, verifiedCompanyAddress, companyLocationPrompt, renderCompanyLocation };

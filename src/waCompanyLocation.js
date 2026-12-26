'use strict';

const SHOP_TOKEN = '[[YIWU_SHOP_ADDRESS]]';
const SHOP_KEY = 'bot.yiwu_shop_address';
const CITY_TOKEN = '[[COMPANY_CITY]]';
const ADDRESS_TOKEN = '[[COMPANY_ADDRESS]]';
const LOCATION_ERROR = '我方地址未经核实，需人工确认';
const YIWU = /义乌|\bYiwu\b/i;

// Check first-party claims without treating the customer's warehouse or delivery city as our own.
const OWN_LOCATION = [
  /(?:our|notre|nossa|nuestra)\s+(?:yiwu\s+)?(?:shop|store|booth|stall|boutique|magasin|loja|tienda)\s*(?:[:：]|address|is (?:in|at|located)|est (?:à|situ)|fica|está)|我们(?:的)?(?:义乌)?(?:店面|店铺|门店|商铺|摊位)(?:地址|位于|在)/iu,
  /\bwe(?: are|['’]re)\s+(?:based|located)\b/iu,
  /\b[Ww]e(?: are|['’]re)\s+in\s+(?=[A-Z])/u,
  /(?:^\s*|\bour\s+)(?:office|factory|showroom|warehouse|address)\s*[:：]/iu,
  /\bour\s+(?:company|office|factory|showroom|warehouse)(?:\s+and\s+(?:office|factory|showroom|warehouse))?\s+(?:is|are)\s+(?:in|at|near|based|located)\b|\bour\s+address\s+is\b/iu,
  /\bnous sommes\s+(?:basés?|situés?)\b|\bnotre\s+(?:adresse|usine|showroom|entrepôt)\s+(?:est|se trouve)\b/iu,
  /\b(?:nuestra|nossa)\s+(?:dirección|endereço|fábrica|empresa)\s+(?:es|é|está|fica)\b|\bestamos\s+(?:ubicados|localizados|situados)\b/iu,
  /(?:我们的?|我方的?|我司的?|本公司)(?:公司|工厂|展厅|仓库)?(?:和(?:工厂|展厅|仓库))?(?:的?(?:联系地址|地址|所在地)\s*(?:是|为|[：:])|\s*(?:位于|坐落|设在|在)(?!售|生产|准备|处理|安排|核算|确认))/u,
  /^\s*(?:公司|工厂|展厅|仓库)(?:和(?:工厂|展厅|仓库))?\s*(?:位于|坐落|设在|在)(?!售|生产|准备|处理|安排|核算|确认)/u,
  /(?:شركتنا|مصنعنا|معرضنا|مستودعنا|عنواننا)\s*(?:في|يقع|تقع|هو|[:：])/u,
];
const OTHER_CITY = /中山|佛山|温州|广东|广州|深圳|宁波|杭州|上海|永康|\b(?:Zhongshan|Foshan|Wenzhou|Guangdong|Guangzhou|Shenzhen|Ningbo|Hangzhou|Shanghai|Yongkang)\b/iu;
const FACILITY = /工厂|仓库|展厅|发货地|\b(?:factory|warehouse|showroom|usine|entrepôt|fábrica|almacén|ship(?:ping)? from)\b|مصنع|مستودع|معرض/iu;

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
    '【我方已核实的公司所在地】中国浙江省义乌市（Yiwu, Zhejiang, China）。关于我方所在地，仅以此处为准。旧聊天、客户资料、产品产地、其他供应商和货代地址均不能作为我方地址。',
    '客户问我方在哪时，用客户语言回答，地名原样输出占位符 ' + CITY_TOKEN + '，系统会填入义乌市。' +
      (address ? '客户明确索要公司详细地址时，用 ' + ADDRESS_TOKEN + ' 代替整段地址，系统会填入登记地址。' : '公司详细地址请由业务员确认。'),
    shop ? '【义乌店面】客户询问义乌店面、摊位、门牌、楼层、入口、来访路线或笼统索要到店地址时，用客户语言简短说明这是义乌店面，整段地址只写 ' + SHOP_TOKEN + '，程序会原样填入。不要自行翻译、拼写或补充导航信息。不要主动推送地址。' : '店面地址需业务员确认。',
    '公司联系地址与义乌店面地址均不能用于推断其他场所。工厂、仓库、展厅或发货地的具体位置需要业务员确认，不得把公司地址作为这些地点。客户自己的收货城市或货代地址可按对话事实原样复述，与我方地址分句。',
  ].join('\n');
}

function renderCompanyLocation(text, address, language, shop = '') {
  const source = String(text || '');
  const clauses = source.split(/[。！？!?\n]+|\.\s+/u);
  for (const clause of clauses) {
    const usesCity = clause.includes(CITY_TOKEN);
    const usesAddress = clause.includes(ADDRESS_TOKEN);
    const usesShop = clause.includes(SHOP_TOKEN);
    const hasToken = usesCity || usesAddress || usesShop;
    const namesShop = /店面|门店|店铺|商铺|摊位|商位|店址|\b(?:shop|store|booth|stall|boutique|magasin|loja|tienda)\b|متجرنا|محلنا/iu.test(clause);
    if (usesShop && (!verifiedCompanyAddress(shop) || usesAddress ||
        /办公室|办公地址|注册地址|\b(?:office|registered address|bureau|escritório|oficina)\b|مكتبنا/iu.test(clause))) return null;
    if (namesShop && usesAddress) return null;
    const ownLocation = OWN_LOCATION.some(pattern => pattern.test(clause)) ||
      (OTHER_CITY.test(clause) && /\b(?:we are|we['’]re|nous sommes|estamos)\s+(?:in|à|en|em)\s+/iu.test(clause));
    if ((usesAddress && !address) || (hasToken && (FACILITY.test(clause) || OTHER_CITY.test(clause))) ||
      (ownLocation && !hasToken)) return null;
  }
  const city = /^zh\b/i.test(String(language || '')) || /[\u3400-\u9fff]/u.test(source)
    ? '中国浙江省义乌市'
    : 'Yiwu, Zhejiang, China';
  const rendered = source.replaceAll(CITY_TOKEN, city).replaceAll(ADDRESS_TOKEN, () => address)
    .replaceAll(SHOP_TOKEN, () => shop);
  return /\[\[[A-Z_]*ADDRESS\]\]/i.test(rendered) ? null : rendered;
}

module.exports = { SHOP_KEY, shopAddress, LOCATION_ERROR, verifiedCompanyAddress, companyLocationPrompt, renderCompanyLocation };

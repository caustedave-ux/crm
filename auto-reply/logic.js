'use strict';
// ============ 纯决策逻辑（不碰数据库、不发消息，便于独立自测） ============

const { parsePhoneNumberFromString } = require('libphonenumber-js/max');
const regionNames = new Intl.DisplayNames(['zh-CN'], { type: 'region' });
const FACEBOOK_URL = 'https://www.facebook.com/caustechina/';
const FACEBOOK_INVITATIONS = {
  en: 'Feel free to follow our Facebook page for new door hardware designs.',
  pt: 'Siga nossa página no Facebook para conhecer as novidades em ferragens para portas.',
  fr: 'Suivez notre page Facebook pour découvrir nos nouveautés en quincaillerie de porte.',
  ar: 'يمكنك متابعة صفحتنا على فيسبوك للاطلاع على أحدث تصاميم مستلزمات الأبواب.',
  es: 'Puedes seguirnos en Facebook para ver nuestros nuevos diseños de herrajes para puertas.',
  ru: 'Подписывайтесь на нашу страницу в Facebook, чтобы увидеть новые модели дверной фурнитуры.',
  sw: 'Unaweza kufuata ukurasa wetu wa Facebook kuona miundo mipya ya vifaa vya milango.',
};

const KNOWN_LANG_RE = /^[a-z]{2,3}(?:[-_][a-z0-9]{2,4})?$/;
const UNKNOWN_LANG_RE = /^(?:zh(?:[-_].*)?|chinese|中文|unknown|und|other|none|auto|n\/a|null|undefined|xx)$/i;

const FORWARDER_FIRST_ASK_EN = 'Have you imported from China before? Which forwarder warehouse do you use?';
const FORWARDER_FIRST_ASK = {
  en: FORWARDER_FIRST_ASK_EN,
  fr: 'Avez-vous déjà importé de Chine ? Quel entrepôt de transitaire utilisez-vous ?',
  ar: 'هل سبق لك الاستيراد من الصين؟ ما مستودع شركة الشحن الذي تستخدمه؟',
  es: '¿Ha importado de China antes? ¿Qué almacén de transitario utiliza?',
  pt: 'Você já importou da China antes? Qual armazém de agente de carga você usa?',
  ru: 'Вы уже импортировали из Китая раньше? Каким складом экспедитора вы пользуетесь?',
  sw: 'Je, umewahi kuagiza bidhaa kutoka China hapo awali? Unatumia ghala gani la wakala wa usafirishaji?',
};

const MOQ_MIN_PCS = 200;
const PCS_PER_CARTON = 20;
const RETAIL_MOQ_REPLY_EN = 'We are a wholesale factory and our standard MOQ is 200 pcs/model (no mixed models). Are you looking to purchase in wholesale or import bulk quantities?';
const RETAIL_MOQ_REPLIES = {
  en: RETAIL_MOQ_REPLY_EN,
  fr: "Nous sommes une usine de vente en gros et notre MOQ standard est de 200 pcs/model (sans panachage de modèles). Achetez-vous en gros ou en quantités d'importation ?",
  ar: 'نحن مصنع للبيع بالجملة والحد الأدنى للطلب (MOQ) هو 200 pcs/model بدون خلط موديلات. هل تشتري بكميات الجملة أو للاستيراد التجاري؟',
  es: 'Somos una fábrica mayorista y nuestro MOQ estándar es de 200 pcs/model (sin mezclar modelos). ¿Está comprando al por mayor o en cantidades de importación?',
  pt: 'Somos uma fábrica atacadista e nosso MOQ padrão é de 200 pcs/model (sem misturar modelos). Você está comprando no atacado ou em quantidades de importação?',
  ru: 'Мы оптовая фабрика, и наш стандартный MOQ составляет 200 pcs/model (без смешивания моделей). Вы планируете оптовую или импортную закупку?',
  sw: 'Sisi ni kiwanda cha jumla na MOQ yetu ya kawaida ni 200 pcs/model (bila kuchanganya modeli). Je, unanunua kwa jumla au kwa kiasi kikubwa cha uagizaji?',
};
const RETAIL_MOQ_REITERATE_REPLIES = {
  en: 'Sorry, we are a wholesale factory and cannot accept retail quantities or mixed-model carton orders. Our MOQ is strictly 200 pcs/model (no mixed models) with a standard 15–20 day lead time; feel free to reach out anytime if you plan a wholesale order in the future.',
  fr: "Désolé, nous sommes une usine de vente en gros et nous ne pouvons pas accepter de petites quantités au détail ni de cartons panachés. Notre MOQ est strictement de 200 pcs/model (sans panachage de modèles) avec un délai standard de 15 à 20 jours ; n'hésitez pas à nous recontacter pour une commande en gros.",
  ar: 'نعتذر، نحن مصنع للبيع بالجملة ولا يمكننا قبول كميات التجزئة أو خلط الموديلات في الكراتين. الحد الأدنى للطلب هو 200 pcs/model بدون خلط موديلات ومدة الإنتاج 15–20 يومًا، ويسعدنا خدمتك في أي وقت لطلبات الجملة.',
  es: 'Lo sentimos, somos una fábrica mayorista y no podemos aceptar pedidos minoristas ni cajas surtidas con modelos mezclados. Nuestro MOQ es estrictamente de 200 pcs/model (sin mezclar modelos) con un plazo estándar de 15 a 20 días; contáctenos cuando planee un pedido al por mayor.',
  pt: 'Desculpe, somos uma fábrica atacadista e não aceitamos quantidades de varejo nem caixas com modelos misturados. Nosso MOQ é estritamente de 200 pcs/model (sem misturar modelos) com prazo padrão de 15 a 20 dias; fale conosco quando precisar de pedido no atacado.',
  ru: 'Извините, мы оптовая фабрика и не принимаем розничные заказы или сборные коробки с разными моделями. Наш MOQ строго 200 pcs/model (без смешивания моделей), стандартный срок производства 15–20 дней; обращайтесь к нам при оптовом заказе.',
  sw: 'Samahani, sisi ni kiwanda cha jumla na hatupokei oda za rejareja au katoni za modeli mchanganyiko. MOQ yetu ni 200 pcs/model (bila kuchanganya modeli) na muda wa uzalishaji ni siku 15–20; karibu tena ukiwa tayari kwa oda ya jumla.',
};

const SPRING_FESTIVAL_INQUIRY_RE = /(?:春节|过年|新年假期|放假|开工|复工|节前(?:出货|发货|交货)?|节后(?:发货|排产)?|\bspring\s*festival\b|\bchinese\s+new\s+year\b|\blunar\s+new\s+year\b|\bcny\b|\breopen(?:ing)?\b|(?:before|after|during)\s+(?:your\s+|the\s+)?holiday|(?:jan(?:uary)?\.?\s*\d{1,2}|\d{1,2}\s*(?:th\s+)?(?:of\s+)?jan(?:uary)?|1月\d{0,2}|feb(?:ruary)?\.?\s*\d{0,2}|\d{1,2}\s*(?:th\s+)?(?:of\s+)?feb(?:ruary)?|2月\d{0,2}|يناير|فبراير|janvier|f[ée]vrier|enero|febrero|janeiro|fevereiro|январ|феврал).{0,50}(?:ship|deliver|order|lead\s*time|holiday|reopen|open|schedule|出货|发货|下单|放假|开工|تشحن|الشحن|العيد|الإجازة|exp[ée]di|livrais|env[ií]o|entrega|envio)|(?:ship|deliver|order|holiday|reopen|出货|发货|放假|开工|تشحن|الشحن|العيد|الإجازة|exp[ée]di|livrais|env[ií]o|entrega).{0,50}(?:jan(?:uary)?|feb(?:ruary)?|1月|2月|يناير|فبراير|janvier|f[ée]vrier|enero|febrero|janeiro|fevereiro|holiday|reopen|عيد|nouvel\s+an\s+chinois|a[ñn]o\s+nuevo\s+chino|ano\s+novo\s+chin[êe]s))/i;
const SPRING_FESTIVAL_NOTICES = {
  en: 'Our factory closes for the Spring Festival holiday on January 15 and officially reopens on February 25. Orders confirmed before Jan 15 follow production scheduling, so we cannot guarantee pre-holiday shipment without checking the schedule.',
  fr: "Notre usine ferme pour les congés du Nouvel An chinois le 15 janvier et reprend officiellement le 25 février. Les commandes confirmées avant le 15 janvier suivent le planning de production, sans garantie d'expédition avant les congés sans vérification.",
  ar: 'يغلق المصنع لإجازة عيد الربيع الصيني من 15 يناير ويستأنف العمل رسمياً في 25 فبراير. تُرتّب الطلبات المؤكدة قبل 15 يناير حسب جدول الإنتاج، ولا يمكننا ضمان الشحن قبل الإجازة دون مراجعة الجدول.',
  es: 'Nuestra fábrica cierra por el Festival de Primavera el 15 de enero y reabre oficialmente el 25 de febrero. Los pedidos confirmados antes del 15 de enero siguen la programación de producción y no podemos garantizar el envío antes del feriado sin verificar el calendario.',
  pt: 'Nossa fábrica fecha para o feriado do Festival da Primavera em 15 de janeiro e reabre oficialmente em 25 de fevereiro. Pedidos confirmados antes de 15 de janeiro seguem o cronograma de produção, sem garantia de envio antes do feriado sem verificação.',
  ru: 'Наша фабрика закрывается на праздники Весны с 15 января и официально возобновляет работу 25 февраля. Заказы, подтвержденные до 15 января, размещаются по графику производства без гарантии отгрузки до праздников без проверки.',
  sw: 'Kiwanda chetu kinafungwa kwa likizo ya Mwaka Mpya wa Kichina tarehe 15 Januari na kufunguliwa rasmi tarehe 25 Februari. Maagizo yanayothibitishwa kabla ya 15 Januari hupangwa kulingana na ratiba ya uzalishaji bila dhamana ya kusafirisha kabla ya likizo.',
};
const JAN_15_RE = /(?:jan(?:uary)?\.?\s*15|15\s*(?:th\s+)?(?:of\s+)?(?:jan(?:uary)?|janvier|يناير|de\s+enero|enero|de\s+janeiro|janeiro|января|januari)|1月15|01-15)/i;
const FEB_25_RE = /(?:feb(?:ruary)?\.?\s*25|25\s*(?:th\s+)?(?:of\s+)?(?:feb(?:ruary)?|f[ée]vrier|فبراير|de\s+febrero|febrero|de\s+fevereiro|fevereiro|февраля|februari)|2月25|02-25)/i;

function isSpringFestivalInquiry(text) {
  return SPRING_FESTIVAL_INQUIRY_RE.test(String(text || '').normalize('NFKC'));
}
function springFestivalNotice(language) {
  const key = normalizeReplyLanguage(language).split(/[-_]/)[0];
  return SPRING_FESTIVAL_NOTICES[key] || SPRING_FESTIVAL_NOTICES.en;
}
function hasSpringFestivalDates(text) {
  const s = String(text || '').normalize('NFKC');
  return JAN_15_RE.test(s) && FEB_25_RE.test(s);
}
function retailMoqReiterateReply(language) {
  const key = normalizeReplyLanguage(language).split(/[-_]/)[0];
  return RETAIL_MOQ_REITERATE_REPLIES[key] || RETAIL_MOQ_REITERATE_REPLIES.en;
}

function hasChinese(text) {
  return /\p{Script=Han}/u.test(String(text || ''));
}

function normalizeReplyLanguage(language) {
  const key = String(language || '').trim().toLowerCase();
  if (!key || UNKNOWN_LANG_RE.test(key) || /chinese|中文/.test(key) || !KNOWN_LANG_RE.test(key)) return 'en';
  return key.slice(0, 12);
}

function forwarderFirstAsk(language) {
  const key = normalizeReplyLanguage(language).split(/[-_]/)[0];
  return FORWARDER_FIRST_ASK[key] || FORWARDER_FIRST_ASK_EN;
}

function facebookInvitation(language) {
  const key = normalizeReplyLanguage(language).split(/[-_]/)[0];
  return (FACEBOOK_INVITATIONS[key] || FACEBOOK_INVITATIONS.en) + '\n' + FACEBOOK_URL;
}

function shouldCloseOffTopic(verdict, decision, current) {
  const signals = verdict.signals || {};
  return signals.consecutiveOffTopic === true && current?.status !== 'review'
    && (decision.action === 'ask' || decision.action === 'hold')
    && decision.precision === 'unknown' && !decision.notify && !decision.riskFlags?.length
    && !signals.quantityGiven && !signals.wantsSampleOrTour && signals.purchaseIntent !== 'none';
}

function phoneNumberRegion(chat) {
  if (!chat || Number(chat.is_group) || /@(?:g\.us|broadcast|newsletter)$/.test(chat.jid || '')) return '';
  const jidNumber = /^(\d+)(?::\d+)?@s\.whatsapp\.net$/.exec(chat.jid || '');
  const raw = String(jidNumber?.[1] || chat.phone || '').trim();
  if (!/^\+?[\d()\s.-]+$/.test(raw)) return '';
  const digits = raw.replace(/\D/g, '');
  const number = parsePhoneNumberFromString('+' + (raw.startsWith('00') ? digits.slice(2) : digits), { extract: false });
  return number?.country && number.isValid() ? regionNames.of(number.country) + ' (+' + number.countryCallingCode + ')' : '';
}

const QUANTITY_Q_RE = /\b(?:how many|what quantity|combien|cu[aá]nt[oa]s?|what volume)\b|(?:多少[件套箱个]|采购量|كم عدد)/i;
const SHIPPING_Q_RE = /\b(?:shipping agent|freight forwarder|forwarder warehouse|warehouse in china|china warehouse|agent in china|transitaire|entrepôt(?: de transitaire| en chine)?|almac[eé]n de transitario|armaz[eé]m de agente|ghala.*wakala)\b|(?:货代|中国仓库|仓库地址|货代地址|مستودع.*شحن|شركة الشحن|склад(?:ом)?\s*экспедитора|экспедитор)/i;
const IMPORT_EXP_Q_RE = /\b(?:imported from china|import from china|import experience|sourced from china|bought from china|import[ée] de chine|importado de china|importou da china|kuagiza.*china)\b|(?:中国进口经验|从中国进口过|从中国采购过|الاستيراد من الصين|استوردت من الصين|импортировали из китая|импортируете из китая)/i;
const FORWARDER_WAREHOUSE_Q_RE = /\b(?:forwarder warehouse|which forwarder|freight forwarder|shipping agent|warehouse in china|china warehouse|entrepôt de transitaire|quel transitaire|almac[eé]n de transitario|qu[eé] transitario|armaz[eé]m de agente|qual agente de carga|ghala.*wakala)\b|(?:货代仓|中国货代|哪个货代|货代地址|مستودع.*شحن|شركة الشحن|склад(?:ом)?\s*экспедитора|каким экспедитором)/i;
const FORWARDER_NONE_RE = /\b(?:no\s+(?:freight\s+)?forwarder|don'?t\s+have\s+(?:a|any)\s+(?:freight\s+)?(?:forwarder|shipping\s+agent|warehouse|cargo\s+agent)|do\s+not\s+have\s+(?:a|any)\s+(?:freight\s+)?(?:forwarder|shipping\s+agent|warehouse|cargo\s+agent)|have\s+no\s+(?:freight\s+)?(?:forwarder|shipping\s+agent|warehouse|cargo\s+agent)|never\s+imported(?:\s+from\s+china)?|haven'?t\s+imported(?:\s+from\s+china)?|have\s+not\s+imported(?:\s+from\s+china)?|first\s+time\s+import(?:ing|er)?|don'?t\s+(?:know|use)\s+(?:any\s+)?(?:forwarder|warehouse|shipping\s+agent)|not\s+sure\s+(?:what|which)\s+(?:a\s+)?forwarder|what\s+is\s+(?:a\s+)?forwarder|no\s+(?:china\s+)?warehouse|no\s+shipping\s+agent|pas\s+de\s+transitaire|aucun\s+transitaire|jamais\s+import[ée]|pas\s+d'entrep[ôo]t|no\s+tengo\s+(?:transitario|agente\s+de\s+carga|almac[eé]n)|nunca\s+he\s+importado|n[ãa]o\s+tenho\s+(?:agente\s+de\s+carga|armaz[eé]m|despachante)|nunca\s+importei|sina\s+wakala|sijawahi\s+kuagiza)\b|(?:没有货代|没货代|无货代|没进口过|没有进口过|第一次进口|没有中国仓|不知道货代|ليس لدي\s*(?:شركة شحن|مستودع|وكيل شحن)|لا يوجد لدي\s*(?:شركة شحن|مستودع)|لم أستورد من الصين|أول مرة أستورد|нет\s+экспедитора|нет\s+склада|никогда\s+не\s+импортировал)/i;
const FORWARDER_PROVIDED_RE = /(?:\b(?:my|our|we\s+use|i\s+use|use|using|via|through|ship\s+to|deliver\s+to|send\s+to|have\s+(?:a|an|my|our))\s+(?:[\w'’.-]+\s+){0,4}(?:forwarder|shipping\s+agent|cargo(?:\s+agent|\s+company)?|logistics|warehouse)\b|\b(?:forwarder|shipping\s+agent|cargo|warehouse|entrep[ôo]t|transitaire|almac[eé]n|armaz[eé]m|wakala|ghala)\b.{0,40}\b(?:guangzhou|yiwu|shenzhen|foshan|ningbo|shanghai|zhejiang|guangdong|china|baiyun)\b|\b(?:guangzhou|yiwu|shenzhen|foshan|ningbo|shanghai|baiyun)\b.{0,30}\b(?:forwarder|shipping\s+agent|cargo|warehouse|entrep[ôo]t|transitaire|almac[eé]n|armaz[eé]m)\b|(?:货代|仓库|货运代理).{0,20}(?:广州|义乌|深圳|佛山|宁波|上海|中国)|(?:广州|义乌|深圳|佛山|宁波|上海).{0,15}(?:货代|仓)|(?:مستودع|شركة\s*شحن|وكيل\s*شحن).{0,30}(?:قوانغتشو|إيوو|شنتشن|الصين|فوشان|نينغبو)|(?:экспедитор|склад).{0,30}(?:гуанчжоу|иу|шэньчжэнь|кита[еяй]))/i;
const QUANTITY_GIVEN_RE = /\b\d[\d,]*\s*(?:sets?|pcs?|pieces?|cartons?|ctns?|boxes?|units?|pairs?|doors?)\b|\d+\s*[套箱件个对扇]/i;
const CUSTOMS_DOC_INQUIRY_RE = /\b(?:soncap|form[\s-]?[maef]|saber|saso|pvoc|ectn|besc|cnca|ciq|coc|co\s*certificate|certificate\s+of\s+(?:origin|conformity|analysis|inspection)|conformity\s+certificate|customs\s+(?:clearance\s+)?documents?|import\s+documents?|export\s+documents?|inspection\s+certificate|test\s+reports?|sgs|intertek|bureau\s+veritas)\b|(?:清关文件|清关单证|产地证|原产地证|符合性认证|装船前检验|检测报告)/i;
const QUOTE_INTENT_TEXT_RE = /\b(?:how\s+much|price|prices|pricing|quote|quotation|cost|unit\s+price|fob|cif|exw)\b|报价|价格|多少钱|prix|pre[çc]o|precio|سعر|أسعار/i;
const MODEL_CODE_IN_TEXT_RE = /\b(?:\d{4}[a-z]{0,3}|[a-z]{1,4}[-_]?\d{2,5}[a-z]{0,3})\b/i;

const CONTAINER_QTY_RE = /\b(?:\d[\d,]*\s*x?\s*)?(?:20\s*ft|40\s*ft|40\s*hq|20\s*gp|40\s*gp|container|fcl)\b|整柜|货柜/i;
const PIECE_QTY_RE = /(?:^|[^\d.])(\d[\d,]*)\s*(?:sets?|pcs?|pieces?|pi[èe]ces?|pe[çc]as?|units?|unit[ée]s?|unidades?|pairs?|paires?|pares?|doors?|portes?|puertas?|portas?|ensembles?|juegos?|conjuntos?|套|件|个|对|扇|把|шт\.?|штук|قطعة|قطع|طقم|أطقم|مجموعة)(?![a-z\u00C0-\u024F])(?!\s*(?:\/|per\s+)(?:ctn|carton|box|箱))/giu;
const PLURAL_LOCK_QTY_RE = /(?:^|[^\d.])(\d[\d,]*)\s+(?:(?:door|lever|smart|handle|mortise|rim)\s+)?locks\b/gi;
const CARTON_QTY_RE = /(?:^|[^\d.])(\d[\d,]*)\s*(?:cartons?|ctns?|boxes?|bo[îi]tes?|cajas?|caixas?|箱|короб\p{L}*|كرتون|كراتين)(?![a-z\u00C0-\u024F])/giu;
const LABELED_QTY_RE = /\b(?:qty|quantity)\s*[:=]?\s*(\d[\d,]*)\b/gi;
const END_USER_TEXT_RE = /\b(?:for\s+(?:my|our)\s+(?:own\s+)?(?:new\s+)?(?:house|home|apartment|flat|villa|room|rooms|bedroom|bedrooms|renovation|personal\s+use)|personal\s+use|self[\s-]?use|home\s+use|own\s+use|private\s+use|end[\s-]?user|buying\s+for\s+myself|just\s+for\s+my\s+(?:house|home|apartment|villa)|renovat(?:e|ing)\s+my\s+(?:house|home|apartment|villa)|usage\s+personnel|pour\s+ma\s+maison|uso\s+personal|para\s+mi\s+casa|uso\s+pessoal|para\s+minha\s+casa)\b|(?:自用|自己家|自家用|家里装修|新房装修|个人使用|个人自用|零售自用|للاستخدام\s+الشخصي|لمنزلي|для\s+себя|для\s+своего\s+дома)/i;
const WHOLESALE_ROLE_RE = /\b(?:wholesal(?:e|er|ers)|importer|importers|distributor|distributors|bulk\s+(?:order|orders|purchase|purchasing|buying|quantities)|hardware\s+store|trading\s+company|grossiste|mayorista|atacadista)\b|批发商|进口商|经销商|批量采购|جملة|مستورد|дистрибьютор|оптовик/i;
const WHOLESALE_BULK_Q_RE = /\b(?:wholesale|bulk|import\s+(?:bulk|orders?|quantit\w+)|resale|distributor|grossiste|en\s+gros|mayorista|al\s+por\s+mayor|atacado|jumla)\b|(?:批发|进口批量|批量采购|الجملة|للاستيراد|оптов|импортн)/i;
const MOQ_200_TEXT_RE = /\b200\s*(?:pcs?|pieces?|sets?)?\s*(?:\/\s*model|per\s+model|\/\s*style|per\s+style|each\s+model)?\b/i;
const NO_MIX_TEXT_RE = /\b(?:no\s+mix(?:ed|ing)?|not\s+mix(?:ed|ing)?|cannot\s+mix|can'?t\s+mix|without\s+mix(?:ed|ing)?|same\s+model|per\s+model|\/\s*model|sans\s+panachage|sin\s+mezclar|sem\s+misturar|bila\s+kuchanganya)\b|不混款|不支持混款|بدون\s+خلط|без\s+смешивания/i;

function retailMoqReply(language) {
  const key = normalizeReplyLanguage(language).split(/[-_]/)[0];
  return RETAIL_MOQ_REPLIES[key] || RETAIL_MOQ_REPLY_EN;
}

/** 从客户消息中提取换算为 pcs 的最大采购量（未识别返回 null；箱按 20 pcs/ctn 换算；整柜视为 >=10000） */
function extractOrderQuantityPcs(text) {
  const s = String(text || '').normalize('NFKC');
  if (!s.trim()) return null;
  const qtys = [];
  if (CONTAINER_QTY_RE.test(s)) qtys.push(10000);
  const collect = (re, multiplier) => {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(s)) !== null) {
      const n = Number(String(m[1] || '').replace(/,/g, ''));
      if (Number.isFinite(n) && n > 0) qtys.push(n * multiplier);
    }
  };
  collect(PIECE_QTY_RE, 1);
  collect(CARTON_QTY_RE, PCS_PER_CARTON);
  collect(LABELED_QTY_RE, 1);
  // 仅在未出现明确计量单位（sets/pcs/cartons/qty 等）时，再尝试匹配 "14 door locks" 等复数品类写法，并排除 4 位型号（如 8545 lever locks）
  if (!qtys.length) {
    PLURAL_LOCK_QTY_RE.lastIndex = 0;
    let m;
    while ((m = PLURAL_LOCK_QTY_RE.exec(s)) !== null) {
      const rawNum = String(m[1] || '').replace(/,/g, '');
      const n = Number(rawNum);
      if (!Number.isFinite(n) || n <= 0) continue;
      const prefix = s.slice(Math.max(0, m.index - 16), m.index);
      if (/(?:model|code|no\.?|#|type|of)\s*$/i.test(prefix)) continue;
      if (rawNum.length === 4 && n % 100 !== 0) continue;
      qtys.push(n);
    }
  }
  return qtys.length ? Math.max(...qtys) : null;
}

function isEndUserText(text) {
  return END_USER_TEXT_RE.test(String(text || '').normalize('NFKC'));
}

/**
 * 判断当前询盘是否属于零售/终端自用（end_user）或数量低于 MOQ 200 pcs/model。
 * 若当前轮客户明确给出 >=200 数量且非 end_user，则自动解除小量标记（不卡死后续升级批发询价）。
 */
function isRetailOrBelowMoq(verdict, existingQual, opts) {
  const v = verdict || {};
  const signals = v.signals || {};
  const o = opts || {};
  const prevSignals = parseSignalsObj(existingQual && existingQual.signals);
  const curText = String(o.customerText || '');
  const curQty = extractOrderQuantityPcs(curText);
  const prevQtyNum = Number(prevSignals.orderQuantityPcs);
  const prevQty = Number.isFinite(prevQtyNum) && prevQtyNum > 0 ? prevQtyNum : null;
  const quantityPcs = curQty !== null ? curQty : prevQty;
  const belowMoq = quantityPcs !== null && quantityPcs < MOQ_MIN_PCS;
  const aiRole = String(signals.buyerRole || '').trim().toLowerCase();
  const prevRole = String(prevSignals.buyerRole || '').trim().toLowerCase();
  const explicitWholesaleRole = aiRole === 'importer_distributor' || (curText && WHOLESALE_ROLE_RE.test(curText));
  const isEndUser = aiRole === 'end_user'
    || isEndUserText(curText)
    || (!explicitWholesaleRole && curQty === null && prevRole === 'end_user');
  const retailOrBelowMoq = !!(belowMoq || isEndUser);
  let reason = '';
  if (belowMoq && isEndUser) reason = 'retail_end_user_below_moq';
  else if (belowMoq) reason = 'below_moq';
  else if (isEndUser) reason = 'end_user';
  return { retailOrBelowMoq, belowMoq, isEndUser, quantityPcs, reason };
}

function hasAskedRetailMoqQuestion(previousQuestions) {
  return (previousQuestions || []).some(q => WHOLESALE_BULK_Q_RE.test(String(q || '')));
}

function hasRetailMoqGuidance(text) {
  const s = String(text || '').trim();
  if (!s || hasChinese(s)) return false;
  const qs = s.match(/[^.!?\n。！？؟]+[?？؟]/g) || [];
  if (qs.length !== 1) return false;
  const hasMoq200 = /\bmoq\b|起订|الحد الأدنى/i.test(s) && MOQ_200_TEXT_RE.test(s) && /\b200\b/.test(s);
  const hasNoMixOrModel = NO_MIX_TEXT_RE.test(s);
  const asksWholesale = qs.some(q => WHOLESALE_BULK_Q_RE.test(q));
  return !!(hasMoq200 && hasNoMixOrModel && asksWholesale);
}

function hasLegacyMoqAcceptance(text) {
  const s = String(text || '').normalize('NFKC');
  if (!s.trim()) return false;
  return /(?:5\s*cartons?|five\s*cartons?).{0,40}(?:ok|okay|yes|can|possible|accept|start|available|support|fine|sure|mix)/i.test(s)
    || /(?:yes|sure|of\s+course|you\s+can).{0,45}(?:5\s*cartons?|mix(?:ed)?\s*models?)/i.test(s);
}

const FEATURE_SPEC_RULES = [
  ['fingerprint', /\b(?:fingerprint|biometric)\b|指纹/i, /fingerprint|指纹/i],
  ['wifi', /\b(?:wi-?fi)\b/i, /wi-?fi|联网/i],
  ['bluetooth', /\bbluetooth\b|蓝牙/i, /bluetooth|蓝牙/i],
  ['face_id', /\b(?:face\s*id|facial\s*recognition|face\s*unlock)\b|人脸识别|刷脸/i, /face\s*id|facial|人脸/i],
  ['tuya', /\btuya\b|涂鸦/i, /tuya|涂鸦/i],
  ['ttlock', /\bttlock\b|通通锁/i, /ttlock|通通锁/i],
  ['waterproof', /\b(?:waterproof|ip\d{2})\b|防水等级|防水/i, /waterproof|ip\d{2}|防水/i],
  ['fire_rating', /\bfire[\s-]?(?:rated|rating|proof)\b|防火等级|防火认证/i, /fire[\s-]?rat|防火|ul\s*10c|en\s*1634/i],
  ['salt_spray', /\bsalt\s*spray\b|盐雾/i, /(?:salt\s*spray|盐雾)[^\n]{0,30}\d+\s*(?:h|hrs?|hours?|小时)|\d+\s*(?:h|hrs?|hours?|小时)[^\n]{0,20}(?:salt\s*spray|盐雾)/i],
  ['load_capacity', /\b(?:load\s*capacity|weight\s*capacity|max\s*load)\b|承重/i, /(?:load|weight|承重)[^\n]{0,20}\d+\s*(?:kg|公斤|吨)|\d+\s*(?:kg|公斤)[^\n]{0,20}(?:load|承重)/i],
  ['cycle_test', /\b(?:cycle\s*test|opening\s*cycles?|lifespan\s*cycles?)\b|寿命测试|开合次数/i, /(?:cycle|寿命|测试)[^\n]{0,20}\d[\d,]*\s*(?:cycles?|times|次)/i],
  ['battery_life', /\bbattery\s*(?:life|type|power)\b|电池续航|供电方式/i, /battery|电池|供电/i],
  ['ansi_en', /\b(?:ansi|en\s*12209|bhma)\b/i, /\b(?:ansi|en\s*12209|bhma)\b/i],
];
const MODEL_TOKEN_EXCLUDE_RE = /^(?:\d+(?:c|f|kg|g|mm|cm|m|h|hr|hrs|pcs|sets|ctns|days|v|w|ma|mah|gb|mb|d|g)|ip\d{2}|2g|3g|4g|5g|3d|202\d)$/i;

function isCustomsDocInquiry(text) {
  return CUSTOMS_DOC_INQUIRY_RE.test(String(text || ''));
}

function extractModelCodes(text) {
  const s = String(text || '');
  const matches = s.match(/\b(?=[a-z0-9_-]*[a-z])(?=[a-z0-9_-]*\d)[a-z0-9][a-z0-9_-]{2,15}\b/gi) || [];
  return [...new Set(matches
    .map(m => m.toLowerCase())
    .filter(m => !MODEL_TOKEN_EXCLUDE_RE.test(m) && !/^form[-_]?[maef]$/.test(m)))];
}

/**
 * 判断客户是否在问询产品具体技术功能/测试参数，而当前 CRM 产品库/知识库无已核实数据。
 * 已有核实数据（如 TT1073D 的“键盘+刷卡、无指纹”）返回 false，放行按真实资料回答；
 * 无核实数据时返回 true，强制转人工不猜测。
 */
function isUnverifiedFeatureInquiry(customerText, businessContext) {
  const s = String(customerText || '');
  if (!s.trim()) return false;
  const asked = FEATURE_SPEC_RULES.filter(([, askRe]) => askRe.test(s));
  if (!asked.length) return false;
  // 需包含询问/确认语气，避免仅泛提品类时误触发
  const looksLikeSpecQuestion = /[?？؟]|\b(?:confirm|right|does|has|have|support|supports|what|how\s+many|can\s+it|is\s+it|with\s+or\s+without)\b|是否|有没有|支持吗|确认|多少|能用/i.test(s);
  if (!looksLikeSpecQuestion) return false;
  const ctx = String(businessContext || '');
  const prodStart = ctx.indexOf('【匹配到的真实产品');
  const kbStart = ctx.indexOf('【CRM 知识库参考');
  const prodSection = prodStart >= 0 ? ctx.slice(prodStart, kbStart > prodStart ? kbStart : undefined) : '';
  const models = extractModelCodes(s);
  if (models.length) {
    const lowerCtx = ctx.toLowerCase();
    for (const model of models) {
      if (!lowerCtx.includes(model)) return true;
      const modelLines = prodSection.split(/\r?\n/).filter(l => l.toLowerCase().includes(model)).join('\n');
      const scope = modelLines || ctx;
      for (const [, , evidenceRe] of asked) {
        if (!evidenceRe.test(scope)) return true;
      }
    }
    return false;
  }
  const scope = prodSection || ctx;
  return asked.some(([, , evidenceRe]) => !evidenceRe.test(scope));
}

/** 客户询价/要报价且型号（或具体产品）与批发数量（>=MOQ 200 且非 end_user 且非无货代低优先级）均已给齐 → 触发转人工报价强提醒 */
function isQuoteModelQtyReady(verdict, opts, existingQual) {
  const v = verdict || {};
  const signals = v.signals || {};
  const purpose = normalizePurpose(v.purpose);
  const text = String((opts && opts.customerText) || '');
  const retailCheck = isRetailOrBelowMoq(v, existingQual, opts);
  if (retailCheck.retailOrBelowMoq) return false;
  const forwarderCheck = resolveForwarderState(v, existingQual, opts);
  if (forwarderCheck.forwarderWarehouse === 'none') return false;
  const wantsQuote = purpose === 'quote' || (text && QUOTE_INTENT_TEXT_RE.test(text));
  if (!wantsQuote) return false;
  const hasProduct = !!signals.productSpecific || (text && MODEL_CODE_IN_TEXT_RE.test(text));
  const hasQty = !!signals.quantityGiven
    || (text && QUANTITY_GIVEN_RE.test(text))
    || (retailCheck.quantityPcs !== null && retailCheck.quantityPcs >= MOQ_MIN_PCS);
  return !!(hasProduct && hasQty);
}

/** 防呆检查：若客户问及产品库明确标注“无指纹”的型号（如 TT1073D），拦截错误确认指纹功能的草稿 */
function hasFalseFingerprintClaim(customerText, replyText, businessContext) {
  const q = String(customerText || '');
  const r = String(replyText || '');
  if (!/fingerprint|指纹/i.test(q) || !r) return false;
  const ctx = String(businessContext || '');
  const noFpFact = /tt1073d/i.test(q) || /(?:no\s+fingerprint|无指纹|不支持指纹)/i.test(ctx);
  if (!noFpFact) return false;
  const negated = /(?:no\s+fingerprint|does\s+not\s+(?:have|support)\s+(?:a\s+)?fingerprint|doesn'?t\s+(?:have|support)\s+(?:a\s+)?fingerprint|without\s+(?:a\s+)?fingerprint|not\s+(?:a\s+)?fingerprint|not\s+equipped\s+with\s+fingerprint)/i.test(r);
  if (negated) return false;
  return /(?:yes\b|confirm(?:ed)?\b|has\s+(?:a\s+)?fingerprint|supports?\s+fingerprint|with\s+fingerprint|fingerprint\s+unlock\s+is\s+(?:supported|included|available))/i.test(r);
}

const POSITIONING_Q_RE = /\b(?:high[\s-]?end|boutique|fast[\s-]?moving|mass[\s-]?market|market\s+positioning|haut\s+de\s+gamme|grand\s+public|positionnement|alta\s+gama|gama\s+alta|mercado\s+masivo|alto\s+padr[ãa]o|alto\s+giro)\b|(?:高端|精品|大众|高流通|市场定位|فاخر|اقتصادي|شعبي)/i;

const questionTopics = [
  /\b(?:smart locks?|mechanical locks?|digital locks?|electronic locks?|what (?:type|kind) of (?:door )?locks?|quel type de serrure)\b|(?:智能锁|机械锁|哪种锁|什么类型的锁|أقفال ذكية|أقفال ميكانيكية)/i,
  /\b(?:which city|what city|city are you|city should|city for delivery|quelle ville|dans quelle ville|qu[eé] ciudad)\b|(?:哪个城市|哪座城市|几线城市|أي مدينة|أيّ مدينة)/i,
  QUANTITY_Q_RE,
  POSITIONING_Q_RE,
  IMPORT_EXP_Q_RE,
  FORWARDER_WAREHOUSE_Q_RE,
  WHOLESALE_BULK_Q_RE,
];

function hasAskedForwarderQuestion(previousQuestions) {
  return (previousQuestions || []).some(q => IMPORT_EXP_Q_RE.test(String(q || '')) || FORWARDER_WAREHOUSE_Q_RE.test(String(q || '')));
}

function isForwarderFirstAsk(text) {
  const s = String(text || '').trim();
  if (!s) return false;
  if (s.toLowerCase().includes(FORWARDER_FIRST_ASK_EN.toLowerCase())) return true;
  const qs = s.match(/[^.!?\n。！？؟]+[?？؟]/g) || [];
  if (qs.length !== 2) return false;
  const hasImport = qs.some(q => IMPORT_EXP_Q_RE.test(q));
  const hasForwarder = qs.some(q => FORWARDER_WAREHOUSE_Q_RE.test(q));
  return hasImport && hasForwarder;
}

function stripQuestionSentences(text) {
  const s = String(text || '').trim();
  if (!s) return '';
  const sentences = s.match(/[^.!?\n。！？؟]+[.!?\n。！？؟]*/g) || [];
  const kept = sentences
    .map(part => part.trim())
    .filter(part => part && !/[?？؟]\s*$/.test(part));
  return kept.join(' ').replace(/\s+/g, ' ').trim();
}

function ensureForwarderFirstAskReply(reply, language) {
  const lang = normalizeReplyLanguage(language);
  const canonical = forwarderFirstAsk(lang);
  const raw = String(reply || '').trim();
  const qs = raw.match(/[^.!?\n。！？؟]+[?？؟]/g) || [];
  if (lang === 'en') {
    if (raw.includes(FORWARDER_FIRST_ASK_EN) && qs.length === 2 && !hasChinese(raw)) return raw;
    const prefix = hasChinese(raw) ? '' : stripQuestionSentences(raw);
    return prefix ? prefix + ' ' + FORWARDER_FIRST_ASK_EN : FORWARDER_FIRST_ASK_EN;
  }
  if (!hasChinese(raw) && isForwarderFirstAsk(raw) && qs.length === 2) return raw;
  const prefix = hasChinese(raw) ? '' : stripQuestionSentences(raw);
  return prefix ? prefix + ' ' + canonical : canonical;
}

function hasForwarderMention(text) {
  const s = String(text || '');
  if (!s.trim()) return false;
  if (FORWARDER_NONE_RE.test(s)) return false;
  return FORWARDER_PROVIDED_RE.test(s);
}

function parseSignalsObj(raw) {
  if (!raw) return {};
  if (typeof raw === 'object') return raw;
  try {
    const parsed = JSON.parse(String(raw));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (e) { return {}; }
}

/**
 * 结合本轮 AI 信号、历史持久化信号与轻量确定性文本线索，计算货代仓筛选状态与优先级。
 * - provided：答得出/补上货代仓 → priority='normal'（支持从 low 恢复）
 * - none：明确答不出/无货代仓 → priority='low'
 * - evaded：首问已发后回避未答 → priority='low'
 * - unknown：尚未问过且未提 → priority='normal'
 */
function resolveForwarderState(verdict, existingQual, opts) {
  const o = opts || {};
  const prevSignals = parseSignalsObj(existingQual && existingQual.signals);
  const curSignals = (verdict && verdict.signals && typeof verdict.signals === 'object') ? verdict.signals : {};
  const prevStatus = ['provided', 'none', 'evaded', 'unknown'].includes(String(prevSignals.forwarderWarehouse || ''))
    ? String(prevSignals.forwarderWarehouse) : 'unknown';
  const aiStatus = ['provided', 'none', 'evaded', 'unknown'].includes(String(curSignals.forwarderWarehouse || ''))
    ? String(curSignals.forwarderWarehouse) : 'unknown';
  const wasAsked = !!(prevSignals.forwarderAsked || o.forwarderAsked || hasAskedForwarderQuestion(o.previousQuestions));
  const text = String(o.customerText || '');
  const textSaysNone = FORWARDER_NONE_RE.test(text);
  const textSaysProvided = !textSaysNone && FORWARDER_PROVIDED_RE.test(text);

  if ((aiStatus === 'provided' && !textSaysNone) || textSaysProvided) {
    return { forwarderWarehouse: 'provided', priority: 'normal', lowPriorityReason: '', forwarderAsked: true };
  }
  if (aiStatus === 'none' || textSaysNone) {
    return { forwarderWarehouse: 'none', priority: 'low', lowPriorityReason: 'no_forwarder_warehouse', forwarderAsked: true };
  }
  if (aiStatus === 'evaded') {
    if (prevStatus === 'provided') {
      return { forwarderWarehouse: 'provided', priority: 'normal', lowPriorityReason: '', forwarderAsked: true };
    }
    return { forwarderWarehouse: 'evaded', priority: 'low', lowPriorityReason: 'forwarder_warehouse_evaded', forwarderAsked: true };
  }
  if (prevStatus === 'provided') {
    return { forwarderWarehouse: 'provided', priority: 'normal', lowPriorityReason: '', forwarderAsked: true };
  }
  if (prevStatus === 'none') {
    return { forwarderWarehouse: 'none', priority: 'low', lowPriorityReason: 'no_forwarder_warehouse', forwarderAsked: true };
  }
  if (prevStatus === 'evaded') {
    return { forwarderWarehouse: 'evaded', priority: 'low', lowPriorityReason: 'forwarder_warehouse_evaded', forwarderAsked: true };
  }
  if (wasAsked) {
    return { forwarderWarehouse: 'evaded', priority: 'low', lowPriorityReason: 'forwarder_warehouse_evaded', forwarderAsked: true };
  }
  return { forwarderWarehouse: 'unknown', priority: 'normal', lowPriorityReason: '', forwarderAsked: false };
}

function hasBlockedQuestion(text, previousQuestions, opts) {
  const questions = String(text || '').match(/[^.!?\n。！？؟]+[?？؟]/g) || [];
  const o = opts || {};
  const earlierQuestions = (previousQuestions || []).flatMap(previous => previous.match(/[^.!?\n。！？؟]+[?？؟]/g) || []);
  const allowFirst = !!(o.allowForwarderFirstAsk && !o.forwarderLowPriority
    && questions.length === 2 && isForwarderFirstAsk(text) && !hasAskedForwarderQuestion(earlierQuestions));
  // 硬拦截：除首次进口经验+货代仓筛选首问外，单条回复严禁出现两个及以上问句（一次只问一个问题）
  if (!allowFirst && questions.length >= 2) return true;
  const hasQty = !!o.quantityGiven || (o.customerText ? QUANTITY_GIVEN_RE.test(String(o.customerText)) : false);
  return questions.some(question => {
    if (/\b(?:what country|which country|what is your country|country are you|quel pays|qu[eé] pa[ií]s)\b|(?:哪个国家|哪国|أي بلد|أي دولة)/i.test(question)) return true;
    // 客户已报数量时禁止再反问采购量（如已说 10000 sets 仍问 how many sets）
    if (hasQty && QUANTITY_Q_RE.test(question)) return true;
    // 客户已说明市场定位（高端/大众高流通）时禁止再反问定位
    if (o.positioningGiven && POSITIONING_Q_RE.test(question)) return true;
    // 已降为低优先级（无货代仓/回避）时，禁止反复追问进口经验或货代仓
    if (o.forwarderLowPriority && (FORWARDER_WAREHOUSE_Q_RE.test(question) || IMPORT_EXP_Q_RE.test(question))) return true;
    // 非首问且客户未提及物流/发货阶段时禁止主动问货代或中国仓库
    if (!allowFirst && o.allowShippingQuestion === false && SHIPPING_Q_RE.test(question)) return true;
    const normalized = question.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
    return earlierQuestions.some(previous => {
      const earlier = previous.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
      return (normalized.length >= 8 && earlier.includes(normalized))
        || questionTopics.some(topic => topic.test(question) && topic.test(previous));
    });
  });
}

function trimRepeatedGreeting(text, hasOutgoing) {
  const clean = String(text || '').trim();
  if (!hasOutgoing) return clean;
  const body = clean.replace(/^(?:(?:hi|hello|hey|good morning|good afternoon|good evening|bonjour|salut|hola|olá|jambo|habari)(?:[ \t]+[\p{L}\p{M}'’.-]+)?|您好|你好|早上好|مرحبًا|مرحبا|السلام عليكم)(?:\s*[,，!！:：.。]\s*|$)/iu, '').trim();
  return body === clean ? clean : body.replace(/^\p{Ll}/u, letter => letter.toUpperCase());
}

/** 置顶判断：CRM 内置顶（pinned_at）或 WhatsApp 客户端内置顶（wa_pinned_at）均视为置顶 */
function isPinned(row) {
  return String((row && row.pinned_at) || '').trim() !== '' || String((row && row.wa_pinned_at) || '').trim() !== '';
}

/** 会话最后一条消息是否为我方发出（人工已回 → 机器人不再插嘴） */
function humanReplied(lastMsg) {
  return !!(lastMsg && Number(lastMsg.from_me) === 1);
}

/** 敏感词命中：返回命中的词数组，未命中返回空数组 */
function isSensitive(text, words) {
  const s = String(text || '').toLowerCase();
  const hit = [];
  for (const w of (words || [])) {
    const k = String(w || '').trim();
    if (k && s.includes(k.toLowerCase())) hit.push(k);
  }
  return hit;
}

/** 冷却窗口：距上次自动回复不足 N 分钟则跳过 */
function isCoolingDown(lastAutoReplyAt, nowMs, minutes) {
  if (!lastAutoReplyAt) return false;
  const t = Date.parse(String(lastAutoReplyAt).replace(' ', 'T'));
  if (!Number.isFinite(t)) return false;
  return (nowMs - t) < Number(minutes) * 60 * 1000;
}

/** 每日额度：已发数量 >= 上限则停止 */
function quotaExceeded(sentToday, dailyLimit) {
  const limit = Number(dailyLimit);
  if (!Number.isFinite(limit) || limit <= 0) return false;
  return Number(sentToday) >= limit;
}

/** 解析 'YYYY-MM-DD HH:MM:SS' 时间戳（wa_messages.ts / nowStr 同款格式），非法返回 null */
function parseTs(ts) {
  const s = String(ts || '').trim();
  if (!s) return null;
  const t = Date.parse(s.replace(' ', 'T'));
  return Number.isFinite(t) ? t : null;
}

/** 静默时长（小时）：距最后一条客户消息多久没回音；时间戳非法返回 null */
function silenceHours(lastTs, nowMs) {
  const t = parseTs(lastTs);
  if (t === null) return null;
  const h = (Number(nowMs) - t) / 3600000;
  return h < 0 ? 0 : h;
}

/** 客户明确拒绝：整条消息就是拒绝 / 明确结束对话才算（只用于“14 天内不再跟进”）。
 * “这个型号不用了，换另一个”这种带“换/另一个/其他型号”的仍在谈，不算拒接。 */
const REFUSAL_RE = /^(我|我们)?(不感兴趣|没兴趣|暂时不需要|不需要了|不用了|不想要了|算了|不用麻烦了|别再发(消息)?|不要再联系(我)?|请勿打扰|not interested|no longer interested|do not contact( me)?|don'?t contact( me)?|stop messaging|no thanks|no need|not needed)[，。！!、,.\s]*(谢谢|thanks?|thank you)?[，。！!、,.\s]*$/i;
function isRefusal(text) {
  const s = String(text || '').trim();
  if (!s) return false;
  // 带有继续谈的意思（换型号/换一个）不算拒接
  if (/换|另一个|其他型号|换一个|another|other model|different model/i.test(s)) return false;
  return REFUSAL_RE.test(s);
}

/**
 * 主动跟进是否到点了（纯函数）。
 * state: { followupsSent 已跟进次数, closingSent 收尾是否已发,
 *          silenceHours 距最后一条客户消息的静默小时数,
 *          silenceSinceFollowupHours 距上次跟进的小时数（无跟进记录为 null） }
 * cfg: { minSilenceHours, maxSilenceHours, maxFollowups, sendClosing }
 * 返回 { due, kind: 'followup'|'closing'|null, reason }
 * 规则：首跟静默须落在 [min, max]（24–72h，太早不催、太晚不翻旧账）；
 * 第 2 次跟进距上次跟进满 min 小时；满 maxFollowups 次后只发一次礼貌收尾。
 */
function followupDue(state, cfg) {
  const s = state || {};
  const min = Number((cfg && cfg.minSilenceHours) || 24);
  const max = Number((cfg && cfg.maxSilenceHours) || 72);
  const maxN = Number((cfg && cfg.maxFollowups) || 2);
  const sent = Number(s.followupsSent) || 0;
  if (s.closingSent) return { due: false, kind: null, reason: '收尾已发，不再打扰' };
  if (sent >= maxN) {
    if (!(cfg && cfg.sendClosing)) return { due: false, kind: null, reason: '跟进次数已达上限，收尾开关关闭' };
    // 收尾也要看总静默：停工/重启后静默 30 天的客户不再发收尾
    const h = s.silenceHours;
    if (h === null || h === undefined) return { due: false, kind: null, reason: '无客户消息时间，无法发收尾' };
    const closingMax = max + min;
    if (h < min || h > closingMax) return { due: false, kind: null, reason: '总静默 ' + Math.round(h) + ' 小时不在 ' + min + '–' + closingMax + ' 小时窗口内，不发收尾' };
    const gap = s.silenceSinceFollowupHours;
    if (gap === null || gap === undefined) return { due: false, kind: null, reason: '无上次跟进时间，无法发收尾' };
    if (gap < min) return { due: false, kind: null, reason: '距上次跟进不足 ' + min + ' 小时' };
    return { due: true, kind: 'closing', reason: '跟进 ' + maxN + ' 次无回复，发礼貌收尾' };
  }
  if (sent === 0) {
    const h = s.silenceHours;
    if (h === null || h === undefined) return { due: false, kind: null, reason: '无客户消息时间，无法判断静默' };
    if (h < min) return { due: false, kind: null, reason: '静默不足 ' + min + ' 小时，不催' };
    if (h > max) return { due: false, kind: null, reason: '静默超过 ' + max + ' 小时，不翻旧账' };
    return { due: true, kind: 'followup', reason: '静默 ' + Math.round(h) + ' 小时，第 1 次跟进' };
  }
  const gap = s.silenceSinceFollowupHours;
  if (gap === null || gap === undefined) return { due: false, kind: null, reason: '无上次跟进时间' };
  if (gap < min) return { due: false, kind: null, reason: '距上次跟进不足 ' + min + ' 小时' };
  // 第 2 次跟进也要看总静默：客户最新消息太久远（>72 小时）的不再跟
  const h = s.silenceHours;
  if (h === null || h === undefined) return { due: false, kind: null, reason: '无客户消息时间，无法判断静默' };
  if (h < min || h > max) return { due: false, kind: null, reason: '总静默 ' + Math.round(h) + ' 小时不在 ' + min + '–' + max + ' 小时窗口内，不跟进' };
  return { due: true, kind: 'followup', reason: '距上次跟进 ' + Math.round(gap) + ' 小时，第 ' + (sent + 1) + ' 次跟进' };
}

/**
 * 要目录的新客户转人工原因（只用于 purpose=catalog 且非老客户）。
 * 报了采购量 / 要样品或视频看厂 → 人工接手给适配报价，不再自动追问。
 * 注意：v4 起不再“答了 2 轮就转人工”——客户没给具体需求之前继续一轮一问地挖，
 * 直到判精准或追问到上限（maxQualifyRounds，默认 6 轮）才转人工。
 * 返回原因字符串，不满足返回 null。
 */
function catalogHandoffReason(signals, rounds) {
  const s = signals || {};
  if (s.quantityGiven) return '客户已报采购量，转人工给适配报价';
  if (s.wantsSampleOrTour) return '客户要样品或视频看厂，转人工';
  return null;
}

/** 已挖到的信息摘要：追问到上限转人工时附上，让人工一眼看到客户已给过什么，不丢信息 */
function summarizeDugUp(verdict) {
  const v = verdict || {};
  const s = v.signals || {};
  const bits = [];
  if (s.productSpecific) bits.push('产品已具体');
  if (s.quantityGiven) bits.push('已报采购量');
  if (s.destinationGiven) bits.push('目的国已给');
  if (s.tradeTerms) bits.push('贸易条款已提');
  if (['explicit', 'inferred'].includes(String(s.importExperience || ''))) bits.push('有中国进口经验');
  if (s.buyerRole && s.buyerRole !== 'unknown') bits.push('角色：' + s.buyerRole);
  if (v.purpose && v.purpose !== 'other') bits.push('目的：' + v.purpose);
  if (v.evidence) bits.push('依据：' + String(v.evidence).slice(0, 200));
  return bits.length ? bits.join('；') : '暂无已挖到的具体信息';
}

/**
 * 综合决策。返回 { action, reason }
 * action: 'send' 发送 | 'skip' 静默跳过 | 'hold' 拦截待人工
 */
function chooseDecision(ctx) {
  if (ctx.pinned) return { action: 'skip', reason: '置顶会话，跳过不回' };
  if (ctx.human) return { action: 'skip', reason: '人工已回复，跳过不回' };
  if (ctx.cooling) return { action: 'skip', reason: '冷却窗口内，跳过不回' };
  if (ctx.quota) return { action: 'skip', reason: '今日额度已用尽，跳过不回' };
  if (ctx.sensitive && ctx.sensitive.length) {
    return { action: 'hold', reason: '命中敏感词：' + ctx.sensitive.join('、') };
  }
  return { action: 'send', reason: '通过' };
}

/* ==================== v2.0 资格判定与素材分发 ==================== */

/** 精准度归一化：把 AI 返回的自由文本收敛成三档 high / unknown / low */
function normalizePrecision(raw) {
  const s = String(raw || '').trim().toLowerCase();
  // "not qualified" 含 "qualified" 子串，必须最先排除，否则会被判 high
  if (/not\s+qualified/.test(s)) return 'low';
  // 先排除"不精准"（它同时含"精准"，必须优先判断）
  if (/不精准|不够精准|明显不是|无采购|low|unlikely|unqualified/.test(s)) {
    if (!/未知|unknown|不确定|无法/.test(s)) return 'low';
  }
  if (/高精准|精准|确认|explicit|high|qualified|^yes$/.test(s)) return 'high';
  return 'unknown';
}

function normalizeConfidence(raw) {
  let n = Number(raw);
  if (!Number.isFinite(n)) return 0;
  if (n > 1) n = n / 100;
  return Math.max(0, Math.min(1, n));
}

const RISK_ALIASES = [
  ['complaint', /投诉|质量争议|质量不符|质量差|货不对板|描述不符|破损|缺陷|少发|错发|complain|complaint|quality\s*issue|defect|damaged|wrong\s*(item|product)|not\s*as\s*described|short\s*shipment/],
  ['refund', /退款|退货|返款|refund|\breturns?\s+(?:(?:the|this|these|my|our|your|a|an|some|all|of)\s+)*(?:it|them|items?|goods|orders?|products?|locks?|handles?|money|payment|package|policy|damaged|defective|shipment)\b|chargeback/],
  ['lawyer', /律师|诉讼|法律|lawyer|legal action|lawsuit/],
  ['payment_dispute', /付款争议|拒付|payment\s*dispute/],
  ['identity_risk', /identity_risk|impersonation|fraud|scam|冒名|诈骗|身份矛盾/],
  ['abuse', /辱骂|骚扰|威胁|abuse|harass|threat/],
  ['job_seeker', /求职|找工作|招聘|job\s*seek|resume|cv/],
  ['competitor', /同行|竞争对手|competitor/],
  ['solicitation', /代理|货代|推广|拉客|solicitation|freight forwarder/],
  ['spam', /垃圾|博彩|贷款|spam|casino|loan/],
  ['no_purchase_intent', /没有采购需求|无采购意向|not interested|no purchase intent/],
];

function normalizeRiskFlags(raw) {
  const list = Array.isArray(raw) ? raw : (raw ? String(raw).split(/[,，|;；\s]+/) : []);
  const out = new Set();
  for (const item of list) {
    const s = String(item || '').trim().toLowerCase();
    if (!s) continue;
    for (const [key, re] of RISK_ALIASES) if (re.test(s)) out.add(key);
  }
  return [...out];
}

function hasBlockingRisk(flags) {
  return normalizeRiskFlags(flags).some(x => ['complaint','refund','lawyer','payment_dispute','abuse','identity_risk'].includes(x));
}

function strongSignalCount(signals) {
  const s = signals || {};
  return (s.productSpecific ? 1 : 0) +
    (s.quantityGiven ? 1 : 0) +
    (s.destinationGiven ? 1 : 0) +
    (s.tradeTerms ? 1 : 0) +
    (['explicit', 'inferred'].includes(String(s.importExperience || '')) ? 1 : 0);
}

const PAYMENT_SECURITY_RE = /(?:(?:how|is|are|what|where|who)[\s\S]{0,60}(?:safe|secure|guarantee|protected|platform|b2b)[\s\S]{0,50}(?:payment|pay|transfer|money|deposit)|(?:payment|pay|transfer|deposit)[\s\S]{0,60}(?:safe|secure|guarantee|protected|platform|b2b|担保|安全吗|保障)|(?:pay\s+me\s+(?:in\s+)?(?:naira|cash)|personal\s+account|third[\s-]?party\s+account|付款凭证|收款账户))/i;
const HARD_STOP_RE = /投诉|退款|退货|返款|律师|诉讼|拒付|辱骂|威胁|质量不符|质量差|货不对板|描述不符|破损|缺陷|少发|错发|complain|complaint|refund|\breturns?\s+(?:(?:the|this|these|my|our|your|a|an|some|all|of)\s+)*(?:it|them|items?|goods|orders?|products?|locks?|handles?|money|payment|package|policy|damaged|defective|shipment)\b|chargeback|lawyer|lawsuit|payment\s*dispute|abuse|threat|defect|damaged|wrong\s*(item|product)|not\s*as\s*described|short\s*shipment/i;

/** 客户目的归一化：catalog 画册 / quote 报价 / stock 现货图 / other 其他 */
function normalizePurpose(raw) {
  const s = String(raw || '').toLowerCase();
  if (/画册|目录|catalog|brochure|product\s*list/.test(s)) return 'catalog';
  if (/报价|价格|quote|quotation|price|pricing/.test(s)) return 'quote';
  if (/现货|库存|stock|ready|available|in\s*stock/.test(s)) return 'stock';
  return 'other';
}

/**
 * 资格状态机：根据 AI 判定结果 + 当前追问轮数，决定下一步动作。
 * 返回 { action, status, precision, reason }
 *   action: send_material 发素材 | ask 追问 | unqualified 放弃 | hold 转人工
 *   status: qualified 已精准 | pending 待判定 | done 终结
 */
function decideQualification(verdict, current, cfg, opts) {
  let precision = normalizePrecision(verdict.precision);
  const purpose = normalizePurpose(verdict.purpose);
  const confidence = normalizeConfidence(verdict.confidence);
  const riskFlags = normalizeRiskFlags(verdict.riskFlags);
  const signals = verdict.signals || {};
  const forwarderState = resolveForwarderState(verdict, current, opts);
  const retailState = isRetailOrBelowMoq(verdict, current, opts);
  const priority = retailState.retailOrBelowMoq ? 'low' : forwarderState.priority;
  const lowPriorityReason = retailState.retailOrBelowMoq
    ? retailState.reason
    : forwarderState.lowPriorityReason;
  const fwMeta = {
    priority,
    forwarderWarehouse: forwarderState.forwarderWarehouse,
    lowPriorityReason,
    forwarderAsked: forwarderState.forwarderAsked,
    retailOrBelowMoq: retailState.retailOrBelowMoq,
    orderQuantityPcs: retailState.quantityPcs,
  };
  if (opts?.customerBound) {
    return { action: 'hold', status: 'review', precision, purpose, confidence, riskFlags, ...fwMeta, reason: '已绑定客户，仅人工处理' };
  }
  const rounds = Number((current && current.ask_rounds) || 0);
  const maxRounds = Number((cfg && cfg.maxQualifyRounds) || 6);
  const minHigh = Number((cfg && cfg.minHighConfidence) || 0.82);
  const minLow = Number((cfg && cfg.minLowConfidence) || 0.85);

  // 投诉、退款、律师、付款争议等风险必须人工处理，绝不自动发素材
  if (hasBlockingRisk(riskFlags)) {
    return { action: 'hold', status: 'review', precision, purpose, confidence, riskFlags, ...fwMeta, reason: '命中高风险：' + riskFlags.join('、') + '，转人工' };
  }

  // high 必须有足够置信度，否则按信息不足处理
  const strongCount = strongSignalCount(signals);
  const ruleQualified = String(signals.purchaseIntent || '') === 'clear' &&
    (!!signals.existingCustomer || strongCount >= 3 || (strongCount >= 2 && ['explicit', 'inferred'].includes(String(signals.importExperience || ''))));
  if (precision === 'unknown' && ruleQualified && !hasBlockingRisk(riskFlags)) precision = 'high';
  if (precision === 'high' && confidence < minHigh && !ruleQualified) precision = 'unknown';

  // 无货代仓/回避货代仓降优先级：不得自动升 high/qualified，也不得仅凭此触发 qualified 强提醒转人工
  if (priority === 'low' && precision === 'high') {
    precision = 'unknown';
  }

  // low 只有高置信度且出现明确排除证据时才允许放弃
  if (precision === 'low') {
    const disqualifiers = ['job_seeker','competitor','solicitation','spam','abuse','no_purchase_intent'];
    const canDrop = confidence >= minLow && riskFlags.some(x => disqualifiers.includes(x));
    if (canDrop) {
      return { action: 'unqualified', status: 'done', precision, purpose, confidence, riskFlags, ...fwMeta, reason: '高置信度明确排除：' + riskFlags.join('、') };
    }
    return { action: 'hold', status: 'review', precision, purpose, confidence, riskFlags, ...fwMeta, reason: 'AI 判低精准但缺少明确排除证据或置信度不足，转人工' };
  }
  // 1) 清关/认证文件问询（如 SONCAP / Form M）：强制转人工强提醒，严禁承诺提供
  if (opts?.customerText && isCustomsDocInquiry(opts.customerText)) {
    return { action: 'hold', status: 'review', precision, purpose, confidence, riskFlags, ...fwMeta, notify: true, holdKind: 'document', reason: '客户问询清关/认证文件（如 SONCAP/Form M），强制转人工确认支持情况' };
  }
  // 2) 产品功能/技术参数问询但产品库与知识库无核实数据：强制转人工强提醒，严禁猜测编造
  if (opts?.customerText && typeof opts.businessContext === 'string' && isUnverifiedFeatureInquiry(opts.customerText, opts.businessContext)) {
    return { action: 'hold', status: 'review', precision, purpose, confidence, riskFlags, ...fwMeta, notify: true, holdKind: 'spec', reason: '产品功能/参数无已核实数据，转人工确认不猜测' };
  }
  // 3) 无论目的为何，客户要样品或视频看厂都必须强制转人工并弹强提醒
  if (signals.wantsSampleOrTour) {
    return { action: 'hold', status: 'review', precision, purpose, confidence, riskFlags, ...fwMeta, notify: true, holdKind: 'sample', reason: '客户要样品或视频看厂，转人工' };
  }
  // 4) 询价/报价场景且型号（产品）+ 批发数量（>=MOQ 200 且非 end_user）已齐：强制转人工报价并弹强提醒，不只停留在追问
  if (isQuoteModelQtyReady({ ...verdict, purpose, signals }, opts, current)) {
    return { action: 'hold', status: 'review', precision, purpose, confidence, riskFlags, ...fwMeta, notify: true, holdKind: 'quote', reason: '客户报价需求已含具体型号与数量，转人工核价报价' };
  }
  // 确认精准（high）→ 按目的分发素材（含已判定 high 的客户发送 CATALOGUE）
  if (precision === 'high') {
    return { action: 'send_material', status: 'qualified', precision, purpose, confidence, riskFlags, ...fwMeta, reason: '高置信度，按目的分发素材' };
  }
  // 信息不足 → 追问，但不超过上限（未判 high 绝不直接发目录）
  if (rounds < maxRounds) {
    if (purpose === 'catalog' && priority !== 'low' && !retailState.retailOrBelowMoq) {
      const handoff = catalogHandoffReason(signals, rounds);
      if (handoff) {
        return { action: 'hold', status: 'review', precision, purpose, confidence, riskFlags, ...fwMeta, notify: true, reason: handoff };
      }
    }
    const lowNote = retailState.retailOrBelowMoq
      ? '（零售/低于MOQ200，低优先级筛选）'
      : (priority === 'low' ? '（无货代仓/回避，低优先级）' : '');
    return { action: 'ask', status: 'pending', precision, purpose, confidence, riskFlags, ...fwMeta, ask_rounds: rounds + 1, reason: '信息不足，追问第 ' + (rounds + 1) + ' 轮' + lowNote };
  }
  // 追问到上限仍不明 → 转人工，附上已挖到的信息摘要（不丢信息；这类客户没给具体需求，不弹强通知）
  return { action: 'hold', status: 'review', precision, purpose, confidence, riskFlags, ...fwMeta, reason: '追问 ' + maxRounds + ' 轮仍无法判定，转人工｜已挖到：' + summarizeDugUp(verdict) };
}

/** 已精准客户的状态：后续消息直接发素材，不再重复判定（除非人工在CRM改了置顶） */
function isQualified(current) {
  return !!(current && current.status === 'qualified');
}

/** 解析 AI 返回的 JSON（容错：剥离 ```json 代码块、前后杂字） */
function parseVerdict(text) {
  let s = String(text || '').trim();
  s = s.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const o = JSON.parse(s.slice(start, end + 1));
    if (!o || typeof o !== 'object') return null;
    return o;
  } catch (e) { return null; }
}


// Match the exact automated greeting only during the initial response window.
const welcome = 'Welcome to CAUSTE hardware You can tell me: - Product model/picture you need - Specifications We offer competitive factory price & OEM service. Glad to receive your message.If you need catalog, price list or sample,please follow https://www.facebook.com/caustechina';
function isWelcome(msg, incoming) {
  if (!humanReplied(msg) || msg.kind!=='text' || !incoming) return false;
  const start=parseTs(incoming.ts), end=parseTs(msg.ts);
  return start!==null && end!==null && end>=start && end-start<=120000 &&
    String(msg.text||'').replace(/\u200b/g,'').replace(/\s+/g,' ').trim()===welcome;
}

const URL_TOKEN_RE = /(?:https?:\/\/[^\s<>()[\]"'，。！？；、]+|www\.[^\s<>()[\]"'，。！？；、]+|wa\.me\/[^\s<>()[\]"'，。！？；、]+|(?:\b[\w-]+\.)+(?:com|net|org|vip|cn|io|co|me)(?:\/[^\s<>()[\]"'，。！？；、]*)?)/gi;
const PRICE_TOKEN_RE = /(?:(?:[$€£¥₹]|(?:USD|CNY|RMB|EUR|GBP|AED|SAR|DHS|MAD|BRL|US\$|د\.إ)\s*)\s*(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?)\s*(?:USD|CNY|RMB|EUR|GBP|AED|SAR|DHS|MAD|BRL|dollars?|euros?|元|美元|دولار|[$€£¥₹])|(?:price|cost|prix|precio|preço|单价|价格|السعر)\s*(?:is|of|est|es|为|是|[:=])?\s*(\d+(?:\.\d+)?))/gi;
const PHONE_TOKEN_RE = /(?:\+\s*\d[\d\s().-]{6,}\d|\(0?\d{1,4}\)[\s.-]*\d[\d\s.-]{5,}\d|\b\d[\d\s.-]{7,}\d\b)/g;
const CATALOG_OR_PRICE_FILE_RE = /(?:catalog|catalogue|price[-_\s]?list|pricelist|brochure|目录|画册|价目表|报价单)/i;
const CATALOG_DELIVERY_PATTERNS = [
  /(?:here(?:'s|\s+is|\s+are)|attached(?:\s+is|\s+are)?|enclosed(?:\s+is|\s+are)?|below(?:\s+is|\s+are)?|i(?:'ve|\s+have)?\s+(?:sent|attached|shared)|sending\s+you|please\s+(?:find|check|download|open|view|see))\s+(?:our\s+|the\s+|a\s+)?(?:full\s+|complete\s+|full\s+product\s+|online\s+)?(?:product\s+)?(?:catalog(?:ue)?(?:\s*pdf)?|price\s*list|brochure)/gi,
  /(?:full\s+|complete\s+)?(?:catalog(?:ue)?(?:\s*pdf)?|price\s*list)\s+(?:is\s+)?(?:attached|enclosed|below|sent|ready\s+to\s+download)/gi,
  /(?:download|view|browse|open|check)\s+(?:our|the)\s+(?:full\s+|complete\s+|online\s+)?(?:product\s+)?(?:catalog(?:ue)?|price\s*list|brochure)(?:\s+pdf)?/gi,
  /(?:全目录|完整目录|全部目录|价目表|全部价格表).{0,12}(?:已发|附上|见下|点击|下载|链接)/gi,
  /(?:已发|附上|见下|点击|下载).{0,12}(?:全目录|完整目录|全部目录|价目表|全部价格表)/gi,
];
const NEGATIVE_DELIVERY_PREFIX_RE = /(?:instead\s+of|rather\s+than|before|not|don'?t|do\s+not|won'?t|will\s+not|cannot|can'?t|without|avoid|不发|不要发|暂不发|不直接发)\s*$/i;

const FALLBACK_REPLIES = {
  en: 'Thanks for your message. I have passed your request to our sales specialist, who will reply to you shortly.',
  fr: "Merci pour votre message. J'ai transmis votre demande à notre spécialiste commercial qui vous répondra rapidement.",
  ar: 'شكرًا لرسالتك. لقد قمت بتحويل طلبك إلى مختص المبيعات لدينا وسيتواصل معك قريبًا.',
  es: 'Gracias por su mensaje. He pasado su consulta a nuestro especialista de ventas, quien le responderá en breve.',
  pt: 'Obrigado pela sua mensagem. Encaminhei seu pedido ao nosso especialista de vendas, que responderá em breve.',
  ru: 'Спасибо за ваше сообщение. Я передал ваш запрос нашему специалисту по продажам, он скоро ответит вам.',
  sw: 'Asante kwa ujumbe wako. Nimefikisha ombi lako kwa mtaalamu wetu wa mauzo na atakujibu hivi karibuni.',
};

const HOLD_ACK_REPLIES = {
  default: {
    en: 'Thanks, let me confirm this for you and reply shortly.',
    fr: 'Merci, je vérifie cela pour vous et je vous réponds rapidement.',
    ar: 'شكرًا لك، دعني أؤكد لك هذا وسأرد عليك قريبًا.',
    es: 'Gracias, déjame confirmar esto para ti y te responderé en breve.',
    pt: 'Obrigado, vou confirmar isso para você e responder em breve.',
    ru: 'Спасибо, позвольте мне уточнить это для вас, и я скоро отвечу.',
    sw: 'Asante, naomba nithibitishe hili kwa ajili yako na nitakujibu hivi karibuni.',
  },
  document: {
    en: 'Thanks for asking. Let me confirm the document requirements with our team and reply shortly.',
    fr: 'Merci pour votre question. Je vérifie les exigences documentaires avec notre équipe et je vous réponds rapidement.',
    ar: 'شكرًا لسؤالك. دعني أتحقق من متطلبات المستندات مع فريقنا وسأرد عليك قريبًا.',
    es: 'Gracias por preguntar. Permíteme confirmar los requisitos de documentación con nuestro equipo y te responderé en breve.',
    pt: 'Obrigado por perguntar. Vou confirmar os requisitos de documentação com nossa equipe e responder em breve.',
    ru: 'Спасибо за вопрос. Позвольте мне уточнить требования по документам у нашей команды, и я скоро отвечу.',
    sw: 'Asante kwa kuuliza. Naomba nithibitishe mahitaji ya nyaraka na timu yetu na nitakujibu hivi karibuni.',
  },
  spec: {
    en: 'Thanks for checking. Let me confirm the exact product specifications with our team and reply shortly.',
    fr: 'Merci de vérifier. Je confirme les spécifications exactes du produit avec notre équipe et je vous réponds rapidement.',
    ar: 'شكرًا لاستفسارك. دعني أتحقق من المواصفات الدقيقة للمنتج مع فريقنا وسأرد عليك قريبًا.',
    es: 'Gracias por consultar. Permíteme confirmar las especificaciones exactas del producto con nuestro equipo y te responderé en breve.',
    pt: 'Obrigado por consultar. Vou confirmar as especificações exatas do produto com nossa equipe e responder em breve.',
    ru: 'Спасибо за уточнение. Позвольте мне проверить точные характеристики товара у нашей команды, и я скоро отвечу.',
    sw: 'Asante kwa kuuliza. Naomba nithibitishe vipimo halisi vya bidhaa na timu yetu na nitakujibu hivi karibuni.',
  },
  quote: {
    en: 'Thanks, I have noted your model and quantity. Let me confirm the quotation with our team and reply shortly.',
    fr: "Merci, j'ai bien noté votre modèle et votre quantité. Je confirme le devis avec notre équipe et je vous réponds rapidement.",
    ar: 'شكرًا، لقد سجلت الموديل والكمية. دعني أؤكد عرض السعر مع فريقنا وسأرد عليك قريبًا.',
    es: 'Gracias, he tomado nota del modelo y la cantidad. Permíteme confirmar la cotización con nuestro equipo y te responderé en breve.',
    pt: 'Obrigado, anotei o modelo e a quantidade. Vou confirmar a cotação com nossa equipe e responder em breve.',
    ru: 'Спасибо, я записал модель и количество. Позвольте мне уточнить предложение у нашей команды, и я скоро отвечу.',
    sw: 'Asante, nimechukua modeli na idadi yako. Naomba nithibitishe bei ya ofa na timu yetu na nitakujibu hivi karibuni.',
  },
  sample: {
    en: 'Thanks for asking. Let me confirm the sample arrangement with our team and reply shortly.',
    fr: "Merci pour votre demande. Je vérifie les modalités d'échantillon avec notre équipe et je vous réponds rapidement.",
    ar: 'شكرًا لطلبك. دعني أؤكد ترتيبات العينة مع فريقنا وسأرد عليك قريبًا.',
    es: 'Gracias por preguntar. Permíteme confirmar los detalles de la muestra con nuestro equipo y te responderé en breve.',
    pt: 'Obrigado por perguntar. Vou confirmar os detalhes da amostra com nossa equipe e responder em breve.',
    ru: 'Спасибо за запрос. Позвольте мне уточнить условия по образцам у нашей команды, и я скоро отвечу.',
    sw: 'Asante kwa kuuliza. Naomba nithibitishe utaratibu wa sampuli na timu yetu na nitakujibu hivi karibuni.',
  },
  curated_catalog: {
    en: 'Thanks, I have noted your market positioning and order quantity. Our sales specialist is selecting 3–5 matching models and preparing the quotation for you shortly.',
    fr: "Merci, j'ai bien noté votre positionnement marché et votre quantité. Notre spécialiste commercial vous sélectionne 3 à 5 modèles adaptés avec un devis et vous répond rapidement.",
    ar: 'شكرًا، لقد سجلت توجه السوق والكمية المطلوبة. يقوم مختص المبيعات لدينا باختيار 3 إلى 5 موديلات مناسبة وتجهيز عرض السعر لك قريبًا.',
    es: 'Gracias, he tomado nota de su enfoque de mercado y cantidad. Nuestro especialista de ventas está seleccionando 3 a 5 modelos adecuados y preparando su cotización en breve.',
    pt: 'Obrigado, anotei seu posicionamento de mercado e quantidade. Nosso especialista de vendas está selecionando de 3 a 5 modelos ideais e preparando sua cotação em breve.',
    ru: 'Спасибо, я записал ваше направление рынка и объем заказа. Наш специалист подбирает 3–5 подходящих моделей и скоро пришлет вам предложение.',
    sw: 'Asante, nimechukua mwelekeo wa soko lako na idadi ya oda. Mtaalamu wetu wa mauzo anakuchagulia modeli 3–5 zinazofaa na kukuandalia bei hivi karibuni.',
  },
};

function holdAckReply(language, kind, opts) {
  const key = normalizeReplyLanguage(language).split(/[-_]/)[0];
  const table = HOLD_ACK_REPLIES[kind] || HOLD_ACK_REPLIES.default;
  const base = table[key] || table.en;
  if (opts && opts.includeSpringFestival) {
    return springFestivalNotice(key) + ' ' + base;
  }
  return base;
}

function normalizeUrlToken(u) {
  return String(u || '').trim().toLowerCase()
    .replace(/[.,;:!?)'"\]。，；！？]+$/, '')
    .replace(/^https?:\/\//, '')
    .replace(/\/+$/, '');
}

function isCatalogOrPriceUrl(u) {
  const norm = normalizeUrlToken(u).replace(/^www\./, '');
  if (!norm) return false;
  if (/^foeve\.vip\/(?:catalog|catalogue|downloads|collections|price[-_]?list|pricelist)/i.test(norm)) return true;
  if (/(?:^|\/)(?:catalog(?:ue)?|brochure|price[-_]?list|pricelist|product[-_]?list)(?:$|[/?#._-])/i.test(norm)) return true;
  if (/\/downloads\/.*\.(?:pdf|xlsx?|csv)(?:$|[?#])/i.test(norm)) return true;
  if (/\.(?:pdf|xlsx?|csv)(?:$|[?#])/i.test(norm) && /(?:catalog|catalogue|price|brochure|list)/i.test(norm)) return true;
  return false;
}

function isBlockedCatalogOrPriceFile(filePath) {
  const base = String(filePath || '').split(/[\\/]/).pop() || '';
  return !!base && CATALOG_OR_PRICE_FILE_RE.test(base);
}

function hasCatalogOrPriceDelivery(text) {
  const s = String(text || '').normalize('NFKC');
  for (const re of CATALOG_DELIVERY_PATTERNS) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(s)) !== null) {
      const prefix = s.slice(Math.max(0, m.index - 32), m.index);
      if (NEGATIVE_DELIVERY_PREFIX_RE.test(prefix)) continue;
      return true;
    }
  }
  return false;
}

function detectFallbackLanguage(text, preferredLang) {
  const pref = String(preferredLang || '').trim().toLowerCase();
  if (pref && !/^zh\b/.test(pref) && !/chinese|中文/.test(pref)) {
    const code = pref.split(/[-_]/)[0];
    if (FALLBACK_REPLIES[code]) return code;
  }
  const s = String(text || '');
  if (/[\u0600-\u06FF]/.test(s)) return 'ar';
  if (/[\u0400-\u04FF]/.test(s)) return 'ru';
  if (/\b(?:bonjour|serrure|serrures|catalogue|prix|merci|poign[ée]e)\b/i.test(s)) return 'fr';
  if (/\b(?:hola|cerradura|precio|cat[áa]logo|gracias|manija)\b/i.test(s)) return 'es';
  if (/\b(?:ol[áa]|fechadura|pre[çc]o|obrigado|ma[çc]aneta)\b/i.test(s)) return 'pt';
  if (/\b(?:habari|jambo|kufuli|asante|bei)\b/i.test(s)) return 'sw';
  return 'en';
}

function safeFallbackReply(language) {
  const key = normalizeReplyLanguage(language).split(/[-_]/)[0];
  return FALLBACK_REPLIES[key] || FALLBACK_REPLIES.en;
}

function extractAllowedContext(businessContext) {
  const s = String(businessContext || '').normalize('NFKC');
  const allowedUrls = [...new Set((s.match(URL_TOKEN_RE) || [])
    .map(normalizeUrlToken)
    .filter(u => u && !isCatalogOrPriceUrl(u)))];
  const allowedPrices = [];
  for (const m of s.matchAll(/参考价:(?:[A-Z]{2,4})?\s*(\d+(?:\.\d+)?)/gi)) {
    const n = Number(m[1]);
    if (Number.isFinite(n) && n > 0) allowedPrices.push(n);
  }
  return { allowedUrls, allowedPrices: [...new Set(allowedPrices)] };
}

function normalizePhoneDigits(p) {
  return String(p || '').replace(/\D/g, '');
}

function isAllowedPhone(digits, allowedPhoneDigits) {
  if (!digits || !allowedPhoneDigits.length) return false;
  return allowedPhoneDigits.some(a => a === digits || (a.length > 8 && digits.length >= 10 && a.endsWith(digits)) || (digits.length > 8 && a.length >= 10 && digits.endsWith(a)));
}

function unsafeDraft(text, opts) {
  const s = String(text || '').normalize('NFKC');
  if (hasChinese(s)) return '含中文字符，禁止自动回复发中文';
  const allowedUrlSet = new Set(((opts && opts.allowedUrls) || [])
    .map(normalizeUrlToken)
    .filter(u => u && !isCatalogOrPriceUrl(u)));
  const urls = s.match(URL_TOKEN_RE) || [];
  for (const u of urls) {
    if (isCatalogOrPriceUrl(u)) return '含目录/价目表链接，禁止自动发送';
    if (!allowedUrlSet.has(normalizeUrlToken(u))) return '含外部链接';
  }
  if (hasCatalogOrPriceDelivery(s)) return '含全目录/价目表发送内容，禁止自动发送';
  const allowedPhoneDigits = ((opts && opts.allowedPhones) || []).map(normalizePhoneDigits).filter(d => d.length >= 8);
  const phones = s.match(PHONE_TOKEN_RE) || [];
  for (const p of phones) {
    const digits = p.replace(/\D/g, '');
    if (digits.length < 8) continue;
    // 纯 8 位无分隔符的数字通常是 HS 编码（如 83014000）或型号，不误判为手机号
    if (digits.length === 8 && !/[+()\s.-]/.test(p)) continue;
    if (isAllowedPhone(digits, allowedPhoneDigits)) continue;
    return '含疑似联系电话';
  }
  const allowedPriceSet = new Set(((opts && opts.allowedPrices) || []).map(Number).filter(n => Number.isFinite(n) && n > 0));
  for (const m of s.matchAll(PRICE_TOKEN_RE)) {
    const num = Number(m[1] || m[2] || m[3]);
    if (!allowedPriceSet.has(num)) return '含疑似价格';
  }
  return '';
}
function stockCap(n) { return Math.min(5, Math.max(1, Math.floor(Number(n) || 5))); }
module.exports = {
  isWelcome, unsafeDraft, extractAllowedContext, hasChinese, normalizeReplyLanguage, stockCap,
  FORWARDER_FIRST_ASK_EN, FORWARDER_FIRST_ASK, forwarderFirstAsk, isForwarderFirstAsk,
  hasAskedForwarderQuestion, ensureForwarderFirstAskReply, hasForwarderMention, resolveForwarderState,
  FORWARDER_NONE_RE, FORWARDER_PROVIDED_RE,
  MOQ_MIN_PCS, PCS_PER_CARTON, RETAIL_MOQ_REPLY_EN, RETAIL_MOQ_REPLIES, retailMoqReply,
  RETAIL_MOQ_REITERATE_REPLIES, retailMoqReiterateReply,
  SPRING_FESTIVAL_INQUIRY_RE, SPRING_FESTIVAL_NOTICES, isSpringFestivalInquiry, springFestivalNotice, hasSpringFestivalDates,
  POSITIONING_Q_RE,
  extractOrderQuantityPcs, isEndUserText, isRetailOrBelowMoq, hasAskedRetailMoqQuestion, hasRetailMoqGuidance, hasLegacyMoqAcceptance,
  END_USER_TEXT_RE, WHOLESALE_ROLE_RE, WHOLESALE_BULK_Q_RE,
  isCatalogOrPriceUrl, isBlockedCatalogOrPriceFile, hasCatalogOrPriceDelivery, detectFallbackLanguage, safeFallbackReply,
  HOLD_ACK_REPLIES, holdAckReply, CUSTOMS_DOC_INQUIRY_RE, isCustomsDocInquiry,
  isUnverifiedFeatureInquiry, isQuoteModelQtyReady, hasFalseFingerprintClaim,
  facebookInvitation, shouldCloseOffTopic,
  phoneNumberRegion, hasBlockedQuestion, trimRepeatedGreeting, PAYMENT_SECURITY_RE,
  isPinned, humanReplied, isSensitive, isCoolingDown, quotaExceeded, chooseDecision,
  normalizePrecision, normalizePurpose, normalizeConfidence, normalizeRiskFlags, hasBlockingRisk, strongSignalCount, HARD_STOP_RE, decideQualification, isQualified, parseVerdict,
  parseTs, silenceHours, isRefusal, followupDue, catalogHandoffReason, summarizeDugUp,
};

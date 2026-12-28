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

function hasChinese(text) {
  return /\p{Script=Han}/u.test(String(text || ''));
}

function normalizeReplyLanguage(language) {
  const key = String(language || '').trim().toLowerCase();
  if (!key || /^zh\b/.test(key) || /chinese|中文/.test(key)) return 'en';
  return key.slice(0, 12);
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
const SHIPPING_Q_RE = /\b(?:shipping agent|freight forwarder|warehouse in china|china warehouse|agent in china|transitaire|entrepôt en chine)\b|(?:货代|中国仓库|仓库地址|货代地址)/i;
const QUANTITY_GIVEN_RE = /\b\d[\d,]*\s*(?:sets?|pcs?|pieces?|cartons?|ctns?|boxes?|units?|pairs?)\b|\d+\s*[套箱件个对]/i;

const questionTopics = [
  /\b(?:smart locks?|mechanical locks?|digital locks?|electronic locks?|what (?:type|kind) of (?:door )?locks?|quel type de serrure)\b|(?:智能锁|机械锁|哪种锁|什么类型的锁|أقفال ذكية|أقفال ميكانيكية)/i,
  /\b(?:which city|what city|city are you|city should|city for delivery|quelle ville|dans quelle ville|qu[eé] ciudad)\b|(?:哪个城市|哪座城市|几线城市|أي مدينة|أيّ مدينة)/i,
  QUANTITY_Q_RE,
  /\b(?:imported from china|import from china|import experience|importer de chine|importado de china)\b|(?:中国进口经验|从中国进口过|从中国采购过)/i,
];

function hasBlockedQuestion(text, previousQuestions, opts) {
  const questions = String(text || '').match(/[^.!?\n。！？؟]+[?？؟]/g) || [];
  // 硬拦截：单条回复严禁出现两个及以上问句（一次只问一个问题）
  if (questions.length >= 2) return true;
  const o = opts || {};
  const hasQty = !!o.quantityGiven || (o.customerText ? QUANTITY_GIVEN_RE.test(String(o.customerText)) : false);
  const earlierQuestions = (previousQuestions || []).flatMap(previous => previous.match(/[^.!?\n。！？؟]+[?？؟]/g) || []);
  return questions.some(question => {
    if (/\b(?:what country|which country|what is your country|country are you|quel pays|qu[eé] pa[ií]s)\b|(?:哪个国家|哪国|أي بلد|أي دولة)/i.test(question)) return true;
    // 客户已报数量时禁止再反问采购量（如已说 10000 sets 仍问 how many sets）
    if (hasQty && QUANTITY_Q_RE.test(question)) return true;
    // 客户未提及物流/发货阶段时禁止主动问货代或中国仓库
    if (o.allowShippingQuestion === false && SHIPPING_Q_RE.test(question)) return true;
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
  if (opts?.customerBound) {
    return { action: 'hold', status: 'review', precision, purpose, confidence, riskFlags, reason: '已绑定客户，仅人工处理' };
  }
  const rounds = Number((current && current.ask_rounds) || 0);
  const maxRounds = Number((cfg && cfg.maxQualifyRounds) || 6);
  const minHigh = Number((cfg && cfg.minHighConfidence) || 0.82);
  const minLow = Number((cfg && cfg.minLowConfidence) || 0.85);

  // 投诉、退款、律师、付款争议等风险必须人工处理，绝不自动发素材
  if (hasBlockingRisk(riskFlags)) {
    return { action: 'hold', status: 'review', precision, purpose, confidence, riskFlags, reason: '命中高风险：' + riskFlags.join('、') + '，转人工' };
  }

  // high 必须有足够置信度，否则按信息不足处理
  const strongCount = strongSignalCount(signals);
  const ruleQualified = String(signals.purchaseIntent || '') === 'clear' &&
    (!!signals.existingCustomer || strongCount >= 3 || (strongCount >= 2 && ['explicit', 'inferred'].includes(String(signals.importExperience || ''))));
  if (precision === 'unknown' && ruleQualified && !hasBlockingRisk(riskFlags)) precision = 'high';
  if (precision === 'high' && confidence < minHigh && !ruleQualified) precision = 'unknown';

  // low 只有高置信度且出现明确排除证据时才允许放弃
  if (precision === 'low') {
    const disqualifiers = ['job_seeker','competitor','solicitation','spam','abuse','no_purchase_intent'];
    const canDrop = confidence >= minLow && riskFlags.some(x => disqualifiers.includes(x));
    if (canDrop) {
      return { action: 'unqualified', status: 'done', precision, purpose, confidence, riskFlags, reason: '高置信度明确排除：' + riskFlags.join('、') };
    }
    return { action: 'hold', status: 'review', precision, purpose, confidence, riskFlags, reason: 'AI 判低精准但缺少明确排除证据或置信度不足，转人工' };
  }
  // 无论目的为何，客户要样品或视频看厂都必须强制转人工并弹强提醒
  if (signals.wantsSampleOrTour) {
    return { action: 'hold', status: 'review', precision, purpose, confidence, riskFlags, notify: true, reason: '客户要样品或视频看厂，转人工' };
  }
  // 确认精准（high）→ 按目的分发素材（含已判定 high 的客户发送 CATALOGUE）
  if (precision === 'high') {
    return { action: 'send_material', status: 'qualified', precision, purpose, confidence, riskFlags, reason: '高置信度，按目的分发素材' };
  }
  // 信息不足 → 追问，但不超过上限（未判 high 绝不直接发目录）
  if (rounds < maxRounds) {
    if (purpose === 'catalog') {
      const handoff = catalogHandoffReason(signals, rounds);
      if (handoff) {
        return { action: 'hold', status: 'review', precision, purpose, confidence, riskFlags, notify: true, reason: handoff };
      }
    }
    return { action: 'ask', status: 'pending', precision, purpose, confidence, riskFlags, ask_rounds: rounds + 1, reason: '信息不足，追问第 ' + (rounds + 1) + ' 轮' };
  }
  // 追问到上限仍不明 → 转人工，附上已挖到的信息摘要（不丢信息；这类客户没给具体需求，不弹强通知）
  return { action: 'hold', status: 'review', precision, purpose, confidence, riskFlags, reason: '追问 ' + maxRounds + ' 轮仍无法判定，转人工｜已挖到：' + summarizeDugUp(verdict) };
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
  isCatalogOrPriceUrl, isBlockedCatalogOrPriceFile, hasCatalogOrPriceDelivery, detectFallbackLanguage, safeFallbackReply,
  facebookInvitation, shouldCloseOffTopic,
  phoneNumberRegion, hasBlockedQuestion, trimRepeatedGreeting, PAYMENT_SECURITY_RE,
  isPinned, humanReplied, isSensitive, isCoolingDown, quotaExceeded, chooseDecision,
  normalizePrecision, normalizePurpose, normalizeConfidence, normalizeRiskFlags, hasBlockingRisk, strongSignalCount, HARD_STOP_RE, decideQualification, isQualified, parseVerdict,
  parseTs, silenceHours, isRefusal, followupDue, catalogHandoffReason, summarizeDugUp,
};

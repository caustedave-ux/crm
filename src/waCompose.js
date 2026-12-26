'use strict';
const { tradePhrase } = require('./waTradePhrases');

// 目标语言同时受本机 M2M100 词表和在线服务支持。
const languages = Object.freeze({
  en: '英语', fr: '法语', ar: '阿拉伯语', es: '西班牙语', ru: '俄语', pt: '葡萄牙语',
  sw: '斯瓦希里语', de: '德语', it: '意大利语', tr: '土耳其语', nl: '荷兰语', id: '印尼语',
  ms: '马来语', vi: '越南语', th: '泰语', tl: '菲律宾语', hi: '印地语', bn: '孟加拉语',
  ur: '乌尔都语', fa: '波斯语', he: '希伯来语', pl: '波兰语', ro: '罗马尼亚语',
  uk: '乌克兰语', ja: '日语', ko: '韩语', zh: '中文',
});
const supported = code => Object.hasOwn(languages, code);
// 仅在自动发送时使用默认语言，避免把默认值写成客户实际使用的语言。
const autoTarget = detected => supported(detected) ? detected : 'en';
let detector;
const ready = import('eld/medium').then(({ eld }) => { detector = eld; })
  .catch(() => console.warn('[wa] 语言检测器不可用，无法识别时默认用英语发送'));
const kana = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;
const han = /\p{Script=Han}/u;
const links = /https?:\/\/[^\s，。！？]+|[\w.+-]+@[\w.-]+\.[a-z]+/gi;
// 输入端与客户语言分开判断。短英文答复有明确含义，即使它们不足以推断客户的惯用语言。
function inputLanguage(raw) {
  const body = raw.replace(links, ' ');
  if (kana.test(body)) return '';
  if (han.test(body)) return 'zh';
  if (tradePhrase(raw, 'zh')) return 'en';
  const words = body.slice(0, 1200).replace(/\b[\w./-]*\d[\w./-]*\b/g, ' ')
    .replace(/[^\p{L}\p{M}]+/gu, ' ').toLowerCase().trim();
  if (!words || /^(ok|okay|moq|pcs?|ctns?|usd|eur|kg|mm|cm|pdf|fob|cif|exw|[a-z])$/.test(words)) return '';
  if (/^(yes|no|good|great|sure|fine|welcome|sorry|nice|available|not yet|not available|too expensive|any news|no problem|boxes|cartons|pieces|dollars|hi dear|dear friend|thanks dear)$/.test(words)) return 'en';
  if (/[^\p{Script=Latin}\p{M} ]/u.test(words)) return '';
  if (/\b(please|hello|thanks|you|your|we|would|could|should|will|tomorrow|today|shipped|shipping|need|want)\b/.test(words)) return 'en';
  const language = detect(words);
  if (language) return language === 'en' ? 'en' : '';
  if (/\b(our|price|delivery|quantity|payment|stock|send|ship|confirm|order|cartons?|pieces|boxes|how|where|what|which|when)\b/.test(words)) return 'en';
  return detector?.detect(words).language === 'en' ? 'en' : '';
}

// 极短的问价和问候常常达不到统计检测的最短长度。
const cues = [
  ['sw', /\b(habari|asante|bei gani|naomba bei|shilingi|naitaji|nahitaji|karibu sana)\b/u],
  ['en', /^(hi|hello|hello (dear|sir)|dear sir|thanks|thank you|price|how much|good morning|good afternoon|good evening|send me price|price (please|pls)|can i get more info on this|i need|we need|i want|send me|in stock)$/u],
  ['fr', /^(bonjour|bonsoir|salut|merci|quel prix|le prix|combien|c est combien|quel est le prix)$/u],
  ['es', /^(hola|hola me interesa|gracias|precio|cu[aá]nto cuesta|buenos d[ií]as|buenas tardes)$/u],
  ['pt', /^(olá|obrigad[oa]|bom dia|boa tarde|qual o preço)$/u],
  ['ar', /^(مرحبا|مرحباً|أهلا|اهلا|شكرا|كم السعر|كم سعره|السعر|بكم|السلام عليكم|وعليكم السلام)$/u],
  ['ru', /^(привет|здравствуйте|спасибо|цена|сколько стоит|какая цена|добрый день)$/u],
  ['tr', /^(merhaba|teşekkürler|fiyat ne kadar)$/u],
  ['de', /^(guten tag|danke|wie viel kostet das)$/u],
  ['it', /^(ciao|grazie|buongiorno|quanto costa)$/u],
];

function detect(text) {
  if (kana.test(text)) return 'ja';
  if (/[\p{Script=Hangul}]/u.test(text)) return 'ko';
  if (/\p{Script=Thai}/u.test(text)) return 'th';
  if (/\p{Script=Bengali}/u.test(text)) return 'bn';
  if (/\p{Script=Devanagari}/u.test(text) && /(?:मुझे|आप|कीमत|चाहिए|क्या|कितना|है)/u.test(text)) return 'hi';
  if (/\p{Script=Hebrew}/u.test(text)) return 'he';
  if (han.test(text) && !/[^\p{Script=Han}\p{M} ]/u.test(text) && text.length >= 2) return 'zh';
  for (const [code, pattern] of cues) if (pattern.test(text)) return code;
  const result = detector?.detect(text);
  if (!result) return '';
  const code = result.language;
  if (code === 'ru' && /[ыэъё]/u.test(text)) return code;
  if (code === 'ar' && /(?:السعر|اريد|أريد|من فضلك|ممكن|لديكم|عندكم)/u.test(text)) return code;
  if (!result.isReliable() || !supported(code) || code === 'zh') return '';
  return code;
}

function infer(rows) {
  let greeting = '';
  for (const row of rows) {
    if (row.from_me) continue;
    const raw = String(row.kind === 'audio' ? row.transcription || '' : row.text || '').trim();
    if (!raw || /^\[.*\]$/.test(raw) || raw === '客户点击了 WhatsApp 广告' ||
        (row.kind === 'document' && (!row.media_name || raw === row.media_name))) continue;
    const text = raw.slice(0, 600).replace(links, ' ').replace(/\b[\w./-]*\d[\w./-]*\b/g, ' ')
      .replace(/[^\p{L}\p{M}]+/gu, ' ').toLowerCase().trim();
    if (!text || /^(ok|okay|yes|no|moq|pcs|ctns?|usd|kg|mm|cm|pdf|lol|ha+|[a-z])$/.test(text)) continue;
    const code = detect(text);
    if (code) {
      // 短英文寒暄在其他语种的聊天中也很常见。
      if (/^(hi|hello|hello dear|hello sir|thank you|thanks|ok thanks|ok thank you|thanks dear)$/.test(text)) { greeting = 'en'; continue; }
      return code;
    }
    // 新消息有足够正文但无法可靠识别时，不套用更早的语言。
    if (text.length >= 16) return '';
  }
  return greeting;
}

const scripts = {
  zh: han,
  ar: /\p{Script=Arabic}/u, fa: /\p{Script=Arabic}/u, ur: /\p{Script=Arabic}/u,
  ru: /\p{Script=Cyrillic}/u, uk: /\p{Script=Cyrillic}/u, ja: kana, ko: /\p{Script=Hangul}/u,
  hi: /\p{Script=Devanagari}/u, bn: /\p{Script=Bengali}/u, th: /\p{Script=Thai}/u, he: /\p{Script=Hebrew}/u,
};
function validTranslation(input, output, target) {
  if (!output || input.toLowerCase() === output.toLowerCase() || (target !== 'ja' && target !== 'zh' && han.test(output))) return false;
  const content = output.replace(links, '').replace(/[a-z]+[-_/]?\d[\w/-]*/gi, '');
  if (!(scripts[target] || /\p{Script=Latin}/u).test(content)) return false;
  // 同为拉丁字母的语言无法靠字形区分，只拦截检测器把握较高的明显错译。
  if (!scripts[target] && target !== 'sw') {
    const check = detector?.detect(content);
    if (check?.isReliable() && check.language !== target && supported(check.language)
        && check.getScores()[check.language] > 0.75 && content.length > 15) return false;
  }
  const numbers = text => (text.match(/\d+(?:[.,:/-]\d+)*/g) || []).join('|');
  if (numbers(input) !== numbers(output)) return false;
  const fixed = [...(input.match(links) || []), ...(input.match(/[a-z]+[-_/]?\d[\w/-]*/gi) || [])];
  return fixed.every(item => output.includes(item));
}

// 只在人工点击发送时执行。失败时不返回可用于发送的正文。
async function prepare(text, mode, currentLanguage, translate) {
  if (mode === 'original') return { text };
  const source = inputLanguage(text);
  if (!source) return { text };
  const automatic = mode === 'auto' || mode.startsWith('auto:');
  const target = automatic ? autoTarget(currentLanguage()) : mode;
  if (!supported(target)) return { error: '不支持该发送语言，请重新选择。未发送' };
  // 旧版页面在未识别时提交 auto:，按同样的英语预览校验。
  const preview = mode === 'auto:' ? 'auto:en' : mode;
  if (automatic && preview !== 'auto' && preview !== 'auto:' + target) {
    return { error: '客户语言已变化，请刷新会话或手动选择发送语言。未发送' };
  }
  if (source === target) return { text };
  if (text.length > 4000) return { error: '单次翻译最多 4000 字，请分开发送。未发送' };
  // 已知短句可能同形（例如英语和西语的 No），不走通用模型的同文失败判断。
  const corrected = tradePhrase(text, target);
  if (corrected) return { text: corrected, translated: true, original: source === 'zh' ? text : '' };
  let result;
  try { result = await translate(text, target === 'zh' ? 'zh-CN' : target, source); } catch { /* 保留草稿 */ }
  const output = result?.ok && typeof result.text === 'string' ? result.text.trim() : '';
  if (!validTranslation(text, output, target)) {
    return { error: '翻译失败或译文中的数字、型号等需要核对，未发送。请重试或先翻译草稿' };
  }
  if (automatic && autoTarget(currentLanguage()) !== target) return { error: '翻译期间客户语言已变化，请核对后再发送。未发送' };
  // wa_messages.translated 专供中文显示。英文输入生成的外语消息沿用会话按需翻译。
  return { text: output, translated: true, original: source === 'zh' ? text : '' };
}

module.exports = { ready, languages, supported, infer, autoTarget, prepare };

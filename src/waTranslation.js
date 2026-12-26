'use strict';

const { spawn } = require('node:child_process');
const path = require('node:path');
const readline = require('node:readline');
const units = require('./waTradeUnits.json');
const { supported } = require('./waCompose');
const { tradePhrase } = require('./waTradePhrases');

// 只处理整条都是数量和单位的来信。避免在型号、邮箱或链接中替换子串。
const unitNames = Object.keys(units).join('|');
const quantity = new RegExp('(\\d+(?:[.,-]\\d+)*)[ \\t]*(' + unitNames +
  ')(?:[ \\t]*/[ \\t]*(' + unitNames + '))?(?![\\w-])', 'giu');
function translateQuantities(text) {
  const rest = text.replace(quantity, '');
  if (rest === text || !/^[\s,，.。!！?？؟+×、;；]*$/u.test(rest)) return '';
  return text.replace(quantity, (_, value, unit, per) =>
    (per ? '每' + units[per.toLowerCase()] : '') + value + units[unit.toLowerCase()]);
}

const python = process.env.CRM_TRANSLATE_PYTHON || 'D:\\Codex\\venvs\\wa-translate\\Scripts\\python.exe';
const model = process.env.CRM_TRANSLATE_MODEL || 'D:\\Codex\\models\\wa-m2m100-418m-int8';

// 模型常驻，按行串行请求。超时后销毁这个子进程，避免迟到的译文串到下一条消息。
let worker, idle, current;
function closeWorker() {
  clearTimeout(idle);
  const child = worker;
  worker = null;
  if (child) child.kill();
  if (current) current('');
}
function startWorker() {
  const child = spawn(python, ['-B', '-u', '-X', 'utf8', path.join(__dirname, '../tools/wa-translate.py'), model], {
    windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
  });
  worker = child;
  const failed = () => { if (child === worker) closeWorker(); };
  child.on('error', failed);
  child.stdin.on('error', failed);
  child.on('exit', failed);
  readline.createInterface({ input: child.stdout }).on('line', line => {
    if (child !== worker || !current) return;
    try { current(JSON.parse(line).text); } catch { failed(); }
  });
}
let tail = Promise.resolve();
function localTranslate(text, target, source) {
  const deadline = Date.now() + 30000;
  const job = tail.then(() => new Promise(resolve => {
    if (Date.now() >= deadline) return resolve('');
    clearTimeout(idle);
    if (!worker) startWorker();
    const timer = setTimeout(closeWorker, deadline - Date.now());
    current = value => {
      clearTimeout(timer);
      current = null;
      if (worker) idle = setTimeout(closeWorker, 5 * 60000).unref();
      resolve(value);
    };
    worker.stdin.write(JSON.stringify({ text, target, source }) + '\n');
  })).catch(() => { closeWorker(); return ''; });
  tail = job;
  return job;
}

function createTranslator(google, offline = localTranslate, now = Date.now) {
  const cache = new Map();
  const pending = new Map();
  let retryAt = 0;
  let onlineCount = 0;
  async function translate(text, target, source) {
    let out;
    if (retryAt <= now() && onlineCount < 2 && text.length <= 1800) {
      onlineCount++;
      try {
        out = await google(text, target, source);
        if (!out) throw new Error('empty');
        if (source && out.trim().toLowerCase() === text.toLowerCase()) out = '';
      } catch (err) {
        retryAt = Math.max(retryAt, now() + (err.status === 429 ? 300000 : 30000));
      } finally {
        onlineCount--;
      }
    }
    if (out) return { ok: true, text: out, provider: 'google' };
    const local = await offline(text, target, source);
    if (local && !(target === 'zh-CN' && local === text && !/\p{Script=Han}/u.test(text) && /\p{L}/u.test(text))) {
      return { ok: true, text: local, provider: 'offline' };
    }
    return { ok: false, error: '在线翻译受限，本地未能译出，请重试' };
  }
  return function callTranslate(input, target = 'zh-CN', source = '') {
    const text = String(input || '').trim();
    if (!text) return Promise.resolve({ ok: false, error: '没有可翻译的文本' });
    if (text.length > 4000) return Promise.resolve({ ok: false, error: '单次翻译最多 4000 字' });
    if (target !== 'zh-CN' && (!supported(target) || target === 'zh')) {
      return Promise.resolve({ ok: false, error: '不支持的目标语言' });
    }
    if (target === 'zh-CN') {
      const direct = translateQuantities(text);
      if (direct) return Promise.resolve({ ok: true, text: direct, provider: 'offline' });
    }
    // 手动翻译草稿和自动发送使用相同的外贸短句。收件时不推断同形短词的源语言。
    if (target === 'zh-CN' || target !== 'en' || /\p{Script=Han}/u.test(text)) {
      const corrected = tradePhrase(text, target);
      if (corrected) return Promise.resolve({ ok: true, text: corrected, provider: 'offline' });
    }
    const key = source + ':' + target + '\n' + text;
    if (cache.has(key)) return Promise.resolve(cache.get(key));
    if (pending.has(key)) return pending.get(key);
    if (pending.size >= 32) return Promise.resolve({ ok: false, error: '翻译排队中，请稍后重试' });
    const job = translate(text, target, source).then(result => {
      if (result.ok && !(source && result.text === text)) {
        cache.set(key, result);
        if (cache.size > 256) cache.delete(cache.keys().next().value);
      }
      return result;
    }).finally(() => pending.delete(key));
    pending.set(key, job);
    return job;
  };
}

module.exports = { createTranslator, closeWorker };

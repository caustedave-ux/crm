'use strict';

const BASE_URL = 'https://api.deepseek.com';
const MODEL_TTL_MS = 60 * 60 * 1000;
let cached;

function apiKey() {
  return String(require('./db').getSetting('ai_api_key') || '').trim();
}

function status() {
  const key = apiKey();
  return {
    ok: !!key,
    model: key && cached?.key === key && cached.expiresAt > Date.now() ? cached.model : '',
  };
}

async function request(key, path, { body, dispatcher, timeoutMs }) {
  const headers = { Authorization: 'Bearer ' + key };
  if (body) headers['Content-Type'] = 'application/json';
  const resp = await fetch(BASE_URL + path, {
    method: body ? 'POST' : 'GET',
    headers,
    body: body ? JSON.stringify(body) : undefined,
    dispatcher,
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!resp.ok) {
    let message = 'DeepSeek 返回 HTTP ' + resp.status;
    if (resp.status === 401 || resp.status === 403) {
      const action = resp.status === 401 ? '检查并更新 API Key' : '检查 API Key 的权限';
      message += '，请联系管理员在「系统设置 → DeepSeek 设置」' + action + '。';
    } else if (resp.status === 402) {
      message += '，请检查 DeepSeek 账户余额。';
    }
    throw Object.assign(new Error(message), { status: resp.status });
  }
  return resp.json();
}

async function detectModel(key, dispatcher) {
  if (!key) throw new Error('请在「系统设置 → DeepSeek 设置」填写 API Key。');
  if (cached?.key === key && (cached.pending || cached.expiresAt > Date.now())) {
    return cached.pending || cached.model;
  }

  const entry = { key };
  entry.pending = (async () => {
    const data = await request(key, '/models', { dispatcher, timeoutMs: 10000 });
    const model = Array.isArray(data?.data) && data.data
      .find(item => typeof item?.id === 'string' && item.id.trim())?.id.trim();
    if (!model) throw new Error('DeepSeek 未返回可用模型，请检查 API Key 的权限。');
    entry.model = model;
    entry.expiresAt = Date.now() + MODEL_TTL_MS;
    return model;
  })();
  cached = entry;
  try {
    return await entry.pending;
  } finally {
    entry.pending = null;
  }
}

async function chatCompletion(key, options) {
  const { system, user, messages, maxTokens, temperature, json, timeoutMs = 120000, dispatcher } = options;
  const model = await detectModel(key, dispatcher);
  const body = {
    model,
    messages: Array.isArray(messages) && messages.length ? messages : [
      { role: 'system', content: String(system || '') },
      { role: 'user', content: String(user || '').slice(0, 28000) },
    ],
    temperature: typeof temperature === 'number' ? temperature : 0.3,
    stream: false,
    thinking: { type: 'disabled' },
  };
  if (maxTokens) body.max_tokens = maxTokens;
  if (json) body.response_format = { type: 'json_object' };
  let data;
  try {
    data = await request(key, '/chat/completions', { body, dispatcher, timeoutMs });
  } catch (error) {
    if (cached?.key === key && cached.model === model && [401, 403, 404].includes(error.status)) cached = undefined;
    throw error;
  }
  const text = String(data?.choices?.[0]?.message?.content || '').trim();
  return { text, model: data?.model || model };
}

async function verifyKey(key) {
  const { text, model } = await chatCompletion(key, {
    messages: [{ role: 'user', content: 'Reply only with OK.' }],
    temperature: 0, maxTokens: 16, timeoutMs: 10000,
  });
  if (!text) throw new Error('DeepSeek 验证请求未返回内容，请稍后重试。');
  return model;
}

async function chatResult(options) {
  return chatCompletion(apiKey(), options);
}

async function chat(options) {
  return (await chatResult(options)).text;
}

module.exports = { chat, chatResult, chatCompletion, verifyKey, status };

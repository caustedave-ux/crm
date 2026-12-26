'use strict';
// 运行时敏感状态（sessionCookie / resumeAfterId）与静态配置分离，避免被误提交到 Git。
const fs = require('fs');
const path = require('path');

const RUNTIME_KEYS = ['sessionCookie', 'botUserId', 'resumeAfterId'];

function runtimePathOf(configPath) {
  return path.join(path.dirname(configPath), '.runtime.json');
}

function readJsonSafe(file) {
  try {
    if (!fs.existsSync(file)) return {};
    return JSON.parse(fs.readFileSync(file, 'utf8')) || {};
  } catch (e) {
    return {};
  }
}

function loadMergedConfig(configPath) {
  const base = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  const rt = readJsonSafe(runtimePathOf(configPath));
  const merged = { ...base };
  for (const k of RUNTIME_KEYS) {
    if (rt[k] !== undefined && rt[k] !== '') merged[k] = rt[k];
  }
  return merged;
}

function saveSplitConfig(configPath, fullConfig) {
  const rtPath = runtimePathOf(configPath);
  const rt = readJsonSafe(rtPath);
  const clean = { ...fullConfig };
  for (const k of RUNTIME_KEYS) {
    if (fullConfig[k] !== undefined) rt[k] = fullConfig[k];
  }
  // config.json 不保存真实 sessionCookie 和临时 resumeAfterId
  clean.sessionCookie = '';
  delete clean.resumeAfterId;
  fs.writeFileSync(rtPath, JSON.stringify(rt, null, 2), 'utf8');
  fs.writeFileSync(configPath, JSON.stringify(clean, null, 2), 'utf8');
}

module.exports = { runtimePathOf, loadMergedConfig, saveSplitConfig };

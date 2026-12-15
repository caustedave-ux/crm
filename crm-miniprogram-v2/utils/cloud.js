// ============ 标准微信云开发初始化 ============
const config = require('./config');

let inited = false;

function initCloud() {
  if (!wx.cloud) {
    console.warn('[cloud] 当前基础库不支持 wx.cloud，请确认已开通云开发');
    return false;
  }
  if (!config.CLOUD_ENV) {
    console.warn('[cloud] CLOUD_ENV 未配置，使用 MOCK 演示数据');
    return false;
  }
  if (inited) return true;
  try {
    wx.cloud.init({ env: config.CLOUD_ENV, traceUser: true });
    inited = true;
    return true;
  } catch (e) {
    console.error('[cloud] 初始化失败', e);
    return false;
  }
}

function db() {
  return wx.cloud.database();
}

module.exports = { initCloud, db };

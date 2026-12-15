// ============ 全局配置 ============
// 公开仓库里只有占位符。真实云环境 ID 放在 config.local.js（已 gitignore），
// 本地开发时自动合并；别人 clone 后没有该文件，走占位符，连不上真实环境——这正是我们要的。

// 默认（公开）配置：不含任何真实环境信息
const DEFAULTS = {
  CLOUD_ENV: '',      // 占位符：真实值在 config.local.js
  USE_MOCK: true,     // 无本地配置时默认演示模式，安全
  PAGE_SIZE: 20,
};

// 合并本地私密配置（存在则覆盖，不存在则用默认值）
let LOCAL = {};
try {
  LOCAL = require('./config.local');
} catch (e) {
  // 没有 config.local.js（如公开仓库 clone）→ 忽略，用默认值
}

module.exports = Object.assign({}, DEFAULTS, LOCAL);

const api = require('../../utils/api');

// 页面 query 里带的是 encodeURIComponent 后的值，微信 reLaunch 不会自动还原，
// 直接显示会变成 %E4%BA%91... 乱码，导致诊断信息失去可读性。
function decode(v) {
  if (v === undefined || v === null || v === '') return '';
  try { return decodeURIComponent(String(v)); } catch (e) { return String(v); }
}

// 把底层错误码翻译成用户能看懂的原因 + 处理建议。
// 关键：区分「确实没加白名单」与「apiAuth 云函数没部署/调不通」，
// 后者若只提示「联系管理员」会掩盖真正的故障。
function diag(code) {
  if (code === 'NO_PERMISSION') {
    return {
      level: 'auth',
      msg: '身份未在授权名单中',
      tip: '你的 openid 尚未加入 whitelist 集合。请把下方身份标识发给管理员，管理员在云开发控制台 whitelist 集合新增一条记录（_id 与 openid 都填这个值，enabled 不为 false），再点下方按钮重新进入。',
    };
  }
  if (code === 'NETWORK' || code === 'ERROR' || code === 'BAD_ACTION' || code === 'EMPTY_OPENID') {
    return {
      level: 'cloud',
      msg: '云函数连接失败',
      tip: 'apiAuth 云函数未部署、部署失败或当前云环境不可用。请管理员在微信开发者工具「云开发 → 云函数」确认 apiAuth 已「上传并部署：云端安装依赖」，并确认 utils/config.local.js 的 CLOUD_ENV 与当前小程序所属环境一致；部署后重新编译并上传体验版。',
    };
  }
  return {
    level: 'other',
    msg: '暂时无法获取身份标识',
    tip: '请稍后点「重新进入」重试，或在微信开发者工具控制台查看具体报错。',
  };
}

Page({
  data: {
    openid: '',
    openidText: '获取中…',
    loading: false,
    errorCode: '',
    errorMsg: '',
    diagTip: '',
    diagLevel: '',
    cloudBuild: '',
  },

  onLoad(options) {
    const code = decode(options.code);
    const detail = decode(options.detail);
    const openid = decode(options.openid);
    const build = decode(options.build);
    this.setData({ openid, cloudBuild: build });
    // 有 code 就展示诊断指引（即使是 NO_PERMISSION，也给出 whitelist 的具体操作），
    // 有 openid 时再覆盖回身份标识文本，避免显示「获取失败」。
    if (code) this.applyDiag(code, detail);
    if (openid) this.setData({ openidText: openid });

    // 无 openid 参数时主动拿一次（免鉴权 action）。
    // 失败不再静默吞掉，避免身份标识永远卡在「获取中…」。
    if (!openid) {
      api.getMyOpenid()
        .then((r) => {
          if (r && r.openid) {
            this.setData({
              openid: r.openid, openidText: r.openid,
              cloudBuild: r.build || this.data.cloudBuild,
              errorCode: '', errorMsg: '', diagTip: '', diagLevel: '',
            });
          } else {
            this.applyDiag('EMPTY_OPENID');
          }
        })
        .catch((err) => this.applyDiag((err && err.code) || 'NETWORK', err && err.detail));
    }
  },

  applyDiag(code, detail) {
    const d = diag(code);
    const tip = d.tip + (detail ? '\n\n具体原因：' + detail : '');
    this.setData({
      errorCode: code,
      errorMsg: d.msg,
      diagTip: tip,
      diagLevel: d.level,
      openidText: this.data.openid || ('获取失败：' + d.msg),
    });
  },

  // 复制 openid，方便发给管理员加白名单
  copyOpenid() {
    if (!this.data.openid) {
      wx.showToast({ title: '暂无 openid，' + (this.data.errorMsg || '请稍后重试'), icon: 'none' });
      return;
    }
    wx.setClipboardData({
      data: this.data.openid,
      success() { wx.showToast({ title: '已复制', icon: 'success' }); },
    });
  },

  // 管理员已加白名单后，点重试重新鉴权
  retry() {
    const app = getApp();
    const self = this;
    this.setData({ loading: true });
    app.retryAuth()
      .then(() => {
        self.setData({ loading: false });
        wx.showToast({ title: '已授权，正在进入', icon: 'success' });
        setTimeout(() => wx.reLaunch({ url: '/pages/dashboard/dashboard' }), 600);
      })
      .catch((err) => {
        const code = (err && err.code) || 'NETWORK';
        self.applyDiag(code, err && err.detail);
        self.setData({ loading: false });
        const title = code === 'NO_PERMISSION'
          ? '仍未授权，请联系管理员'
          : '云函数连接失败，请检查是否已部署';
        wx.showToast({ title, icon: 'none', duration: 2500 });
      });
  },
});

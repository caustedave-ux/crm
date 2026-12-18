const api = require('../../utils/api');

Page({
  data: {
    loading: true,
    id: null,
    q: null,
    categoryName: '未分类',
    displayImages: [],
  },

  onLoad(options) {
    this.setData({ id: options.id });
    this.loadData(options.id);
  },

  // 编辑页保存后返回刷新详情
  onShow() {
    if (this._loaded && this.data.id) this.loadData(this.data.id);
    this._loaded = true;
  },

  async loadData(id) {
    this.setData({ loading: true });
    try {
      const q = await api.getInquiry(id);
      // 品类名称：从目录反查
      let categoryName = '未分类';
      try {
        const catRes = await api.listCategories();
        const c = (catRes.list || []).filter((x) => Number(x.id) === Number(q.category_id))[0];
        if (c) categoryName = c.name;
      } catch (e) { /* 目录加载失败不影响详情 */ }
      // 图片：优先 images（JSON 数组），兼容历史单图 image
      let images = [];
      try { images = q.images ? (typeof q.images === 'string' ? JSON.parse(q.images) : q.images) : []; } catch (e) { images = []; }
      if (!Array.isArray(images)) images = [];
      if (!images.length && q.image) images = [q.image];
      const urlMap = await api.resolveFileURLs(images);
      const displayImages = images.map((s) => urlMap[s] || s);
      this.setData({ q, categoryName, displayImages, loading: false });
    } catch (err) {
      console.error('[inquiry-detail]', err);
      this.setData({ loading: false });
      wx.showToast({ title: err.message || '加载失败', icon: 'none' });
    }
  },

  onEdit() {
    wx.navigateTo({ url: '/pages/inquiry-edit/inquiry-edit?id=' + this.data.id });
  },

  onPreviewImage(e) {
    wx.previewImage({ current: e.currentTarget.dataset.src, urls: this.data.displayImages });
  },

  async onDelete() {
    if (!this.data.id) return;
    const ok = await new Promise((resolve) => wx.showModal({
      title: '删除询价单',
      content: '确定删除这张询价单？删除后不可恢复。',
      confirmColor: '#ef4444',
      success: (r) => resolve(!!r.confirm),
      fail: () => resolve(false),
    }));
    if (!ok) return;
    try {
      await api.deleteInquiry(this.data.id);
      wx.showToast({ title: '已删除', icon: 'success' });
      setTimeout(() => wx.navigateBack(), 500);
    } catch (err) {
      wx.showToast({ title: err.message || '删除失败', icon: 'none' });
    }
  },

  // 复制询价清单文本（便于导出给客户/工厂）
  onCopySummary() {
    const q = this.data.q;
    if (!q) return;
    const lines = [];
    lines.push('询价单 ' + (q.inquiry_no || ''));
    lines.push('工厂：' + (q.factory || ''));
    if (q.contact) lines.push('联系人：' + q.contact);
    lines.push('品类：' + this.data.categoryName + (q.export_country ? '　出口国家：' + q.export_country : ''));
    if (q.lead_time) lines.push('交期：' + q.lead_time + (q.currency ? '　币种：' + q.currency : ''));
    lines.push('—— 询价产品 ——');
    (q.items || []).forEach((it, i) => {
      lines.push((i + 1) + '. ' + (it.name || '')
        + '  单价 ' + (it.price || 0) + (q.currency ? ' ' + q.currency : '')
        + '  装箱数 ' + (it.packing_qty || 0)
        + (it.note ? '  备注 ' + it.note : ''));
    });
    lines.push('装箱合计：' + (q.packingTotalText || q.packingTotal || 0)
      + ' · 单价合计：' + (q.amountText || q.amount || 0));
    if (q.remark) lines.push('备注：' + q.remark);
    wx.setClipboardData({
      data: lines.join('\n'),
      success: () => wx.showToast({ title: '清单已复制', icon: 'success' }),
    });
  },
});

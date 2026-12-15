const api = require('../../utils/api');

Page({
  data: {
    loading: true,
    id: null,
    product: null,
    priceText: '',
    stockText: '',
    low: false,
    images: [],
  },

  onLoad(options) {
    this.setData({ id: options.id });
    this.loadData(options.id);
  },

  async loadData(id) {
    this.setData({ loading: true });
    try {
      const p = await api.getProduct(id);
      let images = [];
      try { images = p.images ? JSON.parse(p.images) : []; } catch (e) { images = []; }
      if (!Array.isArray(images)) images = [];
      if (images.length === 0 && p.image) images = [p.image];
      // 真机不解析 cloud:// src，显示与 previewImage 前统一换成 https 临时链接
      const urlMap = await api.resolveFileURLs(images);
      images = images.map((s) => urlMap[s] || s);
      this.setData({
        product: p,
        images,
        priceText: api.money(p.price, p.currency),
        stockText: (Number(p.stock) || 0).toLocaleString('zh-CN'),
        low: Number(p.stock_alert) > 0 && Number(p.stock) <= Number(p.stock_alert),
        loading: false,
      });
    } catch (err) {
      console.error('[product-detail]', err);
      this.setData({ loading: false });
      wx.showToast({ title: err.message || '加载失败', icon: 'none' });
    }
  },

  onEdit() {
    wx.navigateTo({ url: '/pages/product-edit/product-edit?id=' + this.data.id });
  },

  // 编辑页保存返回后重新加载
  onShow() {
    if (this.data.id && this._loaded) this.loadData(this.data.id);
    this._loaded = true;
  },

  onPreviewImage(e) {
    const src = e.currentTarget.dataset.src;
    wx.previewImage({ current: src, urls: this.data.images });
  },

  async onDelete() {
    const name = (this.data.product && this.data.product.name) || '该产品';
    const confirmed = await new Promise((resolve) => {
      wx.showModal({
        title: '确认删除产品',
        content: '确定删除「' + name + '」吗？删除后不可恢复，云存储中的图片不会被清除。',
        confirmText: '删除',
        confirmColor: '#ef4444',
        success: (r) => resolve(!!r.confirm),
        fail: () => resolve(false),
      });
    });
    if (!confirmed) return;
    wx.showLoading({ title: '删除中...' });
    try {
      const res = await api.deleteProduct(this.data.id);
      wx.hideLoading();
      if (res && res.removed === 0) {
        wx.showToast({ title: '产品不存在或已删除', icon: 'none' });
        return;
      }
      wx.showToast({ title: '已删除', icon: 'success' });
      setTimeout(() => wx.navigateBack(), 600);
    } catch (err) {
      wx.hideLoading();
      console.error('[product-detail.delete]', err);
      wx.showToast({ title: err.message || '删除失败', icon: 'none' });
    }
  },
});

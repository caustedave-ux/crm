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
    // 已定未出 / 剩余库存
    reservedText: '',
    remainingText: '',
    overSold: false,
    reservations: [],
    resvShow: false,
    resvId: null,
    resvName: '',
    resvQty: '',
    resvSaving: false,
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
        reservedText: (Number(p.reserved) || 0).toLocaleString('zh-CN'),
        remainingText: (Number(p.remaining) || 0).toLocaleString('zh-CN'),
        low: Number(p.stock_alert) > 0 && Number(p.remaining) <= Number(p.stock_alert),
        overSold: Number(p.remaining) < 0,
        reservations: p.reservations || [],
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

  // ---------------- 客户已定未出明细 ----------------
  onResvAdd() {
    this.setData({ resvShow: true, resvId: null, resvName: '', resvQty: '' });
  },
  onResvEdit(e) {
    const id = Number(e.currentTarget.dataset.id);
    const r = this.data.reservations.filter((x) => Number(x.id) === id)[0];
    if (!r) return;
    this.setData({ resvShow: true, resvId: id, resvName: r.customer_name || '', resvQty: String(r.qty || '') });
  },
  onResvClose() { this.setData({ resvShow: false }); },
  noop() {},
  onResvName(e) { this.setData({ resvName: e.detail.value }); },
  onResvQty(e) { this.setData({ resvQty: e.detail.value }); },

  async onResvSave() {
    const qty = Number(this.data.resvQty);
    if (!qty || qty <= 0) {
      wx.showToast({ title: '请填写有效件数', icon: 'none' });
      return;
    }
    if (this.data.resvSaving) return;
    this.setData({ resvSaving: true });
    try {
      await api.saveReservation({
        product_id: this.data.id,
        id: this.data.resvId || undefined,
        customer_name: String(this.data.resvName || '').trim(),
        qty,
      });
      this.setData({ resvShow: false, resvSaving: false });
      wx.showToast({ title: '已保存', icon: 'success' });
      this.loadData(this.data.id); // 刷新明细与剩余库存
    } catch (err) {
      this.setData({ resvSaving: false });
      console.error('[product-detail.resvSave]', err);
      wx.showToast({ title: err.message || '保存失败', icon: 'none' });
    }
  },

  async onResvDelete(e) {
    const id = Number(e.currentTarget.dataset.id);
    const confirmed = await new Promise((resolve) => {
      wx.showModal({
        title: '删除记录',
        content: '确定删除这条「已定未出」记录吗？',
        confirmText: '删除',
        confirmColor: '#ef4444',
        success: (r) => resolve(!!r.confirm),
        fail: () => resolve(false),
      });
    });
    if (!confirmed) return;
    try {
      await api.deleteReservation(id);
      wx.showToast({ title: '已删除', icon: 'success' });
      this.loadData(this.data.id);
    } catch (err) {
      console.error('[product-detail.resvDelete]', err);
      wx.showToast({ title: err.message || '删除失败', icon: 'none' });
    }
  },
});

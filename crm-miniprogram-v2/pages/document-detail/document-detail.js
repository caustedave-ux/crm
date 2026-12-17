const api = require('../../utils/api');

Page({
  data: {
    loading: true,
    document: null,
    displayImages: [],
    amountText: '',
  },

  onLoad(options) {
    this.loadData(options.id);
  },

  async loadData(id) {
    this.setData({ loading: true });
    try {
      const res = await api.getDocument(id);
      const doc = res.document || {};
      doc.typeName = api.docTypeName(doc.doc_type);
      // 图片：优先 images（JSON 数组），兼容历史单图 image
      let images = [];
      try { images = doc.images ? JSON.parse(doc.images) : []; } catch (e) { images = []; }
      if (!Array.isArray(images)) images = [];
      if (!images.length && doc.image) images = [doc.image];
      const urlMap = await api.resolveFileURLs(images);
      const displayImages = images.map((s) => urlMap[s] || s);
      this.setData({
        document: doc,
        displayImages,
        amountText: api.money(doc.total_amount, doc.currency),
        loading: false,
      });
    } catch (err) {
      console.error('[document-detail]', err);
      this.setData({ loading: false });
      wx.showToast({ title: err.message || '加载失败', icon: 'none' });
    }
  },

  onEdit() {
    wx.navigateTo({ url: '/pages/document-edit/document-edit?id=' + this.data.document.id });
  },

  onPreviewImage(e) {
    wx.previewImage({ current: e.currentTarget.dataset.src, urls: this.data.displayImages });
  },

  async onDelete() {
    const doc = this.data.document || {};
    const label = doc.doc_no || doc.title || '该单据';
    const confirmed = await new Promise((resolve) => {
      wx.showModal({
        title: '确认删除单据',
        content: '确定删除「' + label + '」吗？\n单据及其图片记录会一并删除，不可恢复。客户与产品资料不受影响。',
        confirmText: '删除',
        confirmColor: '#ef4444',
        success: (r) => resolve(!!r.confirm),
        fail: () => resolve(false),
      });
    });
    if (!confirmed) return;
    wx.showLoading({ title: '删除中...' });
    try {
      const res = await api.deleteDocument(doc.id);
      wx.hideLoading();
      if (res && res.removed === 0) {
        wx.showToast({ title: '单据不存在或已删除', icon: 'none' });
        return;
      }
      wx.showToast({ title: '已删除', icon: 'success' });
      setTimeout(() => wx.navigateBack(), 600);
    } catch (err) {
      wx.hideLoading();
      console.error('[document-detail.delete]', err);
      wx.showToast({ title: err.message || '删除失败', icon: 'none' });
    }
  },
});

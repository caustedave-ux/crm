const api = require('../../utils/api');

Page({
  data: {
    loading: true,
    document: null,
    items: [],
    amountText: '',
  },

  onLoad(options) {
    this.loadData(options.id);
  },

  async loadData(id) {
    this.setData({ loading: true });
    try {
      const res = await api.getDocument(id);
      res.document.typeName = api.docTypeName(res.document.doc_type);
      this.setData({
        document: res.document,
        items: res.items,
        amountText: api.money(res.document.total_amount, res.document.currency),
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

  async onDelete() {
    const doc = this.data.document || {};
    const label = doc.doc_no || doc.title || '该单据';
    const confirmed = await new Promise((resolve) => {
      wx.showModal({
        title: '确认删除单据',
        content: '确定删除「' + label + '」吗？\n单据及其产品明细会一并删除，不可恢复。客户与产品资料不受影响。',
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

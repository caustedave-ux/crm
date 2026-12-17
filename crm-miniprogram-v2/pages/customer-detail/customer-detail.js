const api = require('../../utils/api');

Page({
  data: {
    id: null,
    loading: true,
    customer: null,
    contacts: [],
    activities: [],
    documents: [],
    orderGroups: { pending: [], confirmed: [], shipped: [] },
    imageList: [],      // 原始 fileID 列表（保存用）
    displayImages: [],  // 换链后的显示地址
    uploading: false,
    saving: false,
    tab: 'info', // info | follow | orders
  },

  onLoad(options) {
    this.setData({ id: options.id });
    this.loadData(options.id);
  },

  async loadData(id) {
    this.setData({ loading: true });
    try {
      const res = await api.getCustomer(id);
      const customer = res.customer || {};
      // 客户图片：优先 images（JSON 数组），兼容主系统单图 image
      let images = [];
      try { images = customer.images ? JSON.parse(customer.images) : []; } catch (e) { images = []; }
      if (!Array.isArray(images)) images = [];
      if (images.length === 0 && customer.image) images = [customer.image];
      const urlMap = await api.resolveFileURLs(images);
      const displayImages = images.map((s) => urlMap[s] || s);
      // 订单按状态分三组
      const orderGroups = api.groupDocuments(res.documents || []);
      this.setData({
        customer,
        contacts: res.contacts || [],
        activities: res.activities || [],
        documents: res.documents || [],
        orderGroups,
        imageList: images,
        displayImages,
        loading: false,
      });
    } catch (err) {
      console.error('[customer-detail]', err);
      this.setData({ loading: false });
      wx.showToast({ title: err.message || '加载失败', icon: 'none' });
    }
  },

  onTabTap(e) { this.setData({ tab: e.currentTarget.dataset.tab }); },

  onCall(e) {
    wx.makePhoneCall({ phoneNumber: String(e.currentTarget.dataset.phone).replace(/[^0-9-]/g, '') });
  },

  onEdit() {
    wx.navigateTo({ url: '/pages/customer-edit/customer-edit?id=' + this.data.id });
  },

  async onDelete() {
    const name = (this.data.customer && this.data.customer.company_name) || '该客户';
    const confirmed = await new Promise((resolve) => {
      wx.showModal({
        title: '确认删除客户',
        content: '确定删除「' + name + '」吗？\n客户的联系人与跟进记录会一并删除；订单单据会保留。\n此操作不可恢复，云存储中的图片不会被清除。',
        confirmText: '删除',
        confirmColor: '#ef4444',
        success: (r) => resolve(!!r.confirm),
        fail: () => resolve(false),
      });
    });
    if (!confirmed) return;
    wx.showLoading({ title: '删除中...' });
    try {
      const res = await api.deleteCustomer(this.data.id);
      wx.hideLoading();
      if (res && res.removed === 0) {
        wx.showToast({ title: '客户不存在或已删除', icon: 'none' });
        return;
      }
      wx.showToast({ title: '已删除', icon: 'success' });
      setTimeout(() => wx.navigateBack(), 600);
    } catch (err) {
      wx.hideLoading();
      console.error('[customer-detail.delete]', err);
      wx.showToast({ title: err.message || '删除失败', icon: 'none' });
    }
  },

  onDocTap(e) {
    wx.navigateTo({ url: '/pages/document-detail/document-detail?id=' + e.currentTarget.dataset.id });
  },

  // ---------------- 客户图片 ----------------
  onPreviewImage(e) {
    const src = e.currentTarget.dataset.src;
    wx.previewImage({ current: src, urls: this.data.displayImages });
  },

  async onChooseImage() {
    if (this.data.uploading) return;
    try {
      const choose = await wx.chooseMedia({
        count: 9 - this.data.imageList.length,
        mediaType: ['image'],
        sizeType: ['compressed'],
      });
      const paths = (choose.tempFiles || []).map((f) => f.tempFilePath);
      if (!paths.length) return;
      this.setData({ uploading: true });
      wx.showLoading({ title: '上传中...' });
      const uploaded = [];
      for (let i = 0; i < paths.length; i++) {
        const fileID = await api.uploadImage(paths[i], 'customer-images');
        uploaded.push(fileID);
      }
      wx.hideLoading();
      this.setData({ uploading: false });
      const images = this.data.imageList.concat(uploaded);
      await this.saveImages(images);
    } catch (err) {
      wx.hideLoading();
      this.setData({ uploading: false });
      console.error('[customer-detail.upload]', err);
      wx.showToast({ title: err.message || '上传失败', icon: 'none' });
    }
  },

  async onRemoveImage(e) {
    const idx = Number(e.currentTarget.dataset.index);
    const confirmed = await new Promise((resolve) => {
      wx.showModal({
        title: '删除图片',
        content: '确定删除这张图片吗？云存储文件不会被清除。',
        confirmText: '删除',
        confirmColor: '#ef4444',
        success: (r) => resolve(!!r.confirm),
        fail: () => resolve(false),
      });
    });
    if (!confirmed) return;
    const images = this.data.imageList.slice();
    images.splice(idx, 1);
    await this.saveImages(images);
  },

  // 保存图片列表：⚠️ 云函数 saveCustomer 会按字段白名单 str() 覆盖所有字段，
  // 只传 images 会清空公司名等，所以必须把完整客户字段一起带上。
  async saveImages(images) {
    const c = this.data.customer || {};
    if (this.data.saving) return;
    this.setData({ saving: true });
    wx.showLoading({ title: '保存中...' });
    try {
      await api.saveCustomer({
        id: this.data.id,
        company_name: c.company_name,
        name_en: c.name_en || '',
        country: c.country || '',
        contact_person: c.contact_person || '',
        phone: c.phone || '',
        email: c.email || '',
        status: c.status || '',
        industry: c.industry || '',
        source: c.source || '',
        address: c.address || '',
        website: c.website || '',
        fax: c.fax || '',
        whatsapp: c.whatsapp || '',
        wechat: c.wechat || '',
        notes: c.notes || '',
        images: JSON.stringify(images),
        image: images[0] || '',
      });
      wx.hideLoading();
      this.setData({ saving: false });
      wx.showToast({ title: '已保存', icon: 'success' });
      this.loadData(this.data.id); // 重新换链 + 刷新图片
    } catch (err) {
      wx.hideLoading();
      this.setData({ saving: false });
      console.error('[customer-detail.saveImages]', err);
      wx.showToast({ title: err.message || '保存失败', icon: 'none' });
    }
  },

  // 编辑页保存返回后重新加载
  onShow() {
    if (this.data.id && this._loaded) this.loadData(this.data.id);
    this._loaded = true;
  },
});

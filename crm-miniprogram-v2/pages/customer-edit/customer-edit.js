const api = require('../../utils/api');

const STATUS_OPTIONS = api.CUSTOMER_STATUS;

Page({
  data: {
    id: null,
    isEdit: false,
    loading: false,
    saving: false,
    form: {
      company_name: '', name_en: '', country: '', contact_person: '',
      phone: '', email: '', status: '', industry: '', source: '', notes: '',
    },
    statusOptions: STATUS_OPTIONS,
    statusIndex: -1,
  },

  onLoad(options) {
    const id = options.id ? Number(options.id) : null;
    if (id) {
      this.setData({ id, isEdit: true });
      wx.setNavigationBarTitle({ title: '编辑客户' });
      this.loadCustomer(id);
    } else {
      wx.setNavigationBarTitle({ title: '新增客户' });
      // 新增默认状态选第一项
      this.setData({
        'form.status': STATUS_OPTIONS[0],
        statusIndex: 0,
      });
    }
  },

  async loadCustomer(id) {
    this.setData({ loading: true });
    try {
      const res = await api.getCustomer(id);
      const c = res.customer || {};
      const form = {};
      Object.keys(this.data.form).forEach((k) => { form[k] = c[k] === undefined || c[k] === null ? '' : String(c[k]); });
      const idx = STATUS_OPTIONS.indexOf(form.status);
      this.setData({ form, statusIndex: idx, loading: false });
    } catch (err) {
      console.error('[customer-edit]', err);
      this.setData({ loading: false });
      wx.showToast({ title: err.message || '加载失败', icon: 'none' });
    }
  },

  onInput(e) {
    const key = e.currentTarget.dataset.key;
    this.setData({ ['form.' + key]: e.detail.value });
  },

  onStatusChange(e) {
    const idx = Number(e.detail.value);
    this.setData({ statusIndex: idx, 'form.status': STATUS_OPTIONS[idx] });
  },

  async onSave() {
    const form = Object.assign({}, this.data.form);
    if (!String(form.company_name || '').trim()) {
      wx.showToast({ title: '请填写公司名称', icon: 'none' });
      return;
    }
    if (this.data.saving) return;
    this.setData({ saving: true });
    try {
      const payload = Object.assign({}, form);
      if (this.data.id) payload.id = this.data.id;
      const res = await api.saveCustomer(payload);
      wx.showToast({ title: res.updated ? '已保存' : '已新增', icon: 'success' });
      setTimeout(() => {
        if (this.data.isEdit) {
          wx.navigateBack();
        } else {
          wx.redirectTo({ url: '/pages/customer-detail/customer-detail?id=' + res.id });
        }
      }, 600);
    } catch (err) {
      console.error('[customer-edit.save]', err);
      this.setData({ saving: false });
      wx.showToast({ title: err.message || '保存失败', icon: 'none' });
    }
  },
});

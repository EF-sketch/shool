const api = require('../../api/index');
const { setSession } = require('../../utils/session');

Page({
  data: {
    studentNo: '202425001431',
    password: 'zhijue@123',
    loading: false,
    error: '',
  },

  onInput(e) {
    this.setData({ [e.currentTarget.dataset.field]: e.detail.value, error: '' });
  },

  async submit() {
    const { studentNo, password } = this.data;
    if (!studentNo || !password) {
      this.setData({ error: '请输入学号与密码' });
      return;
    }
    this.setData({ loading: true, error: '' });
    try {
      const res = await api.login(studentNo.trim(), password);
      setSession(res.token, res.user);
      getApp().globalData.user = res.user;
      wx.switchTab({ url: '/pages/slot-search/index' });
    } catch (e) {
      // 后端对「学号不存在」和「密码错误」返回同一句文案，前端不做区分（防枚举）
      this.setData({ error: e.message });
    } finally {
      this.setData({ loading: false });
    }
  },
});

const api = require('../../api/index');
const config = require('../../config');
const { setSession } = require('../../utils/session');

Page({
  data: {
    studentNo: '202425001431',
    password: 'zhijue@123',
    loading: false,
    error: '',
    baseUrl: '',
    baseIsOverride: false,
  },

  // 把当前使用的接口地址显示在页面底部：真机连不上时先看这一行
  // ——若是 127.0.0.1，说明手机上跑的是旧包或 platform 判错；
  //   若是局域网 IP，说明包是新的，问题在网络层（不同 WiFi / 防火墙 / 隔离）
  onLoad() {
    this.refreshBase();
  },

  refreshBase() {
    // 不能只读 globalData：reLaunch 页面不会重跑 App.onLaunch，
    // 缓存里的覆盖值改了以后必须以 config 为准重新解析一次
    const base = config.resolveBase();
    getApp().globalData.baseUrl = base;
    this.setData({
      baseUrl: base,
      baseIsOverride: !!config.getOverride(),
    });
  },

  // 长按「接口地址」：临时换成别的后端（内网穿透隧道 / 组员自己的电脑）。
  // 存在本地缓存里，本机永久生效；清空则回到按运行环境自动选。
  editBaseUrl() {
    const that = this;
    wx.showModal({
      title: '接口地址',
      editable: true,
      placeholderText: 'http://xxx.trycloudflare.com/api',
      content: config.getOverride() || getApp().globalData.baseUrl,
      success(res) {
        if (!res.confirm) return;
        const next = config.setOverride(res.content);
        getApp().globalData.baseUrl = config.resolveBase();
        that.refreshBase();
        wx.showToast({
          title: next ? '已切换' : '已恢复自动',
          icon: 'success',
        });
      },
    });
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

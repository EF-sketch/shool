// 「智约」小程序入口
// 只做三件事：读环境变量、恢复登录态、把 request 统一成 Promise（含错误码透传）
const { getToken, setSession, clearSession } = require('./utils/session');
const config = require('./config');

App({
  globalData: {
    // 后端地址集中在 config.js：开发者工具用 127.0.0.1，真机自动换成局域网 IP
    // （真机上的 127.0.0.1 指向手机自己，直接写死会报「网络异常」）
    baseUrl: config.baseUrl,
    user: null,
    rulecard: null,
  },

  onLaunch() {
    // 地址可能在本次启动前被改过（登录页长按「接口地址」可改），这里重新解析一次
    this.globalData.baseUrl = config.resolveBase();
    const session = getToken();
    if (session && session.user) {
      this.globalData.user = session.user;
      // 只有已登录才去拉规则卡：该接口需要 Bearer token，
      // 未登录时请求会 401，而 401 分支会 reLaunch 到登录页——启动即重定向，体验很怪
      this.loadRulecard();
    }
  },

  // 规则卡参数从后端读，不在小程序里硬编码：
  // 换一张规则卡只改后端配置，小程序不需要发版（答辩参数扰动题）
  loadRulecard() {
    return this.request({ url: '/venues/rulecard' })
      .then((card) => {
        this.globalData.rulecard = card;
        return card;
      })
      .catch(() => null);
  },

  request({ url, method = 'GET', data, auth = true }) {
    const header = { 'content-type': 'application/json' };
    if (auth) {
      const session = getToken();
      if (session && session.token) header.Authorization = `Bearer ${session.token}`;
    }
    return new Promise((resolve, reject) => {
      wx.request({
        url: this.globalData.baseUrl + url,
        method,
        data,
        header,
        success: (res) => {
          if (res.statusCode >= 200 && res.statusCode < 300) {
            resolve(res.data);
            return;
          }
          if (res.statusCode === 401) {
            clearSession();
            wx.reLaunch({ url: '/pages/login/index' });
          }
          // 后端统一返回 { code, message, detail }，这里把 code 挂在 Error 上，
          // 页面就能按 code 分支提示，而不是靠字符串匹配（C-03/C-06/C-10）
          const body = res.data || {};
          const err = new Error(body.message || `请求失败（${res.statusCode}）`);
          err.code = body.code || `HTTP_${res.statusCode}`;
          err.detail = body.detail || null;
          err.status = res.statusCode;
          reject(err);
        },
        fail: (e) => {
          // 把实际请求的地址写进错误里：真机调试连不上时，一眼能看出用的是不是
          // 手机自己那个 127.0.0.1（= 必然失败），省得去猜
          const err = new Error(`连不上后端（${this.globalData.baseUrl}），请确认后端已启动、手机与电脑在同一个 WiFi`);
          err.code = 'NETWORK';
          err.detail = e;
          reject(err);
        },
      });
    });
  },
});

// 「智约」小程序入口
// 只做三件事：读环境变量、恢复登录态、把 request 统一成 Promise（含错误码透传）
const { getToken, setSession, clearSession } = require('./utils/session');

App({
  globalData: {
    // 后端地址：开发者工具里改成 http://127.0.0.1:3000/api；
    // 真机/体验版必须是 https 且域名已在小程序后台备案（作业三）
    baseUrl: 'http://127.0.0.1:3000/api',
    user: null,
    rulecard: null,
  },

  onLaunch() {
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
          const err = new Error('网络异常，请检查后端是否已启动');
          err.code = 'NETWORK';
          err.detail = e;
          reject(err);
        },
      });
    });
  },
});

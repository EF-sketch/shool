// 接口封装：与 docs/api.md 一一对应，页面只调这里，不直接拼 URL
const app = () => getApp();

function call(config) {
  return app().request(config);
}

module.exports = {
  // 认证
  login: (studentNo, password) => call({ url: '/auth/login', method: 'POST', data: { studentNo, password }, auth: false }),
  me: () => call({ url: '/auth/me' }),

  // 场地与空档
  // 注意：这几个接口后端都要求登录（全局 JwtAuthGuard，只有 /auth/login 是 @Public），
  // 所以这里**不能**写 auth: false —— 否则请求不带 Authorization，整页会 401 跳回登录。
  rulecard: () => call({ url: '/venues/rulecard' }),
  venues: (params) => call({ url: '/venues', data: params }),
  availability: (venueId, date) => call({ url: `/venues/${venueId}/availability?date=${date}` }),
  // AI 只做「查什么」的翻译，能不能约仍由后端判定（4.4 节）
  aiSearch: (text) => call({ url: '/ai/search', method: 'POST', data: { text } }),

  // 预约
  createBooking: (body) => call({ url: '/bookings', method: 'POST', data: body }),
  myBookings: (params) => call({ url: '/bookings/mine', data: params }),
  bookingDetail: (id) => call({ url: `/bookings/${id}` }),
  cancelBooking: (id, reason) => call({ url: `/bookings/${id}/cancel`, method: 'POST', data: { reason } }),
  finishBooking: (id) => call({ url: `/bookings/${id}/finish`, method: 'POST' }),

  // 签到
  // code = 6 位签到码或完整预约码；venueCode = 门牌二维码里的场地编号（如 A301）
  checkin: (payload) => call({ url: '/checkin', method: 'POST', data: typeof payload === 'string' ? { code: payload } : payload }),

  // 申诉
  createAppeal: (body) => call({ url: '/appeals', method: 'POST', data: body }),
  myAppeals: () => call({ url: '/appeals/mine' }),

  /**
   * 上传图片（作业三任务 6：对象存储）。
   * 走 wx.uploadFile 的 multipart，字段名必须是 file（后端 FileInterceptor('file')）；
   * uploadFile 不经过 app.request，所以这里自己拼 baseUrl 与 token。
   */
  uploadImage: (filePath) => {
    const g = app();
    const token = require('../utils/session').getToken();
    return new Promise((resolve, reject) => {
      wx.uploadFile({
        url: g.globalData.baseUrl + '/uploads',
        filePath,
        name: 'file',
        header: token ? { Authorization: 'Bearer ' + token } : {},
        success: (res) => {
          let body = {};
          try {
            body = JSON.parse(res.data || '{}');
          } catch (e) {
            body = {};
          }
          if (res.statusCode >= 200 && res.statusCode < 300 && body.url) return resolve(body.url);
          const err = new Error(body.message || '上传失败（HTTP ' + res.statusCode + '）');
          err.code = body.code || 'UPLOAD_FAILED';
          reject(err);
        },
        fail: (e) => {
          const err = new Error(e.errMsg || '上传失败');
          err.code = 'UPLOAD_FAILED';
          reject(err);
        },
      });
    });
  },

  // 信用
  myCredit: () => call({ url: '/stats/credit' }),
};

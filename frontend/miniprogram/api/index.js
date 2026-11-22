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
  rulecard: () => call({ url: '/venues/rulecard', auth: false }),
  venues: (params) => call({ url: '/venues', data: params, auth: false }),
  availability: (venueId, date) => call({ url: `/venues/${venueId}/availability?date=${date}`, auth: false }),
  // AI 只做「查什么」的翻译，能不能约仍由后端判定（4.4 节）
  aiSearch: (text) => call({ url: '/ai/search', method: 'POST', data: { text }, auth: false }),

  // 预约
  createBooking: (body) => call({ url: '/bookings', method: 'POST', data: body }),
  myBookings: (params) => call({ url: '/bookings/mine', data: params }),
  bookingDetail: (id) => call({ url: `/bookings/${id}` }),
  cancelBooking: (id, reason) => call({ url: `/bookings/${id}/cancel`, method: 'POST', data: { reason } }),

  // 签到
  checkin: (code) => call({ url: '/checkin', method: 'POST', data: { code } }),

  // 申诉
  createAppeal: (body) => call({ url: '/appeals', method: 'POST', data: body }),
  myAppeals: () => call({ url: '/appeals/mine' }),

  // 信用
  myCredit: () => call({ url: '/stats/credit' }),
};

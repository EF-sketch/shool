import http from './http';

export const authApi = {
  login: (studentNo, password) => http.post('/auth/login', { studentNo, password }),
  me: () => http.get('/auth/me'),
};

export const venueApi = {
  list: (params) => http.get('/venues', { params }),
  detail: (id) => http.get(`/venues/${id}`),
  rulecard: () => http.get('/venues/rulecard'),
  availability: (id, date) => http.get(`/venues/${id}/availability`, { params: { date } }),
  maintenance: (id, date) => http.get(`/venues/${id}/maintenance`, { params: { date } }),
  createMaintenance: (id, body) => http.post(`/venues/${id}/maintenance`, body),
  setSlot: (id, body) => http.patch(`/venues/${id}/slots`, body),
  create: (body) => http.post('/venues', body),
  // 场地图片：先 POST /uploads 拿 URL，再写回 venues.photo_url（二进制不入库）
  setPhoto: (id, photoUrl) => http.patch(`/venues/${id}/photo`, { photoUrl }),
};

export const uploadApi = {
  /** 上传图片到对象存储，返回 { url, driver, size, mime } */
  image: (file) => {
    const form = new FormData();
    form.append('file', file);
    return http.post('/uploads', form, { headers: { 'Content-Type': 'multipart/form-data' } });
  },
};

export const bookingApi = {
  // 后台列表：按数据范围过滤（场地管理员只看绑定场地），与 mine 的区别见 docs/api.md
  list: (params) => http.get('/bookings', { params }),
  mine: (params) => http.get('/bookings/mine', { params }),
  detail: (id) => http.get(`/bookings/${id}`),
  create: (body) => http.post('/bookings', body),
  cancel: (id, reason) => http.post(`/bookings/${id}/cancel`, { reason }),
  approve: (id) => http.post(`/bookings/${id}/approve`),
  reject: (id, reason) => http.post(`/bookings/${id}/reject`, { reason }),
};

export const checkinApi = {
  submit: (body) => http.post('/checkin', body),
};

export const appealApi = {
  create: (body) => http.post('/appeals', body),
  mine: () => http.get('/appeals/mine'),
  list: (status) => http.get('/appeals', { params: { status } }),
  handle: (id, action, note) => http.patch(`/appeals/${id}`, { action, note }),
};

export const statsApi = {
  overview: () => http.get('/stats/overview'),
  utilization: (params) => http.get('/stats/utilization', { params }),
  noshow: (params) => http.get('/stats/noshow', { params }),
  credit: () => http.get('/stats/credit'),
};

export const userApi = {
  list: (params) => http.get('/users', { params }),
  create: (body) => http.post('/users', body),
  updateRole: (id, body) => http.patch(`/users/${id}/role`, body),
  liftSuspension: (id) => http.post(`/users/${id}/lift-suspension`),
};

export const auditApi = {
  list: (params) => http.get('/audit-logs', { params }),
};

export const systemApi = {
  sweep: (at) => http.post('/system/sweep', null, { params: at ? { at } : {} }),
  health: () => http.get('/health'),
};

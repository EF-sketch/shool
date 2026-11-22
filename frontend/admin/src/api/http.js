import axios from 'axios';
import { ElMessage } from 'element-plus';

/**
 * 统一 HTTP 客户端：
 * 1) token 从 localStorage 取，401 直接踢回登录页（不在页面里逐处判断）
 * 2) 后端错误体是 {code, message, detail}，这里把 code 原样抛给调用方，
 *    页面可以据此做差异化提示（例如 SLOT_CONFLICT 提示「最近可用时段」）
 */
const http = axios.create({
  baseURL: import.meta.env.VITE_API_BASE || '/api',
  timeout: 15000,
});

http.interceptors.request.use((config) => {
  const token = localStorage.getItem('zj_token');
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

http.interceptors.response.use(
  (res) => res.data,
  (error) => {
    const status = error.response?.status;
    const body = error.response?.data || {};
    if (status === 401) {
      localStorage.removeItem('zj_token');
      localStorage.removeItem('zj_user');
      if (!location.hash.includes('/login')) location.hash = '#/login';
    }
    const message = body.message || error.message || '请求失败';
    ElMessage.error(`${body.code ? `[${body.code}] ` : ''}${message}`);
    return Promise.reject(Object.assign(new Error(message), { code: body.code, status, detail: body.detail }));
  },
);

export default http;

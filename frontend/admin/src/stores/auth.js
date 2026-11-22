import { defineStore } from 'pinia';
import { authApi } from '../api';

export const useAuthStore = defineStore('auth', {
  state: () => ({
    token: localStorage.getItem('zj_token') || '',
    user: JSON.parse(localStorage.getItem('zj_user') || 'null'),
  }),
  getters: {
    isLogin: (s) => Boolean(s.token),
    isCollege: (s) => s.user?.role === 'COLLEGE_ADMIN',
    roleLabel: (s) => ({ COLLEGE_ADMIN: '学院管理员', VENUE_ADMIN: '场地管理员', STUDENT: '学生' }[s.user?.role] || '未登录'),
  },
  actions: {
    async login(studentNo, password) {
      const res = await authApi.login(studentNo, password);
      this.token = res.token;
      this.user = res.user;
      localStorage.setItem('zj_token', res.token);
      localStorage.setItem('zj_user', JSON.stringify(res.user));
      return res;
    },
    logout() {
      this.token = '';
      this.user = null;
      localStorage.removeItem('zj_token');
      localStorage.removeItem('zj_user');
    },
  },
});

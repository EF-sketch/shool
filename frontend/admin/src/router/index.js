import { createRouter, createWebHashHistory } from 'vue-router';
import AdminLayout from '../components/AdminLayout.vue';

import Login from '../views/Login.vue';
import VenueSlot from '../views/VenueSlot.vue';
import Approval from '../views/Approval.vue';
import UserRole from '../views/UserRole.vue';
import NoShow from '../views/NoShow.vue';
import Utilization from '../views/Utilization.vue';
import AuditLog from '../views/AuditLog.vue';

// 用 hash 路由：部署到 Nginx 静态目录后刷新不会 404（作业三的验收点之一）
const routes = [
  { path: '/login', component: Login, meta: { public: true } },
  {
    path: '/',
    component: AdminLayout,
    redirect: '/venue-slot',
    children: [
      { path: 'venue-slot', component: VenueSlot, meta: { title: '场地与时段' } },
      { path: 'approval', component: Approval, meta: { title: '预约审批' } },
      { path: 'user-role', component: UserRole, meta: { title: '用户与角色' } },
      { path: 'noshow', component: NoShow, meta: { title: '爽约名单' } },
      { path: 'utilization', component: Utilization, meta: { title: '利用率统计' } },
      { path: 'audit-log', component: AuditLog, meta: { title: '操作日志' } },
    ],
  },
];

const router = createRouter({ history: createWebHashHistory(), routes });

router.beforeEach((to) => {
  const token = localStorage.getItem('zj_token');
  if (!to.meta.public && !token) return '/login';
  if (to.path === '/login' && token) return '/venue-slot';
  return true;
});

export default router;

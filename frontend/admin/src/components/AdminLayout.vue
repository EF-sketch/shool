<template>
  <div class="layout">
    <aside class="side">
      <div class="brand">
        <span class="dot" />
        「智约」· 管理后台
      </div>
      <nav>
        <router-link v-for="m in menus" :key="m.path" :to="m.path" class="menu-item" active-class="on">
          {{ m.title }}
        </router-link>
      </nav>
      <div class="side-foot">
        <div>规则卡：30 分钟 / 最长 2 小时 / 间隔 30 分钟</div>
        <div>7 个自然日 · 20 分钟释放 · 3 次停 14 天</div>
      </div>
    </aside>

    <section class="main">
      <header class="topbar">
        <div class="crumb">
          管理后台
          <span class="sep">/</span>
          <b>{{ route.meta.title || '' }}</b>
        </div>
        <div class="right">
          <el-tag size="small" type="info" effect="plain">{{ today }}</el-tag>
          <span class="who">{{ auth.roleLabel }} · {{ auth.user?.name }}</span>
          <el-button link type="primary" @click="logout">退出</el-button>
        </div>
      </header>
      <div class="content">
        <router-view />
      </div>
    </section>
  </div>
</template>

<script setup>
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useAuthStore } from '../stores/auth';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();

const menus = [
  { path: '/venue-slot', title: '场地与时段' },
  { path: '/approval', title: '预约审批' },
  { path: '/user-role', title: '用户与角色' },
  { path: '/noshow', title: '爽约名单' },
  { path: '/utilization', title: '利用率统计' },
  { path: '/audit-log', title: '操作日志' },
];

const today = computed(() => new Date().toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai' }) + ' 周' + '日一二三四五六'[new Date().getDay()]);

function logout() {
  auth.logout();
  router.push('/login');
}
</script>

<style scoped>
.layout {
  display: flex;
  height: 100vh;
  overflow: hidden;
}
.side {
  width: 208px;
  background: #111c33;
  color: #cbd5e1;
  display: flex;
  flex-direction: column;
  flex-shrink: 0;
}
.brand {
  height: 56px;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 16px;
  color: #fff;
  font-weight: 700;
  border-bottom: 1px solid rgba(255, 255, 255, 0.08);
}
.dot {
  width: 14px;
  height: 14px;
  border: 2px solid #60a5fa;
  border-radius: 4px;
  display: inline-block;
}
nav {
  padding: 10px 0;
  flex: 1;
}
.menu-item {
  display: block;
  padding: 10px 18px;
  color: #cbd5e1;
  text-decoration: none;
  font-size: 14px;
  border-left: 3px solid transparent;
}
.menu-item:hover {
  background: rgba(255, 255, 255, 0.05);
  color: #fff;
}
.menu-item.on {
  background: rgba(37, 99, 235, 0.22);
  border-left-color: #60a5fa;
  color: #fff;
  font-weight: 600;
}
.side-foot {
  padding: 12px 16px;
  font-size: 11px;
  line-height: 1.6;
  color: #64748b;
  border-top: 1px solid rgba(255, 255, 255, 0.08);
}
.main {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.topbar {
  height: 56px;
  background: #fff;
  border-bottom: 1px solid var(--zj-border);
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 20px;
  flex-shrink: 0;
}
.crumb {
  font-size: 14px;
  color: var(--zj-sub);
}
.crumb b {
  color: var(--zj-text);
}
.sep {
  margin: 0 6px;
}
.right {
  display: flex;
  align-items: center;
  gap: 12px;
  font-size: 13px;
}
.who {
  color: var(--zj-text);
}
.content {
  flex: 1;
  overflow: auto;
  padding: 18px 20px 28px;
}
</style>

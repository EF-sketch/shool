<template>
  <div class="login">
    <div class="box">
      <h1>「智约」管理后台</h1>
      <p class="sub">校园共享空间预约平台 · 作业二演示</p>
      <el-form :model="form" label-position="top" @submit.prevent>
        <el-form-item label="学号 / 工号">
          <el-input v-model="form.studentNo" placeholder="2024000001（学院管理员）" />
        </el-form-item>
        <el-form-item label="密码">
          <el-input v-model="form.password" type="password" show-password placeholder="zhijue@123" @keyup.enter="submit" />
        </el-form-item>
        <el-button type="primary" :loading="loading" style="width: 100%" @click="submit">登录</el-button>
      </el-form>
      <div class="tips">
        <div>学院管理员 2024000001 惠老师</div>
        <div>场地管理员 2024000002 陈馆员（A301/A302/B205）</div>
        <div class="muted">密码统一 zhijue@123，由 prisma/seed.ts 初始化</div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { useAuthStore } from '../stores/auth';

const router = useRouter();
const auth = useAuthStore();
const loading = ref(false);
const form = reactive({ studentNo: '2024000001', password: 'zhijue@123' });

async function submit() {
  if (!form.studentNo || !form.password) return;
  loading.value = true;
  try {
    await auth.login(form.studentNo.trim(), form.password);
    ElMessage.success(`欢迎，${auth.user.name}`);
    router.push('/venue-slot');
  } catch (e) {
    // 错误提示由 http 拦截器统一弹出
  } finally {
    loading.value = false;
  }
}
</script>

<style scoped>
.login {
  height: 100vh;
  display: grid;
  place-items: center;
  background: linear-gradient(135deg, #eef4ff, #f7f9fc 60%, #eef7f2);
}
.box {
  width: 380px;
  background: #fff;
  border: 1px solid var(--zj-border);
  border-radius: 14px;
  padding: 28px 30px;
  box-shadow: 0 12px 30px rgba(15, 23, 42, 0.06);
}
h1 {
  font-size: 20px;
  margin: 0 0 4px;
}
.sub {
  color: var(--zj-sub);
  font-size: 13px;
  margin: 0 0 18px;
}
.tips {
  margin-top: 16px;
  font-size: 12px;
  color: var(--zj-sub);
  line-height: 1.7;
}
</style>

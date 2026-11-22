<template>
  <div>
    <div class="grid2">
      <div class="card">
        <div class="card-title">
          <span>角色</span>
          <el-tag size="small" type="info">3 个</el-tag>
        </div>
        <div v-for="r in roles" :key="r.value" class="role-item" :class="{ on: role === r.value }" @click="role = r.value">
          <div class="name">{{ r.label }} <span class="count">{{ r.count }}</span></div>
          <div class="muted">{{ r.scope }}</div>
        </div>
        <el-divider />
        <div class="card-title" style="margin-bottom: 8px">权限边界</div>
        <ul class="rules">
          <li>场地管理员只能管理已绑定场地，跨场地访问返回 403</li>
          <li>手机号按角色脱敏，学生看不到他人手机号</li>
          <li>操作日志任何角色都不可修改、不可删除</li>
          <li>角色变更需二次确认并写操作日志</li>
        </ul>
      </div>

      <div class="card">
        <div class="card-title">
          <span>用户列表</span>
          <el-button size="small" @click="load">刷新</el-button>
        </div>
        <div class="toolbar">
          <el-select v-model="role" placeholder="角色" style="width: 150px" @change="load">
            <el-option label="全部角色" value="" />
            <el-option label="学生" value="STUDENT" />
            <el-option label="场地管理员" value="VENUE_ADMIN" />
            <el-option label="学院管理员" value="COLLEGE_ADMIN" />
          </el-select>
          <el-input v-model="keyword" placeholder="学号 / 姓名" clearable style="width: 220px" @keyup.enter="load" />
          <el-button type="primary" @click="load">查询</el-button>
        </div>
        <el-table :data="rows" size="small" border v-loading="loading">
          <el-table-column prop="name" label="姓名" width="110" />
          <el-table-column prop="studentNo" label="学号" width="140" class-name="mono" />
          <el-table-column label="角色" width="120">
            <template #default="{ row }">
              <el-tag size="small" :type="tagOf(row.role)">{{ labelOf(row.role) }}</el-tag>
            </template>
          </el-table-column>
          <el-table-column label="绑定场地" width="160">
            <template #default="{ row }">{{ row.managedVenues?.join(' / ') || '—' }}</template>
          </el-table-column>
          <el-table-column prop="phoneMasked" label="手机号" width="130" />
          <el-table-column prop="creditScore" label="信用分" width="90" />
          <el-table-column label="账号状态" width="130">
            <template #default="{ row }">
              <el-tag v-if="row.suspendedUntil" size="small" type="danger">停权至 {{ String(row.suspendedUntil).slice(0, 10) }}</el-tag>
              <el-tag v-else size="small" type="success">正常</el-tag>
            </template>
          </el-table-column>
          <el-table-column label="操作" width="200" fixed="right">
            <template #default="{ row }">
              <el-button size="small" @click="openRole(row)">调整角色</el-button>
              <el-button v-if="row.suspendedUntil" size="small" type="warning" @click="lift(row)">解除停权</el-button>
            </template>
          </el-table-column>
        </el-table>
      </div>
    </div>

    <el-dialog v-model="dialog" title="调整角色（需二次确认）" width="420px">
      <div style="line-height: 2">
        <div>用户：<b>{{ editing?.name }}</b>（{{ editing?.studentNo }}）</div>
        <div>当前角色：{{ labelOf(editing?.role) }}</div>
        <div style="margin-top: 8px">
          新角色：
          <el-select v-model="newRole" style="width: 160px">
            <el-option label="学生" value="STUDENT" />
            <el-option label="场地管理员" value="VENUE_ADMIN" />
            <el-option label="学院管理员" value="COLLEGE_ADMIN" />
          </el-select>
        </div>
        <div v-if="newRole === 'VENUE_ADMIN'" style="margin-top: 8px">
          绑定场地 ID（逗号分隔）：<el-input v-model="venueIds" placeholder="如 1,2" style="width: 160px" />
        </div>
      </div>
      <template #footer>
        <el-button @click="dialog = false">取消</el-button>
        <el-button type="primary" @click="submitRole">确认调整</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { userApi } from '../api';

const rows = ref([]);
const all = ref([]);
const role = ref('');
const keyword = ref('');
const loading = ref(false);
const dialog = ref(false);
const editing = ref(null);
const newRole = ref('STUDENT');
const venueIds = ref('');

const roles = computed(() => [
  { value: 'STUDENT', label: '学生', count: all.value.filter((u) => u.role === 'STUDENT').length, scope: '预约 / 签到 / 取消 / 申诉 / 查本人信用' },
  { value: 'VENUE_ADMIN', label: '场地管理员', count: all.value.filter((u) => u.role === 'VENUE_ADMIN').length, scope: '本场地时段 / 审批 / 爽约处理' },
  { value: 'COLLEGE_ADMIN', label: '学院管理员', count: all.value.filter((u) => u.role === 'COLLEGE_ADMIN').length, scope: '账号角色 / 统计口径 / 全院数据' },
]);

function labelOf(r) {
  return { STUDENT: '学生', VENUE_ADMIN: '场地管理员', COLLEGE_ADMIN: '学院管理员' }[r] || r;
}
function tagOf(r) {
  return { STUDENT: 'primary', VENUE_ADMIN: 'warning', COLLEGE_ADMIN: 'danger' }[r] || 'info';
}

async function load() {
  loading.value = true;
  try {
    const params = { pageSize: 100 };
    if (role.value) params.role = role.value;
    if (keyword.value) params.keyword = keyword.value;
    const res = await userApi.list(params);
    rows.value = res.items || res;
    all.value = res.items || res;
  } finally {
    loading.value = false;
  }
}

function openRole(row) {
  editing.value = row;
  newRole.value = row.role;
  venueIds.value = '';
  dialog.value = true;
}

async function submitRole() {
  if (!editing.value || newRole.value === editing.value.role) {
    dialog.value = false;
    return;
  }
  try {
    await ElMessageBox.confirm(`把 ${editing.value.name} 的角色改为「${labelOf(newRole.value)}」？该操作会写操作日志。`, '二次确认', {
      confirmButtonText: '确认调整',
    });
  } catch {
    return;
  }
  const body = { role: newRole.value };
  if (newRole.value === 'VENUE_ADMIN' && venueIds.value.trim()) {
    body.venueIds = venueIds.value.split(',').map((v) => Number(v.trim())).filter(Boolean);
  }
  await userApi.updateRole(editing.value.id, body);
  ElMessage.success('角色已调整');
  dialog.value = false;
  await load();
}

async function lift(row) {
  try {
    await ElMessageBox.confirm(`解除 ${row.name} 的停权？解除后爽约计数归零，再爽约 1 次不会立即停权。`, '解除停权', {
      confirmButtonText: '解除',
    });
  } catch {
    return;
  }
  await userApi.liftSuspension(row.id);
  ElMessage.success('已解除停权');
  await load();
}

onMounted(load);
</script>

<style scoped>
.grid2 {
  display: grid;
  grid-template-columns: 300px 1fr;
  gap: 16px;
  align-items: start;
}
.role-item {
  border: 1px solid var(--zj-border);
  border-radius: 8px;
  padding: 10px 12px;
  margin-bottom: 8px;
  cursor: pointer;
}
.role-item.on {
  border-color: var(--zj-primary);
  background: #f5f9ff;
}
.role-item .name {
  font-weight: 600;
}
.role-item .count {
  color: var(--zj-sub);
  font-weight: 400;
  font-size: 12px;
  margin-left: 4px;
}
.rules {
  margin: 0;
  padding-left: 18px;
  font-size: 13px;
  color: var(--zj-sub);
  line-height: 1.9;
}
</style>

<template>
  <div>
    <div class="card">
      <div class="card-title">
        <span>操作日志（只读 · 保留 180 天 · 不可修改、不可删除）</span>
        <div class="toolbar" style="margin: 0">
          <el-button size="small" @click="load">刷新</el-button>
          <el-button size="small" @click="exportCsv">导出 CSV</el-button>
        </div>
      </div>

      <div class="toolbar">
        <el-date-picker v-model="range" type="daterange" value-format="YYYY-MM-DD" start-placeholder="开始" end-placeholder="结束" style="width: 260px" @change="load" />
        <el-select v-model="action" placeholder="动作：全部" clearable style="width: 170px" @change="load">
          <el-option v-for="a in actions" :key="a" :label="a" :value="a" />
        </el-select>
        <el-input v-model="targetId" placeholder="对象 ID / 关键字" clearable style="width: 200px" @keyup.enter="load" />
        <el-button type="primary" @click="load">查询</el-button>
      </div>

      <el-table :data="rows" size="small" border v-loading="loading">
        <el-table-column label="时间" width="170">
          <template #default="{ row }">{{ fmt(row.createdAt) }}</template>
        </el-table-column>
        <el-table-column prop="actorName" label="操作人" width="110" />
        <el-table-column label="角色" width="120">
          <template #default="{ row }">{{ roleOf(row.actorRole) }}</template>
        </el-table-column>
        <el-table-column prop="action" label="动作" width="140" />
        <el-table-column prop="targetType" label="对象" width="130" />
        <el-table-column prop="summary" label="变更摘要" min-width="320" show-overflow-tooltip />
        <el-table-column prop="ip" label="IP" width="140" class-name="mono" />
        <el-table-column label="结果" width="90">
          <template #default="{ row }">
            <el-tag size="small" :type="row.resultCode >= 400 ? 'danger' : 'success'">{{ row.resultCode }}</el-tag>
          </template>
        </el-table-column>
      </el-table>

      <div class="toolbar" style="margin-top: 10px">
        <span class="muted">共 {{ total }} 条，第 {{ page }} 页</span>
        <el-pagination
          style="margin-left: auto"
          layout="prev, pager, next"
          :total="total"
          :page-size="pageSize"
          :current-page="page"
          @current-change="onPage"
        />
      </div>

      <div class="muted" style="margin-top: 10px">
        写入时机：所有写操作与越权访问；字段含操作人、角色、动作、对象、变更前后值、IP、结果码。
        任何角色都无删除权限，删除接口在服务端直接 404（应用数据库账号无 DELETE 权限，见 TC-23）。
      </div>
    </div>
  </div>
</template>

<script setup>
import { onMounted, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { auditApi } from '../api';

const range = ref([]);
const action = ref('');
const targetId = ref('');
const rows = ref([]);
const total = ref(0);
const page = ref(1);
const pageSize = 20;
const loading = ref(false);

const actions = [
  '登录',
  '登录失败',
  '提交预约',
  '取消预约',
  '签到',
  '审批通过',
  '审批驳回',
  '未签到释放',
  '停权',
  '申诉处理',
  '调整角色',
  '调整开放时段',
  '新增维护窗口',
  '越权访问',
  '导出报表',
];

function fmt(v) {
  return new Date(v).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });
}
function roleOf(r) {
  return { STUDENT: '学生', VENUE_ADMIN: '场地管理员', COLLEGE_ADMIN: '学院管理员', SYSTEM: '定时任务' }[r] || r;
}

async function load() {
  loading.value = true;
  try {
    const params = { page: page.value, pageSize };
    if (range.value?.length === 2) {
      params.from = range.value[0];
      params.to = range.value[1];
    }
    if (action.value) params.action = action.value;
    if (targetId.value) params.targetId = targetId.value;
    const res = await auditApi.list(params);
    rows.value = res.items || [];
    total.value = res.total || rows.value.length;
  } finally {
    loading.value = false;
  }
}

function onPage(p) {
  page.value = p;
  load();
}

function exportCsv() {
  const head = ['时间', '操作人', '角色', '动作', '对象', '摘要', 'IP', '结果码'];
  const lines = rows.value.map((r) => [fmt(r.createdAt), r.actorName, roleOf(r.actorRole), r.action, r.targetType, `"${(r.summary || '').replace(/"/g, '""')}"`, r.ip, r.resultCode].join(','));
  const csv = '\uFEFF' + [head.join(','), ...lines].join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = '操作日志.csv';
  a.click();
  URL.revokeObjectURL(a.href);
  ElMessage.success('已导出当前页；导出行为本身也会写一条日志');
}

onMounted(load);
</script>

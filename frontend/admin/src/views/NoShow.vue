<template>
  <div>
    <div class="kpi-row">
      <div class="kpi">
        <div class="label">30 天内爽约（未消费）</div>
        <div class="value">{{ summary.monthNoshow }}</div>
        <div class="hint">已消费的记录不再计入下次停权</div>
      </div>
      <div class="kpi">
        <div class="label">停权中</div>
        <div class="value">{{ summary.suspended }}</div>
        <div class="hint">到期由定时任务自动解除</div>
      </div>
      <div class="kpi">
        <div class="label">待处理申诉</div>
        <div class="value">{{ summary.appealsPending }}</div>
        <div class="hint">承诺 3 个工作日内处理</div>
      </div>
      <div class="kpi">
        <div class="label">爽约率</div>
        <div class="value">{{ Number(summary.noshowRate || 0).toFixed(1) }}%</div>
        <div class="hint">分母为已结束预约</div>
      </div>
    </div>

    <div class="card">
      <div class="card-title">
        <span>爽约与停权名单</span>
        <div class="toolbar" style="margin: 0">
          <el-button size="small" @click="load">刷新</el-button>
          <el-button size="small" type="warning" :loading="sweeping" @click="sweep">手动执行一次扫描</el-button>
        </div>
      </div>
      <div class="muted" style="margin-bottom: 8px">
        「手动执行」等价于定时任务的 <code>POST /api/system/sweep</code>：把开始后 20 分钟仍未签到的预约置为 NO_SHOW、
        释放时段、信用 −10、爽约次数 +1，达到 3 次即停权 14 天。演示时不必等到整点。
      </div>

      <el-table :data="rows" size="small" border v-loading="loading">
        <el-table-column prop="name" label="姓名" width="100" />
        <el-table-column prop="studentNo" label="学号" width="140" class-name="mono" />
        <el-table-column label="30 天内爽约" width="110">
          <template #default="{ row }">
            <b :style="{ color: row.noshowCount >= 3 ? '#dc2626' : '#0f172a' }">{{ row.noshowCount }}</b>
          </template>
        </el-table-column>
        <el-table-column label="最近爽约" width="200">
          <template #default="{ row }">{{ row.lastNoShowAt ? `${String(row.lastNoShowAt).slice(0, 10)} ${String(row.lastNoShowAt).slice(11, 16)}${row.lastBookingCode ? ' · ' + row.lastBookingCode : ''}` : '—' }}</template>
        </el-table-column>
        <el-table-column label="停权截止" width="130">
          <template #default="{ row }">{{ row.suspendedUntil ? String(row.suspendedUntil).slice(0, 10) : '—' }}</template>
        </el-table-column>
        <el-table-column label="已消费" width="90">
          <template #default="{ row }">{{ row.consumedCount || 0 }}</template>
        </el-table-column>
        <el-table-column prop="creditScore" label="信用分" width="90" />
        <el-table-column label="状态" width="110">
          <template #default="{ row }">
            <el-tag v-if="row.suspendedUntil" size="small" type="danger">停权中</el-tag>
            <el-tag v-else-if="row.noshowCount >= 2" size="small" type="warning">预警</el-tag>
            <el-tag v-else size="small" type="info">关注</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="180" fixed="right">
          <template #default="{ row }">
            <el-button size="small" @click="notify(row)">发送提醒</el-button>
            <el-button v-if="row.suspendedUntil" size="small" type="warning" @click="lift(row)">解除停权</el-button>
          </template>
        </el-table-column>
      </el-table>

      <div class="muted" style="margin-top: 10px">
        判定口径：预约开始后 20 分钟仍未签到 → 置 NO_SHOW 并计 1 次爽约；滚动 30 个自然日内累计 3 次 → 停权 14 天，
        到期由定时任务自动解除。停权生效时把触发本次停权的 3 次爽约标为「已消费」，解除后计数归零，
        避免「到期即再停权」。申诉成立时撤销爽约记录并回滚信用分，操作写入日志，不可删除。
      </div>
    </div>
  </div>
</template>

<script setup>
import { onMounted, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { statsApi, systemApi, userApi } from '../api';

const summary = ref({ monthNoshow: 0, suspended: 0, appealsPending: 0, noshowRate: 0 });
const rows = ref([]);
const loading = ref(false);
const sweeping = ref(false);

async function load() {
  loading.value = true;
  try {
    const [list, ov] = await Promise.all([statsApi.noshow({ days: 30 }), statsApi.overview()]);
    rows.value = list.items || list;
    summary.value = {
      monthNoshow: rows.value.reduce((s, r) => s + (r.noshowCount || 0), 0),
      suspended: rows.value.filter((r) => r.suspendedUntil).length,
      appealsPending: ov.appealsPending,
      noshowRate: ov.noshowRate || 0,
    };
  } finally {
    loading.value = false;
  }
}

async function sweep() {
  sweeping.value = true;
  try {
    const res = await systemApi.sweep();
    ElMessage.success(`扫描完成：置爽约 ${res.noShow || 0} 单，完成 ${res.completed || 0} 单，解除停权 ${res.lifted || 0} 人`);
    await load();
  } finally {
    sweeping.value = false;
  }
}

async function notify(row) {
  await ElMessageBox.alert(`已向 ${row.name} 推送订阅消息（演示环境不真实发送）。真实实现应在「爽约 2 次」时自动提醒，而不是人工点击。`, '已发送提醒');
}

async function lift(row) {
  try {
    await ElMessageBox.confirm(`解除 ${row.name} 的停权？该操作会写日志。`, '解除停权');
  } catch {
    return;
  }
  await userApi.liftSuspension(row.userId);
  ElMessage.success('已解除');
  await load();
}

onMounted(load);
</script>

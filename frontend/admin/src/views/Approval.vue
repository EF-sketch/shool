<template>
  <div>
    <div class="kpi-row">
      <div class="kpi">
        <div class="label">待审批</div>
        <div class="value">{{ overview.pending }}</div>
        <div class="hint">超 24 小时未处理将提醒</div>
      </div>
      <div class="kpi">
        <div class="label">今日通过</div>
        <div class="value">{{ overview.todayApproved }}</div>
        <div class="hint">审批只改状态，不改规则判定</div>
      </div>
      <div class="kpi">
        <div class="label">今日驳回</div>
        <div class="value">{{ overview.todayRejected }}</div>
        <div class="hint">多因事由不明</div>
      </div>
      <div class="kpi">
        <div class="label">申诉待处理</div>
        <div class="value">{{ overview.appealsPending }}</div>
        <div class="hint">承诺 3 个工作日内处理</div>
      </div>
    </div>

    <div class="card">
      <div class="card-title">
        <span>待审批预约</span>
        <div>
          <el-button size="small" @click="load">刷新</el-button>
        </div>
      </div>
      <el-table :data="rows" size="small" border v-loading="loading">
        <el-table-column prop="code" label="预约号" width="170" />
        <el-table-column label="申请人" width="150">
          <template #default="{ row }">{{ row.applicant?.name || '—' }} / {{ row.applicant?.studentNo || '' }}</template>
        </el-table-column>
        <el-table-column label="场地" width="170">
          <template #default="{ row }">{{ row.venueName || '—' }}</template>
        </el-table-column>
        <el-table-column label="时段" width="180">
          <template #default="{ row }">{{ row.date }} {{ row.start }}–{{ row.end }}</template>
        </el-table-column>
        <el-table-column label="时长" width="80">
          <template #default="{ row }">{{ (row.durationMinutes / 60).toFixed(1) }} h</template>
        </el-table-column>
        <el-table-column prop="purpose" label="事由" min-width="120" />
        <el-table-column label="状态" width="100">
          <template #default="{ row }">
            <el-tag size="small" type="warning">{{ row.status }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="160" fixed="right">
          <template #default="{ row }">
            <el-button size="small" type="primary" @click="approve(row)">通过</el-button>
            <el-button size="small" @click="reject(row)">驳回</el-button>
          </template>
        </el-table-column>
      </el-table>
      <div class="muted" style="margin-top: 10px">
        审批不改变规则卡判定：时段冲突、超时长、超窗口在提交时已被拒绝（409 / 400），不会进入待审批队列；
        审批只处理「事由、特殊用途、跨场地活动」等人工判断项，通过即保持 PENDING 并锁定时段。
      </div>
    </div>

    <div class="card" style="margin-top: 14px">
      <div class="card-title">
        <span>待处理申诉</span>
        <el-button size="small" @click="loadAppeals">刷新</el-button>
      </div>
      <el-table :data="appeals" size="small" border>
        <el-table-column prop="id" label="申诉号" width="80" />
        <el-table-column label="预约号" width="170">
          <template #default="{ row }">{{ row.booking?.code }}</template>
        </el-table-column>
        <el-table-column prop="type" label="类型" width="120" />
        <el-table-column prop="description" label="说明" min-width="200" show-overflow-tooltip />
        <el-table-column label="凭证" width="150">
          <template #default="{ row }">
            <div v-if="evidenceList(row).length" class="ev">
              <el-image
                v-for="(u, i) in evidenceList(row)"
                :key="u"
                :src="u"
                :preview-src-list="evidenceList(row)"
                :initial-index="i"
                fit="cover"
                class="ev-img"
              />
            </div>
            <span v-else class="muted-text">无</span>
          </template>
        </el-table-column>
        <el-table-column label="提交时间" width="170">
          <template #default="{ row }">{{ fmt(row.createdAt) }}</template>
        </el-table-column>
        <el-table-column label="操作" width="170" fixed="right">
          <template #default="{ row }">
            <el-button size="small" type="success" @click="handleAppeal(row, 'APPROVE')">成立</el-button>
            <el-button size="small" @click="handleAppeal(row, 'REJECT')">驳回</el-button>
          </template>
        </el-table-column>
      </el-table>
    </div>
  </div>
</template>

<script setup>
import { onMounted, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { appealApi, bookingApi, statsApi } from '../api';

const overview = ref({ pending: 0, todayApproved: 0, todayRejected: 0, appealsPending: 0 });
const rows = ref([]);
const appeals = ref([]);
const loading = ref(false);

function fmt(v) {
  return new Date(v).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' });
}

/**
 * 学生端把凭证上传到对象存储后，evidence 里存的是逗号分隔的 URL（不是二进制）。
 * 这里只做拆分与过滤，真正的图片由浏览器按 URL 去 GET /api/files/... 拉。
 */
function evidenceList(row) {
  const raw = row && row.evidence;
  if (!raw) return [];
  return String(raw)
    .split(',')
    .map((s) => s.trim())
    .filter((s) => /^https?:\/\//i.test(s));
}

async function load() {
  loading.value = true;
  try {
    const [ov, list] = await Promise.all([statsApi.overview(), bookingApi.list({ status: 'PENDING', pageSize: 50 })]);
    overview.value = ov;
    rows.value = list.items || [];
  } finally {
    loading.value = false;
  }
}

async function loadAppeals() {
  appeals.value = await appealApi.list('PENDING');
}

async function approve(row) {
  await bookingApi.approve(row.id);
  ElMessage.success(`已通过 ${row.code}`);
  await load();
}

async function reject(row) {
  try {
    const { value } = await ElMessageBox.prompt('驳回原因会写进日志，请写清依据', `驳回 ${row.code}`, {
      inputPlaceholder: '如：事由不明，请补充活动说明',
      confirmButtonText: '确认驳回',
    });
    await bookingApi.reject(row.id, value || '事由不明');
    ElMessage.success('已驳回并释放时段');
    await load();
  } catch (e) {
    /* 取消 */
  }
}

async function handleAppeal(row, action) {
  try {
    const { value } = await ElMessageBox.prompt(action === 'APPROVE' ? '填写申诉成立的理由（会写日志）' : '填写驳回理由', '处理申诉', {
      inputPlaceholder: action === 'APPROVE' ? '如：门禁记录显示 15:58 已到场' : '如：无门禁记录，证据不足',
    });
    await appealApi.handle(row.id, action, value);
    ElMessage.success(action === 'APPROVE' ? '申诉成立：已撤销爽约、信用 +10、次数 −1' : '已驳回申诉');
    await load();
    await loadAppeals();
  } catch (e) {
    /* 取消 */
  }
}

onMounted(async () => {
  await load();
  await loadAppeals();
});
</script>

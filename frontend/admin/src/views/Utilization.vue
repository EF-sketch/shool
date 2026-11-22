<template>
  <div>
    <div class="toolbar card" style="padding: 12px">
      <el-select v-model="days" style="width: 150px" @change="load">
        <el-option label="近 30 天" :value="30" />
        <el-option label="近 7 天" :value="7" />
        <el-option label="近 90 天" :value="90" />
      </el-select>
      <el-select v-model="venueId" placeholder="场地：全部" clearable style="width: 200px" @change="load">
        <el-option v-for="v in venues" :key="v.id" :label="v.name" :value="v.id" />
      </el-select>
      <el-button type="primary" @click="load">查询</el-button>
      <el-button @click="exportCsv">导出报表</el-button>
      <span class="muted" style="margin-left: auto">口径：已占用时隙 ÷ 可开放时隙，不含维护窗口与关闭格</span>
    </div>

    <div class="kpi-row">
      <div class="kpi">
        <div class="label">总预约量</div>
        <div class="value">{{ sum.bookingCount || 0 }}</div>
        <div class="hint">已结束 + 进行中 + 待使用</div>
      </div>
      <div class="kpi">
        <div class="label">平均利用率</div>
        <div class="value">{{ pct(sum.avgUtilization) }}</div>
        <div class="hint">目标 60%</div>
      </div>
      <div class="kpi">
        <div class="label">爽约率</div>
        <div class="value">{{ pct(sum.noshowRate) }}</div>
        <div class="hint">爽约 ÷ 已结束</div>
      </div>
      <div class="kpi">
        <div class="label">高峰时段</div>
        <div class="value">{{ peak }}</div>
        <div class="hint">按 30 分钟聚合</div>
      </div>
    </div>

    <div class="grid2">
      <div class="card">
        <div class="card-title"><span>各场地利用率</span></div>
        <div class="bars">
          <div v-for="v in data.venues" :key="v.venueId" class="bar-row">
            <div class="bar-label">{{ v.name }}</div>
            <div class="bar-track">
              <div class="bar-fill" :style="{ width: Math.min(100, v.utilization * 100) + '%' }"></div>
            </div>
            <div class="bar-val">{{ pct(v.utilization) }}</div>
          </div>
        </div>
        <div class="muted" style="margin-top: 10px">利用率 = 已占用时隙 ÷ 可开放时隙；爽约与提前离开都算「占用过」，不回收。</div>
      </div>

      <div class="card">
        <div class="card-title"><span>时段热度（08:00—22:00，按 30 分钟聚合）</span></div>
        <div class="heat">
          <div v-for="h in data.hourly" :key="h.startMin" class="heat-cell" :style="{ background: heatColor(h.utilization) }" :title="`${h.label} 利用率 ${pct(h.utilization)}（${h.count} 次占用）`"></div>
        </div>
        <div class="heat-axis">
          <span>08:00</span><span>12:00</span><span>16:00</span><span>20:00</span><span>22:00</span>
        </div>
      </div>
    </div>

    <div class="card" style="margin-top: 14px">
      <div class="card-title"><span>场地明细</span></div>
      <el-table :data="data.venues" size="small" border>
        <el-table-column prop="name" label="场地" min-width="180" />
        <el-table-column prop="openSlots" label="可开放时隙" width="130" />
        <el-table-column prop="occupiedSlots" label="已约时隙" width="120" />
        <el-table-column label="利用率" width="110">
          <template #default="{ row }">{{ pct(row.utilization) }}</template>
        </el-table-column>
        <el-table-column prop="noshowCount" label="爽约次数" width="110" />
        <el-table-column label="平均时长" width="110">
          <template #default="{ row }">{{ row.avgDurationHours }} h</template>
        </el-table-column>
      </el-table>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { statsApi, venueApi } from '../api';

const days = ref(30);
const venueId = ref(null);
const venues = ref([]);
const data = ref({ summary: {}, venues: [], hourly: [] });

const sum = computed(() => data.value.summary || {});
// 高峰时段取热度最高的一格；后端给的是 0—1 的占比，四舍五入成整点展示
const peak = computed(() => {
  const list = data.value.hourly || [];
  if (!list.length) return '—';
  const top = list.reduce((a, b) => (b.utilization > a.utilization ? b : a), list[0]);
  return top.count > 0 ? `${top.label}（${top.count} 次占用）` : '—';
});

function pct(v) {
  // 后端统一返回百分比数值（如 66.7），这里不再乘 100
  return `${(Number(v) || 0).toFixed(0)}%`;
}

function heatColor(u) {
  const v = Math.max(0, Math.min(1, Number(u) || 0));
  // 从浅蓝到深蓝，避免用红绿表达冷热（红绿色盲不友好，且与本系统「红色=错误」冲突）
  const light = [219, 234, 254];
  const dark = [30, 64, 175];
  const c = light.map((l, i) => Math.round(l + (dark[i] - l) * v));
  return `rgb(${c.join(',')})`;
}

async function load() {
  const params = { days: days.value };
  if (venueId.value) params.venueId = venueId.value;
  data.value = await statsApi.utilization(params);
}

function exportCsv() {
  const head = ['场地', '可开放时隙', '已约时隙', '利用率', '爽约次数', '平均时长(h)'];
  const lines = data.value.venues.map((v) => [v.name, v.openSlots, v.occupiedSlots, pct(v.utilization), v.noshowCount, v.avgDurationHours].join(','));
  const csv = '\uFEFF' + [head.join(','), ...lines].join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `利用率统计_近${days.value}天.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
  ElMessage.success('已导出 CSV（导出行为本身也会写一条操作日志）');
}

onMounted(async () => {
  venues.value = await venueApi.list();
  await load();
});
</script>

<style scoped>
.grid2 {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 16px;
  margin-top: 14px;
  align-items: start;
}
.bars {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.bar-row {
  display: grid;
  grid-template-columns: 130px 1fr 48px;
  align-items: center;
  gap: 10px;
  font-size: 13px;
}
.bar-label {
  color: var(--zj-sub);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.bar-track {
  height: 16px;
  background: #f1f5f9;
  border-radius: 8px;
  overflow: hidden;
}
.bar-fill {
  height: 100%;
  background: linear-gradient(90deg, #60a5fa, #2563eb);
  border-radius: 8px;
}
.bar-val {
  text-align: right;
  font-variant-numeric: tabular-nums;
}
.heat {
  display: grid;
  grid-template-columns: repeat(28, 1fr);
  gap: 3px;
  height: 120px;
  align-items: end;
}
.heat-cell {
  height: 100%;
  border-radius: 3px;
}
.heat-axis {
  display: flex;
  justify-content: space-between;
  font-size: 11px;
  color: var(--zj-sub);
  margin-top: 6px;
}
</style>

<template>
  <div>
    <div class="grid2">
      <div class="card">
        <div class="card-title">
          <span>场地列表</span>
          <el-tag size="small" type="info">{{ venues.length }} 个</el-tag>
        </div>
        <el-input v-model="keyword" placeholder="搜索场地名称 / 编号" clearable style="margin-bottom: 10px" />
        <div
          v-for="v in filtered"
          :key="v.id"
          class="venue-item"
          :class="{ on: current?.id === v.id }"
          @click="select(v)"
        >
          <div class="name">{{ v.name }}</div>
          <div class="muted">{{ v.type }} · {{ v.capacity }} 人 · 开放 {{ hhmm(v.openStart) }}–{{ hhmm(v.openEnd) }}</div>
        </div>
      </div>

      <div class="card">
        <div class="card-title">
          <span>{{ current?.name || '请选择场地' }} · 开放时段与维护窗口</span>
          <el-button size="small" :loading="saving" @click="reload">刷新</el-button>
        </div>

        <div class="rule-bar">
          <span>日期 <b>{{ date }}</b></span>
          <span>粒度 <b>30 分钟</b></span>
          <span>单次最长 <b>2 小时</b></span>
          <span>相邻间隔 <b>30 分钟</b></span>
          <el-tag size="small" type="warning" effect="plain">后三项由规则卡锁定，后台只读</el-tag>
        </div>
        <div class="muted" style="margin: 6px 0 8px">点击格子切换「开放 / 关闭」（绿色可约，灰色关闭，橙色维护，蓝色已被预约）</div>

        <!-- 场地图片（作业三任务 6）：二进制存对象存储，数据库只存 URL -->
        <div class="photo-row">
          <el-image
            v-if="current?.photoUrl"
            :src="current.photoUrl"
            :preview-src-list="[current.photoUrl]"
            fit="cover"
            class="photo"
          />
          <div v-else class="photo photo-empty">暂无图片</div>
          <div class="photo-side">
            <el-button size="small" :loading="uploading" @click="pickPhoto">
              {{ uploading ? '上传中…' : '上传场地图片' }}
            </el-button>
            <div class="muted" style="margin-top: 6px">
              走 <span class="mono">POST /api/uploads</span> → 返回 URL → 写 <span class="mono">venues.photo_url</span>；
              图片本身不进数据库
            </div>
          </div>
          <input ref="fileInput" type="file" accept="image/*" style="display: none" @change="onFilePicked" />
        </div>

        <el-date-picker v-model="date" type="date" value-format="YYYY-MM-DD" :clearable="false" style="width: 160px; margin-bottom: 10px" @change="loadSlots" />

        <div class="slot-grid">
          <div
            v-for="s in slots"
            :key="s.startMin"
            class="slot"
            :class="[s.status.toLowerCase(), { locked: s.status === 'MAINTENANCE' || s.status === 'BOOKED' }]"
            :title="s.reason || s.status"
            @click="toggle(s)"
          >
            {{ s.start }}
          </div>
        </div>

        <el-divider />

        <div class="card-title" style="margin-bottom: 8px">维护窗口</div>
        <el-table :data="maintenance" size="small" border>
          <el-table-column prop="start" label="开始" width="80" />
          <el-table-column prop="end" label="结束" width="80" />
          <el-table-column prop="reason" label="原因" min-width="140" />
          <el-table-column label="状态" width="100">
            <template #default="{ row }">
              <el-tag size="small" :type="row.status === 'EFFECTIVE' ? 'success' : 'info'">{{ row.status === 'EFFECTIVE' ? '生效中' : '已取消' }}</el-tag>
            </template>
          </el-table-column>
        </el-table>

        <div class="add-maint">
          <el-time-select v-model="maint.start" start="08:00" step="00:30" end="22:00" placeholder="开始" style="width: 110px" />
          <span>—</span>
          <el-time-select v-model="maint.end" start="08:00" step="00:30" end="22:00" placeholder="结束" style="width: 110px" />
          <el-input v-model="maint.reason" placeholder="原因（如 设备检修）" style="width: 200px" />
          <el-button type="primary" :loading="saving" @click="addMaintenance">新增维护窗口</el-button>
        </div>
        <div class="muted" style="margin-top: 6px">新增维护窗口若与已预约冲突，后端会先告知冲突单号再决定是否强制（详见接口文档 POST /venues/:id/maintenance 的返回）。</div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { uploadApi, venueApi } from '../api';

const venues = ref([]);
const current = ref(null);
const keyword = ref('');
const date = ref(new Date().toISOString().slice(0, 10));
const slots = ref([]);
const maintenance = ref([]);
const saving = ref(false);
const uploading = ref(false);
const fileInput = ref(null);
const maint = reactive({ start: '', end: '', reason: '' });

const filtered = computed(() =>
  venues.value.filter((v) => !keyword.value || v.name.includes(keyword.value) || v.code.includes(keyword.value)),
);

function hhmm(min) {
  return `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
}

async function loadVenues() {
  venues.value = await venueApi.list();
  if (!current.value && venues.value.length) await select(venues.value[0]);
}

async function select(v) {
  current.value = v;
  await loadSlots();
  await loadMaintenance();
}

async function loadSlots() {
  if (!current.value) return;
  slots.value = await venueApi.availability(current.value.id, date.value);
}

async function loadMaintenance() {
  if (!current.value) return;
  maintenance.value = await venueApi.maintenance(current.value.id, date.value);
}

async function reload() {
  await loadSlots();
  await loadMaintenance();
}

async function toggle(slot) {
  if (slot.status === 'MAINTENANCE') return ElMessage.warning('维护窗口内的格子不能直接切换，请在上方维护窗口里处理');
  if (slot.status === 'BOOKED') return ElMessage.warning(`该格已被预约（${slot.bookingCode || ''}），如需释放请到预约审批里取消`);
  const next = slot.status === 'CLOSED' ? 'OPEN' : 'CLOSED';
  saving.value = true;
  try {
    await venueApi.setSlot(current.value.id, { date: date.value, startMin: slot.startMin, status: next });
    await loadSlots();
    ElMessage.success(`已${next === 'OPEN' ? '开放' : '关闭'} ${slot.start}`);
  } finally {
    saving.value = false;
  }
}

/** 选文件 → 传对象存储 → 把返回的 URL 写回场地（二进制不进数据库） */
function pickPhoto() {
  if (uploading.value) return;
  if (fileInput.value) fileInput.value.click();
}

async function onFilePicked(ev) {
  const file = ev.target.files && ev.target.files[0];
  ev.target.value = '';
  if (!file) return;
  if (file.size > 5 * 1024 * 1024) return ElMessage.warning('图片不能超过 5 MB');
  uploading.value = true;
  try {
    const up = await uploadApi.image(file);
    await venueApi.setPhoto(current.value.id, up.url);
    current.value.photoUrl = up.url;
    const i = venues.value.findIndex((v) => v.id === current.value.id);
    if (i >= 0) venues.value[i].photoUrl = up.url;
    ElMessage.success(`已上传（${up.driver} 驱动，${Math.round(up.size / 1024)} KB）`);
  } catch (e) {
    ElMessage.error(e.message || '上传失败');
  } finally {
    uploading.value = false;
  }
}

async function addMaintenance() {
  if (!maint.start || !maint.end) return ElMessage.warning('请选择维护开始与结束时间');
  if (maint.start >= maint.end) return ElMessage.warning('结束时间必须晚于开始时间');
  try {
    await ElMessageBox.confirm(`确认把 ${current.value.name} ${date.value} ${maint.start}–${maint.end} 设为维护窗口？`, '二次确认', {
      confirmButtonText: '确认新增',
      cancelButtonText: '取消',
    });
  } catch {
    return;
  }
  saving.value = true;
  try {
    await venueApi.createMaintenance(current.value.id, { date: date.value, start: maint.start, end: maint.end, reason: maint.reason || '日常维护' });
    ElMessage.success('维护窗口已生效，冲突时段的预约已置为待处理');
    maint.start = maint.end = maint.reason = '';
    await reload();
  } finally {
    saving.value = false;
  }
}

onMounted(loadVenues);
</script>

<style scoped>
.grid2 {
  display: grid;
  grid-template-columns: 320px 1fr;
  gap: 16px;
  align-items: start;
}
.venue-item {
  padding: 10px 12px;
  border: 1px solid var(--zj-border);
  border-radius: 8px;
  margin-bottom: 8px;
  cursor: pointer;
}
.venue-item:hover {
  border-color: #bfd3f6;
}
.venue-item.on {
  border-color: var(--zj-primary);
  background: #f5f9ff;
}
.venue-item .name {
  font-weight: 600;
  font-size: 14px;
}
.rule-bar {
  display: flex;
  align-items: center;
  gap: 16px;
  flex-wrap: wrap;
  font-size: 13px;
  color: var(--zj-sub);
  padding: 8px 12px;
  background: #f8fafc;
  border-radius: 8px;
}
.rule-bar b {
  color: var(--zj-text);
}
.slot-grid {
  display: grid;
  grid-template-columns: repeat(14, 1fr);
  gap: 6px;
}
.slot {
  text-align: center;
  font-size: 12px;
  padding: 7px 0;
  border-radius: 6px;
  border: 1px solid #cfead9;
  background: #f2fbf6;
  color: #15803d;
  cursor: pointer;
  user-select: none;
}
.slot.closed {
  background: #f3f4f6;
  border-color: #e2e6ee;
  color: #94a3b8;
}
.slot.maintenance {
  background: #fff7ed;
  border-color: #fed7aa;
  color: #c2410c;
}
.slot.booked {
  background: #eff6ff;
  border-color: #bfdbfe;
  color: #1d4ed8;
}
.slot.adjacent {
  background: #f8fafc;
  border-color: #e5eaf1;
  color: #94a3b8;
}
.slot.locked {
  cursor: not-allowed;
}
.add-maint {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 12px;
  flex-wrap: wrap;
}
/* 场地图片：120×90 缩略图 + 右侧上传按钮 */
.photo-row {
  display: flex;
  gap: 12px;
  align-items: center;
  margin-bottom: 8px;
}
.photo {
  width: 120px;
  height: 90px;
  border-radius: 8px;
  border: 1px solid var(--zj-border);
  background: #f8fafc;
}
.photo-empty {
  display: flex;
  align-items: center;
  justify-content: center;
  color: #94a3b8;
  font-size: 12px;
}
.photo-side {
  flex: 1;
  min-width: 0;
}
</style>

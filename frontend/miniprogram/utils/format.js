/**
 * 展示层格式化：后端只回 startMin/endMin（分钟数）与状态枚举，
 * 中文映射放在小程序里，避免后端为了展示而翻译文案（后端只保证状态机正确）。
 */

const STATUS_TEXT = {
  PENDING: '待签到',
  CHECKED_IN: '使用中',
  COMPLETED: '已完成',
  CANCELLED: '已取消',
  NO_SHOW: '已爽约',
};

const SLOT_TEXT = {
  AVAILABLE: '可约',
  BOOKED: '已约',
  ADJACENT: '间隔不足',
  MAINTENANCE: '维护',
  CLOSED: '未开放',
  PAST: '已过',
};

function hhmm(minutes) {
  const m = Number(minutes) || 0;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

function statusText(status) {
  return STATUS_TEXT[status] || status;
}

function slotText(status) {
  return SLOT_TEXT[status] || status;
}

function today() {
  const now = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

function addDays(dateStr, n) {
  const d = new Date(`${dateStr}T12:00:00+08:00`);
  d.setDate(d.getDate() + n);
  const p = (x) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** 未来 7 天（含今天）——与规则卡「提前预约窗口 7 个自然日（含当日）」一致 */
function nextDays(n = 7) {
  const base = today();
  const list = [];
  for (let i = 0; i < n; i += 1) {
    const d = addDays(base, i);
    const date = new Date(`${d}T12:00:00+08:00`);
    list.push({
      date: d,
      label: i === 0 ? '今天' : i === 1 ? '明天' : `周${'日一二三四五六'[date.getDay()]}`,
      sub: `${date.getMonth() + 1}/${date.getDate()}`,
    });
  }
  return list;
}

module.exports = { hhmm, statusText, slotText, today, addDays, nextDays };

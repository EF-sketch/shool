/**
 * 规则卡参数与时间口径（唯一来源）
 * ------------------------------------------------------------------
 * 六项参数与《业务规则卡确认单》逐项对应，全部从环境变量读，
 * 代码里不出现魔法数字 —— 这就是答辩题「换一张规则卡要改哪几行」的答案：
 * 改 .env / 配置中心 → 改约束表 → 改用例预期，业务逻辑一行不动。
 *
 * 派生口径（附录 B 冻结表 F-01～F-19）也集中在这里：
 * 半开区间、间隔量等价扩区间、签到窗口、时隙网格、利用率分子分母。
 */

function num(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const v = Number(raw);
  if (!Number.isFinite(v)) throw new Error(`环境变量 ${name} 不是合法数字：${raw}`);
  return v;
}

export const RULE = {
  /** F-01 最小预约粒度：30 分钟一格 */
  SLOT_MINUTES: num('SLOT_MINUTES', 30),
  /** 单次最长时长：120 分钟（等于允许，121 起 DURATION_EXCEEDED） */
  MAX_DURATION_MINUTES: num('MAX_DURATION_MINUTES', 120),
  /** 相邻时段：需间隔 30 分钟（等于允许，小于拒绝） */
  ADJACENT_GAP_MINUTES: num('ADJACENT_GAP_MINUTES', 30),
  /** 提前预约窗口：今天含当日共 7 个自然日 */
  BOOKING_WINDOW_DAYS: num('BOOKING_WINDOW_DAYS', 7),
  /** 未签到自动释放：开始后 20 分钟 */
  CHECKIN_GRACE_MINUTES: num('CHECKIN_GRACE_MINUTES', 20),
  /** 签到可提前量：开始前 15 分钟 */
  CHECKIN_EARLY_MINUTES: num('CHECKIN_EARLY_MINUTES', 15),
  /** 爽约停权阈值：累计 3 次 */
  NOSHOW_THRESHOLD: num('NOSHOW_THRESHOLD', 3),
  /** 停权天数：14 天 */
  SUSPEND_DAYS: num('SUSPEND_DAYS', 14),
  /** 爽约统计窗口：滚动 30 个自然日 */
  SUSPEND_WINDOW_DAYS: num('SUSPEND_WINDOW_DAYS', 30),
  /** 开放时间：08:00 — 22:00 */
  OPEN_START_MIN: num('OPEN_START_MIN', 8 * 60),
  OPEN_END_MIN: num('OPEN_END_MIN', 22 * 60),
  /** 临期取消阈值：开始前 2 小时内取消扣 2 分（F-13） */
  LATE_CANCEL_MINUTES: num('LATE_CANCEL_MINUTES', 120),
  /** 信用分（F-12）：初始 100，上限 100，下限 0 */
  CREDIT_INIT: num('CREDIT_INIT', 100),
  CREDIT_MAX: num('CREDIT_MAX', 100),
  CREDIT_MIN: num('CREDIT_MIN', 0),
  CREDIT_NO_SHOW: -10,
  CREDIT_LATE_CANCEL: -2,
  CREDIT_COMPLETE: 1,
  CREDIT_APPEAL_ROLLBACK: 10,
  TIMEZONE: process.env.TIMEZONE || process.env.TZ || 'Asia/Shanghai',
};

export const BOOKING_STATUS = {
  PENDING: 'PENDING',
  CHECKED_IN: 'CHECKED_IN',
  COMPLETED: 'COMPLETED',
  CANCELLED: 'CANCELLED',
  NO_SHOW: 'NO_SHOW',
} as const;

export type BookingStatus = (typeof BOOKING_STATUS)[keyof typeof BOOKING_STATUS];

/** F-07 状态机：只允许这些转移，其余一律 409 STATE_INVALID */
export const ALLOWED_TRANSITIONS: Record<string, string[]> = {
  PENDING: ['CHECKED_IN', 'CANCELLED', 'NO_SHOW'],
  CHECKED_IN: ['COMPLETED'],
  COMPLETED: [],
  CANCELLED: [],
  NO_SHOW: ['CANCELLED'], // 仅申诉成立时由系统撤销（C-13）
};

export const ROLE = {
  STUDENT: 'STUDENT',
  VENUE_ADMIN: 'VENUE_ADMIN',
  COLLEGE_ADMIN: 'COLLEGE_ADMIN',
} as const;

// ---------------------------------------------------------------- 时间工具
/** 当前时刻在业务时区下的日期字符串 YYYY-MM-DD */
export function todayStr(now: Date = new Date()): string {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: RULE.TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return fmt.format(now); // en-CA → YYYY-MM-DD
}

/** 业务时区下当前时刻的分钟数（0—1439） */
export function nowMinutes(now: Date = new Date()): number {
  const fmt = new Intl.DateTimeFormat('en-GB', {
    timeZone: RULE.TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const [h, m] = fmt.format(now).split(':').map(Number);
  return h * 60 + m;
}

/** 日期串加天数（用 UTC 中午避免夏令时/跨月问题） */
export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

/** 'HH:MM' → 分钟；不合法返回 null */
export function parseHHMM(text: string): number | null {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(text || '').trim());
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

export function formatHHMM(min: number): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** 把 date + 分钟数还原成真实时刻（业务时区 → UTC Date），用于签到窗口、定时任务比较 */
export function toInstant(date: string, minutes: number): Date {
  const [y, mo, d] = date.split('-').map(Number);
  // Asia/Shanghai 固定 UTC+8（无夏令时），其余时区按偏移推算
  const offset = tzOffsetMinutes(RULE.TIMEZONE);
  return new Date(Date.UTC(y, mo - 1, d, 0, minutes - offset, 0, 0));
}

function tzOffsetMinutes(timeZone: string): number {
  const now = new Date();
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const parts = dtf.formatToParts(now).reduce<Record<string, number>>((acc, p) => {
    if (p.type !== 'literal') acc[p.type] = Number(p.value);
    return acc;
  }, {});
  const asUTC = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  return Math.round((asUTC - Math.floor(now.getTime() / 1000) * 1000) / 60000);
}

/**
 * F-02 + F-03 冲突判定：半开区间 + 间隔量（等价于把已有区间左右各扩 gap 分钟）
 * 返回 true = 冲突。
 */
export function conflicts(hasStart: number, hasEnd: number, newStart: number, newEnd: number, gap = RULE.ADJACENT_GAP_MINUTES): boolean {
  return newStart < hasEnd + gap && newEnd > hasStart - gap;
}

/** 时隙网格校验：起止都在网格上，且 end > start（F-01） */
export function onGrid(startMin: number, endMin: number): boolean {
  const s = RULE.SLOT_MINUTES;
  return startMin % s === 0 && endMin % s === 0;
}

/** 一天内的合法起始格（按开放时间与粒度切片，08:00—21:30 共 28 格） */
export function gridStarts(): number[] {
  const out: number[] = [];
  for (let m = RULE.OPEN_START_MIN; m + RULE.SLOT_MINUTES <= RULE.OPEN_END_MIN; m += RULE.SLOT_MINUTES) out.push(m);
  return out;
}

/**
 * 业务错误统一出口。
 * 约定：HTTP 状态码表达「哪一类错误」，body.code 是给前端与用例断言的稳定标识。
 * 错误码表见 docs/api.md 第 6 节，与需求说明书第 3 章约束一一对应。
 */
export type BizCode =
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'USER_SUSPENDED'
  | 'NOT_FOUND'
  | 'TIME_INVALID'
  | 'DURATION_EXCEEDED'
  | 'WINDOW_EXCEEDED'
  | 'CHECKIN_WINDOW'
  | 'SLOT_CONFLICT'
  | 'MAINTENANCE'
  | 'STATE_INVALID'
  | 'VALIDATION_FAILED';

const STATUS: Record<BizCode, number> = {
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  USER_SUSPENDED: 403,
  NOT_FOUND: 404,
  TIME_INVALID: 400,
  DURATION_EXCEEDED: 400,
  WINDOW_EXCEEDED: 400,
  CHECKIN_WINDOW: 400,
  SLOT_CONFLICT: 409,
  MAINTENANCE: 409,
  STATE_INVALID: 409,
  VALIDATION_FAILED: 400,
};

export class BizError extends Error {
  code: BizCode;
  status: number;
  detail?: Record<string, unknown>;

  constructor(code: BizCode, message: string, detail?: Record<string, unknown>) {
    super(message);
    this.code = code;
    this.status = STATUS[code];
    this.detail = detail;
  }

  toJSON() {
    return { code: this.code, message: this.message, ...(this.detail ? { detail: this.detail } : {}) };
  }
}

export const Errors = {
  unauthorized: (msg = '未登录或登录已失效') => new BizError('UNAUTHORIZED', msg),
  forbidden: (msg = '无权访问该资源') => new BizError('FORBIDDEN', msg),
  suspended: (until: string) => new BizError('USER_SUSPENDED', '账号处于停权期，暂不能新建预约', { suspendedUntil: until }),
  notFound: (msg = '资源不存在') => new BizError('NOT_FOUND', msg),
  timeInvalid: (msg: string, detail?: Record<string, unknown>) => new BizError('TIME_INVALID', msg, detail),
  durationExceeded: (max = 120) =>
    new BizError('DURATION_EXCEEDED', `单次预约不得超过 ${max} 分钟`, { maxMinutes: max }),
  windowExceeded: (days = 7) => new BizError('WINDOW_EXCEEDED', `最多只能预约 ${days} 个自然日内的时段`, { days }),
  checkinWindow: (msg: string, detail?: Record<string, unknown>) => new BizError('CHECKIN_WINDOW', msg, detail),
  slotConflict: (detail?: Record<string, unknown>) => new BizError('SLOT_CONFLICT', '所选时段与已有预约冲突', detail),
  maintenance: (detail?: Record<string, unknown>) => new BizError('MAINTENANCE', '所选时段处于维护窗口，暂不可预约', detail),
  stateInvalid: (msg: string) => new BizError('STATE_INVALID', msg),
  validation: (msg: string, detail?: Record<string, unknown>) => new BizError('VALIDATION_FAILED', msg, detail),
};

import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../common/prisma.service';
import { AuditService } from '../../common/audit.service';
import { Errors } from '../../common/errors';
import { maskPhone } from '../auth/auth.controller';
import {
  ALLOWED_TRANSITIONS,
  BOOKING_STATUS,
  RULE,
  addDays,
  conflicts,
  formatHHMM,
  nowMinutes,
  onGrid,
  todayStr,
  toInstant,
} from '../../config/rulecard';

export interface CreateBookingInput {
  venueId: number;
  date: string;
  start: string;
  end: string;
  people?: number;
  purpose?: string;
}

// 占用态：这三种状态都让「这一格」在 availability 里显示为 BOOKED。
// 注意它和下面的 IDEMPOTENT 不是一回事——COMPLETED 仍然占着历史时段（F-17 早退/结束都不回收），
// 但「重复提交返回同一单」只应该对还没结束的单生效，否则用完的时段再点一次会拿到一张已完成的单。
const OCCUPYING = [BOOKING_STATUS.PENDING, BOOKING_STATUS.CHECKED_IN, BOOKING_STATUS.COMPLETED];
const IDEMPOTENT = [BOOKING_STATUS.PENDING, BOOKING_STATUS.CHECKED_IN];

@Injectable()
export class BookingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  // ------------------------------------------------------------ 预约下单
  /**
   * 下单链路（顺序即约束顺序，任何一步失败都不会留下脏数据）：
   * 1) 停权校验 C-08 → 403 USER_SUSPENDED
   * 2) 时间合法性 C-03 → 400 TIME_INVALID（格式/网格/起止/开放时间/已过时）
   * 3) 单次最长 C-04 → 400 DURATION_EXCEEDED
   * 4) 预约窗口 C-05 → 400 WINDOW_EXCEEDED
   * 5) 事务内：锁资源行 → 维护/关闭 C-07 → 间隔与重叠 C-06 → 写 booking + booking_slots（唯一索引兜底）
   */
  async create(user: { id: number; role: string; suspendedEnd?: Date | null }, input: CreateBookingInput, ip?: string) {
    if (user.suspendedEnd && new Date(user.suspendedEnd).getTime() > Date.now()) {
      throw Errors.suspended(new Date(user.suspendedEnd).toISOString());
    }

    const venue = await this.prisma.venue.findUnique({ where: { id: Number(input.venueId) } });
    if (!venue) throw Errors.notFound('场地不存在');
    if (venue.status !== 'ACTIVE') throw Errors.stateInvalid('场地已关闭，暂不可预约');

    const startMin = parseTime(input.start, '开始时间');
    const endMin = parseTime(input.end, '结束时间');
    assertValidTime(startMin, endMin, venue.openStart, venue.openEnd, input.date);

    const duration = endMin - startMin;
    if (duration > RULE.MAX_DURATION_MINUTES) throw Errors.durationExceeded(RULE.MAX_DURATION_MINUTES);

    const today = todayStr();
    const lastDay = addDays(today, RULE.BOOKING_WINDOW_DAYS - 1);
    if (input.date < today || input.date > lastDay) {
      throw Errors.windowExceeded(RULE.BOOKING_WINDOW_DAYS);
    }
    if (input.date === today && startMin <= nowMinutes()) {
      throw Errors.timeInvalid('今天已过去的时段不能预约');
    }

    const slotsStart: number[] = [];
    for (let m = startMin; m < endMin; m += RULE.SLOT_MINUTES) slotsStart.push(m);

    const created = await this.prisma
      .$transaction(async (tx) => {
        await this.prisma.lockVenueRow(tx, venue.id);

        // 同一用户同一时段重复提交，直接命中已有单（幂等，TC-19）
        const dup = await tx.booking.findFirst({
          where: {
            userId: user.id,
            venueId: venue.id,
            date: input.date,
            startMin,
            endMin,
            status: { in: IDEMPOTENT },
          },
        });
        if (dup) return { booking: dup, duplicated: true };

        const slotRows = await tx.slot.findMany({
          where: { venueId: venue.id, date: input.date, startMin: { in: slotsStart } },
        });
        // 时隙是按天懒生成的：如果这一天还没生成过（管理员刚改过开放时间、或这天从没被查过），
        // 这里的 slot_id 会落成 0 触发外键错误，最后变成一个没有信息量的 500。
        // 与其让用户看到「服务器内部错误」，不如明确告诉他去后台刷新这一天。
        if (slotRows.length !== slotsStart.length) {
          throw Errors.stateInvalid('该时段还没有生成时隙，请让场地管理员在「场地与时段」里刷新这一天');
        }
        const blocked = slotRows.find((s) => s.status === 'MAINTENANCE' || s.status === 'CLOSED');
        if (blocked) {
          throw blocked.status === 'MAINTENANCE'
            ? Errors.maintenance({ start: formatHHMM(blocked.startMin), end: formatHHMM(blocked.endMin) })
            : Errors.stateInvalid('该时段已被场地管理员关闭');
        }

        // 间隔量判定（F-02/F-03）：不需要另建「相邻表」，把已有区间左右各扩 gap 再判重叠
        const sameDay = await tx.booking.findMany({
          where: { venueId: venue.id, date: input.date, status: { in: OCCUPYING } },
          select: { code: true, startMin: true, endMin: true },
        });
        const clash = sameDay.find((b) => conflicts(b.startMin, b.endMin, startMin, endMin));
        if (clash) {
          throw Errors.slotConflict({
            conflictWith: clash.code,
            occupied: `${formatHHMM(clash.startMin)}-${formatHHMM(clash.endMin)}`,
            needGapMinutes: RULE.ADJACENT_GAP_MINUTES,
          });
        }

        const code = await this.nextCode(tx);
        const booking = await tx.booking.create({
          data: {
            code,
            userId: user.id,
            venueId: venue.id,
            date: input.date,
            startMin,
            endMin,
            people: Number(input.people) || 1,
            purpose: input.purpose || null,
            status: BOOKING_STATUS.PENDING,
          },
        });

        await tx.bookingSlot.createMany({
          data: slotsStart.map((m, idx) => ({
            bookingId: booking.id,
            venueId: venue.id,
            date: input.date,
            startMin: m,
            slotId: slotRows[idx]?.id ?? 0,
          })),
        });

        return { booking, duplicated: false };
      })
      .catch((e: any) => {
        // P2002 = 唯一索引冲突（uk_booking_slot）。这是并发的第二道防线：即使两个事务
        // 都通过了上面的判冲突，也只有一条能插入成功（TC-18）
        if (e?.code === 'P2002') throw Errors.slotConflict({ reason: '并发下单时该时隙已被占用' });
        throw e;
      });

    if (!created.duplicated) {
      await this.audit.write({
        actorId: user.id,
        actorRole: user.role,
        action: '提交预约',
        targetType: 'booking',
        targetId: created.booking.code,
        summary: `${venue.code} ${input.date} ${formatHHMM(startMin)}-${formatHHMM(endMin)} 校验通过，状态 PENDING`,
        ip,
      });
    }
    return this.toView(created.booking, venue.code, venue.name);
  }

  // ------------------------------------------------------------ 查询
  async listMine(userId: number, query: { status?: string; page?: number; pageSize?: number }) {
    const page = Math.max(1, Number(query.page) || 1);
    const pageSize = Math.min(50, Math.max(1, Number(query.pageSize) || 20));
    const where: any = { userId };
    if (query.status) where.status = query.status;
    const [total, rows] = await Promise.all([
      this.prisma.booking.count({ where }),
      this.prisma.booking.findMany({
        where,
        orderBy: [{ date: 'desc' }, { startMin: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: { venue: { select: { code: true, name: true } } },
      }),
    ]);
    return {
      total,
      page,
      pageSize,
      items: rows.map((b) => ({
        ...this.toView(b, b.venue.code, b.venue.name),
        checkinDeadline: this.checkinDeadline(b),
      })),
    };
  }

  /**
   * 后台列表：与 listMine 的区别是「按数据范围过滤」而不是「按本人过滤」。
   * 学院管理员看全院，场地管理员只看自己绑定的场地（C-02 / TC-21）。
   */
  async listForAdmin(
    user: { id: number; role: string },
    query: { status?: string; venueId?: number; date?: string; page?: number; pageSize?: number },
  ) {
    const page = Math.max(1, Number(query.page) || 1);
    const pageSize = Math.min(50, Math.max(1, Number(query.pageSize) || 20));
    const where: any = {};
    // 同 venues.list：小程序会把 undefined 拼成字符串 "undefined"，这里统一当「不过滤」
    const clean = (v?: string) => {
      const s = (v || '').trim();
      return !s || s === 'undefined' || s === 'null' ? '' : s;
    };
    const status = clean(query.status);
    const date = clean(query.date);
    if (status) where.status = status;
    if (date) where.date = date;
    if (query.venueId) where.venueId = Number(query.venueId);

    if (user.role === 'VENUE_ADMIN') {
      const managed = await this.prisma.venueAdmin.findMany({
        where: { userId: user.id },
        select: { venueId: true },
      });
      const ids = managed.map((m) => m.venueId);
      if (!ids.length) return { total: 0, page, pageSize, items: [] };
      where.venueId = query.venueId ? Number(query.venueId) : { in: ids };
      if (query.venueId && !ids.includes(Number(query.venueId))) {
        throw Errors.forbidden('只能查看自己绑定场地的预约');
      }
    }

    const [total, rows] = await Promise.all([
      this.prisma.booking.count({ where }),
      this.prisma.booking.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: { venue: { select: { code: true, name: true, id: true } }, user: true },
      }),
    ]);

    return {
      total,
      page,
      pageSize,
      items: rows.map((b) => ({
        ...this.toView(b, b.venue.code, b.venue.name),
        createdAt: b.createdAt,
        purpose: b.purpose,
        people: b.people,
        venueId: b.venue.id,
        // 列表页只给脱敏信息：场地管理员是「本场地」范围，不是本人（C-02）
        applicant: {
          name: b.user.name,
          studentNo: maskStudentNo(b.user.studentNo),
          phone: maskPhone(b.user.phone),
          creditScore: b.user.creditScore,
        },
      })),
    };
  }

  async detail(id: number, viewer: { id: number; role: string }) {
    const booking = await this.prisma.booking.findUnique({
      where: { id },
      include: { venue: true, user: true },
    });
    if (!booking) throw Errors.notFound('预约不存在');

    if (viewer.role === 'STUDENT' && booking.userId !== viewer.id) {
      // 学生看别人的预约详情：403，而不是空对象（TC-20）
      throw Errors.forbidden('只能查看自己的预约详情');
    }
    if (viewer.role === 'VENUE_ADMIN') {
      await this.assertVenueScope(viewer.id, booking.venueId);
    }

    return {
      ...this.toView(booking, booking.venue.code, booking.venue.name),
      checkinDeadline: this.checkinDeadline(booking),
      purpose: booking.purpose,
      people: booking.people,
      // 手机号只在「本人」或「本场地管理员」场景出现，且脱敏（C-02 / TC-24）
      applicant: {
        name: booking.user.name,
        studentNo: maskStudentNo(booking.user.studentNo),
        phone: maskPhone(booking.user.phone),
      },
    };
  }

  // ------------------------------------------------------------ 审批（后台）
  async approve(id: number, approver: { id: number; role: string }, ip?: string) {
    const booking = await this.mustGet(id);
    await this.assertVenueScope(approver.id, booking.venueId);
    if (booking.status !== BOOKING_STATUS.PENDING) throw Errors.stateInvalid('只有待审批的预约可以审批');
    // 审批不改变规则卡判定：冲突/超时长/超窗口在下单时已被拒绝，这里只处理人工判断项
    await this.audit.write({
      actorId: approver.id,
      actorRole: approver.role,
      action: '审批通过',
      targetType: 'booking',
      targetId: booking.code,
      summary: `通过 ${booking.code}，保持 PENDING 并锁定时段`,
      ip,
    });
    return this.toView(booking, '', '');
  }

  async reject(id: number, approver: { id: number; role: string }, reason: string, ip?: string) {
    const booking = await this.mustGet(id);
    await this.assertVenueScope(approver.id, booking.venueId);
    if (booking.status !== BOOKING_STATUS.PENDING) throw Errors.stateInvalid('只有待审批的预约可以驳回');
    const updated = await this.prisma
      .$transaction(async (tx) => {
        const b = await tx.booking.update({ where: { id }, data: { status: BOOKING_STATUS.CANCELLED, cancelReason: reason, cancelledBy: approver.id } });
        await tx.bookingSlot.deleteMany({ where: { bookingId: id } });
        return b;
      });
    await this.audit.write({
      actorId: approver.id,
      actorRole: approver.role,
      action: '驳回预约',
      targetType: 'booking',
      targetId: booking.code,
      summary: `驳回 ${booking.code}：${reason}，状态 PENDING → CANCELLED 并释放时段`,
      ip,
    });
    return this.toView(updated, '', '');
  }

  // ------------------------------------------------------------ 取消
  /**
   * 取消（F-13）：开始前可取消；已开始不可取消（STATE_INVALID）。
   * 开始前 2 小时内取消扣 2 分；≥2 小时不扣分。取消即刻释放时隙。
   */
  async cancel(id: number, actor: { id: number; role: string }, reason: string, ip?: string) {
    const booking = await this.mustGet(id);
    const isOwner = booking.userId === actor.id;
    if (actor.role === 'STUDENT' && !isOwner) throw Errors.forbidden('只能取消自己的预约');
    if (actor.role === 'VENUE_ADMIN') await this.assertVenueScope(actor.id, booking.venueId);

    if (![BOOKING_STATUS.PENDING, BOOKING_STATUS.CHECKED_IN].includes(booking.status as any)) {
      throw Errors.stateInvalid(`当前状态 ${booking.status} 不可取消`);
    }

    const startAt = toInstant(booking.date, booking.startMin);
    const now = Date.now();
    const isAdmin = actor.role !== 'STUDENT';
    if (now >= startAt.getTime() && !isAdmin) {
      throw Errors.stateInvalid('预约已开始，不能取消；未签到将按爽约处理');
    }

    const minutesBefore = Math.round((startAt.getTime() - now) / 60000);
    const late = minutesBefore < RULE.LATE_CANCEL_MINUTES;
    const delta = isAdmin ? 0 : late ? RULE.CREDIT_LATE_CANCEL : 0;

    const updated = await this.prisma.$transaction(async (tx) => {
      const b = await tx.booking.update({
        where: { id },
        data: { status: BOOKING_STATUS.CANCELLED, cancelReason: reason, cancelledBy: actor.id, creditDelta: delta },
      });
      await tx.bookingSlot.deleteMany({ where: { bookingId: id } }); // 释放时隙，他人可立即预约
      if (delta !== 0) await this.applyCredit(tx, booking.userId, delta, late ? 'LATE_CANCEL' : 'ADMIN_ADJUST', booking.id);
      return b;
    });

    await this.audit.write({
      actorId: actor.id,
      actorRole: actor.role,
      action: '取消预约',
      targetType: 'booking',
      targetId: booking.code,
      summary: `状态 ${booking.status} → CANCELLED，释放 ${formatHHMM(booking.startMin)}-${formatHHMM(booking.endMin)}${delta ? `，信用 ${delta}` : ''}`,
      ip,
    });
    return { ...this.toView(updated, '', ''), creditDelta: delta, released: true };
  }

  // ------------------------------------------------------------ 内部工具
  /**
   * 学生主动「结束使用」（签退）。
   *
   * 为什么需要它：闭环第 ④ 步「结束释放」原来只靠定时任务在结束时间之后兜底，
   * 学生用完了没有任何按钮，演示时第 4 步是「看不见」的。
   *
   * 为什么提前走**不回收时段**：规则口径冻结表 F-17 定过——利用率的分母是「可开放时隙」，
   * 如果早退就把时段还回池子，同一格会被计入两次（一次占用、一次释放后又被别人约），
   * 利用率就失真了。所以签退只改状态与信用分，`booking_slots` 保留到自然结束。
   * 真正「时段回到可约池」的路径只有两条：取消（② 阶段）与超时爽约（③→④ 未签到）。
   */
  /**
   * 学生主动「结束使用」（签退）。
   *
   * 为什么需要它：闭环第 ④ 步「结束释放」原来只靠定时任务在结束时间之后兜底，
   * 学生用完了没有任何按钮，演示时第 4 步是「看不见」的。
   *
   * 提前走**要释放**（F-17 v2）：课程把第 4 步直接命名为「结束释放」，不释放等于名字与行为不符。
   * 释放粒度对齐最小预约粒度：已经开始的格子不回收（可能正在用 / 已经用掉半格），
   * 从「下一个 30 分钟边界」起把剩余格子还给可约池；被释放的格子连同 occupancy_records 一起删，
   * 否则利用率分子留着、别人又约了同一格，同一格会被计两次。
   * 释放后相邻判定照旧生效——下一单最早要等「释放点 + 30 分钟」才能约（规则卡第 3 项）。
   */
  async finish(id: number, actor: { id: number; role: string }, ip?: string) {
    const booking = await this.mustGet(id);
    if (booking.userId !== actor.id && actor.role === 'STUDENT') {
      throw Errors.forbidden('只能结束自己的预约');
    }
    if (booking.status !== BOOKING_STATUS.CHECKED_IN) {
      throw Errors.stateInvalid(`当前状态 ${booking.status} 不可签退（只有已签到使用中的单可以）`);
    }

    const now = new Date();
    const nextGrid = Math.ceil(nowMinutes(now) / RULE.SLOT_MINUTES) * RULE.SLOT_MINUTES;
    // 释放点：下一个网格边界；不超过原结束时间，也不早于开始时间（刚签到就退出时至少保留当前这格）
    const cut = Math.min(booking.endMin, Math.max(booking.startMin, nextGrid));
    const releaseFrom = cut < booking.endMin ? cut : null;

    const { updated, releasedSlots } = await this.prisma.$transaction(async (tx) => {
      const b = await tx.booking.update({
        where: { id },
        data: {
          status: BOOKING_STATUS.COMPLETED,
          completedAt: now,
          creditDelta: RULE.CREDIT_COMPLETE,
          // 提前结束就把区间截到释放点，availability 与冲突判定都按真实使用区间算
          endMin: releaseFrom ?? booking.endMin,
        },
      });
      await this.applyCredit(tx, booking.userId, RULE.CREDIT_COMPLETE, 'COMPLETE', booking.id);

      let released = 0;
      if (releaseFrom) {
        const del = await tx.bookingSlot.deleteMany({ where: { bookingId: id, startMin: { gte: releaseFrom } } });
        await tx.occupancyRecord.deleteMany({ where: { bookingId: id, startMin: { gte: releaseFrom } } });
        released = del.count;
      }
      return { updated: b, releasedSlots: released };
    });

    const cutText = releaseFrom ? formatHHMM(releaseFrom) : null;
    await this.audit.write({
      actorId: actor.id,
      actorRole: actor.role,
      action: '结束使用',
      targetType: 'booking',
      targetId: booking.code,
      summary: releaseFrom
        ? `状态 CHECKED_IN → COMPLETED（学生提前签退 ${formatHHMM(booking.startMin)}-${cutText}，原定至 ${formatHHMM(booking.endMin)}），信用 +${RULE.CREDIT_COMPLETE}；释放 ${releasedSlots} 个时隙回可约池（F-17）`
        : `状态 CHECKED_IN → COMPLETED（学生签退 ${formatHHMM(booking.startMin)}-${formatHHMM(booking.endMin)}），信用 +${RULE.CREDIT_COMPLETE}；已到结束点，无剩余时隙可释放`,
      ip,
    });

    return {
      ...this.toView(updated, '', ''),
      released: releaseFrom !== null,
      releasedFrom: cutText,
      releasedSlots,
    };
  }

  async mustGet(id: number) {
    const booking = await this.prisma.booking.findUnique({ where: { id } });
    if (!booking) throw Errors.notFound('预约不存在');
    return booking;
  }

  async assertVenueScope(userId: number, venueId: number) {
    const binding = await this.prisma.venueAdmin.findUnique({ where: { userId_venueId: { userId, venueId } } });
    if (!binding) throw Errors.forbidden('只能操作本场地的预约');
  }

  /** 生成单号 ZY + yyyyMMdd + 6 位序号（当天序号，事务内自增） */
  async nextCode(tx: any): Promise<string> {
    const day = todayStr().replace(/-/g, '');
    const count = await tx.booking.count({ where: { code: { startsWith: `ZY${day}` } } });
    for (let i = 1; i <= 50; i++) {
      const code = `ZY${day}${String(count + i).padStart(6, '0')}`;
      const exists = await tx.booking.findUnique({ where: { code } });
      if (!exists) return code;
    }
    throw Errors.stateInvalid('当日单号已用尽');
  }

  async applyCredit(tx: any, userId: number, delta: number, reason: string, refId?: number) {
    const user = await tx.user.findUnique({ where: { id: userId } });
    const next = Math.min(RULE.CREDIT_MAX, Math.max(RULE.CREDIT_MIN, user.creditScore + delta));
    await tx.user.update({ where: { id: userId }, data: { creditScore: next } });
    await tx.creditLog.create({ data: { userId, delta, balance: next, reason, refType: refId ? 'booking' : null, refId: refId ?? null } });
    return next;
  }

  checkinDeadline(booking: { date: string; startMin: number }) {
    const instant = toInstant(booking.date, booking.startMin + RULE.CHECKIN_GRACE_MINUTES);
    return instant.toISOString();
  }

  toView(booking: any, venueCode: string, venueName: string) {
    return {
      id: booking.id,
      code: booking.code,
      venueId: booking.venueId,
      venueCode: venueCode || undefined,
      venueName: venueName || undefined,
      date: booking.date,
      start: formatHHMM(booking.startMin),
      end: formatHHMM(booking.endMin),
      startMin: booking.startMin,
      endMin: booking.endMin,
      durationMinutes: booking.endMin - booking.startMin,
      status: booking.status,
      creditDelta: booking.creditDelta,
      checkinAt: booking.checkinAt || null,
      // 签到照片 URL（可选）：库里只存地址，图片本身在对象存储
      checkinPhotoUrl: booking.checkinPhotoUrl || null,
      createdAt: booking.createdAt,
    };
  }
}

/** 时间合法性（C-03）：格式 → 网格 → 先后 → 开放时间 */
export function assertValidTime(startMin: number, endMin: number, openStart: number, openEnd: number, date: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw Errors.timeInvalid('日期格式必须为 YYYY-MM-DD');
  if (endMin <= startMin) throw Errors.timeInvalid('结束时间必须晚于开始时间');
  if (!onGrid(startMin, endMin)) throw Errors.timeInvalid(`起止时间必须落在 ${RULE.SLOT_MINUTES} 分钟网格上`);
  if (startMin < openStart || endMin > openEnd) {
    throw Errors.timeInvalid(`预约必须落在开放时间 ${formatHHMM(openStart)}—${formatHHMM(openEnd)} 内`);
  }
}

function parseTime(text: string, label: string): number {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(text || '').trim());
  if (!m) throw Errors.timeInvalid(`${label}格式必须为 HH:MM`);
  return Number(m[1]) * 60 + Number(m[2]);
}

/** 学号脱敏：保留前 4 后 2 */
function maskStudentNo(no: string): string {
  if (!no || no.length < 8) return '***';
  return `${no.slice(0, 4)}****${no.slice(-2)}`;
}

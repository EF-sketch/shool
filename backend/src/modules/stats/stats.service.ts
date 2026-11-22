import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../common/prisma.service';
import { BOOKING_STATUS, RULE, addDays, todayStr } from '../../config/rulecard';

/**
 * 统计口径（F-17，与需求说明书 6.1、后台 B5 页面一致）：
 * 利用率 = 已占用时隙 ÷ 可开放时隙
 *   - 分子：occupancy_records（真的被用掉的格：已签到、已结束、已爽约）
 *   - 分母：slot.status = OPEN 的格（维护窗口、场地关闭已经排除）
 *   - 爽约率 = 爽约单数 ÷ 已结束单数（COMPLETED + NO_SHOW），与利用率分开算
 */
@Injectable()
export class StatsService {
  constructor(private readonly prisma: PrismaService) {}

  private range(from?: string, to?: string) {
    const end = to || todayStr();
    const start = from || addDays(end, -29);
    return { start, end };
  }

  async utilization(query: { from?: string; to?: string; venueId?: number }) {
    const { start, end } = this.range(query.from, query.to);
    const venueWhere: any = { status: 'ACTIVE' };
    if (query.venueId) venueWhere.id = Number(query.venueId);
    const venues = await this.prisma.venue.findMany({ where: venueWhere, orderBy: { code: 'asc' } });

    const rows: any[] = [];
    for (const v of venues) {
      const [openSlots, occupied, bookings] = await Promise.all([
        this.prisma.slot.count({ where: { venueId: v.id, date: { gte: start, lte: end }, status: 'OPEN' } }),
        this.prisma.occupancyRecord.count({ where: { venueId: v.id, date: { gte: start, lte: end } } }),
        this.prisma.booking.findMany({
          where: { venueId: v.id, date: { gte: start, lte: end } },
          select: { status: true },
        }),
      ]);
      const finished = bookings.filter((b) => b.status === BOOKING_STATUS.COMPLETED || b.status === BOOKING_STATUS.NO_SHOW).length;
      const noshow = bookings.filter((b) => b.status === BOOKING_STATUS.NO_SHOW).length;
      rows.push({
        venueId: v.id,
        code: v.code,
        name: v.name,
        openSlots,
        occupiedSlots: occupied,
        utilization: openSlots ? Number(((occupied / openSlots) * 100).toFixed(1)) : 0,
        bookingCount: bookings.length,
        noshowCount: noshow,
        noshowRate: finished ? Number(((noshow / finished) * 100).toFixed(1)) : 0,
        // 平均时长 = 占用时格数 × 30 分钟 ÷ 预约数，用于回答「热门场地是不是被人长时间占着」
        avgDurationHours: bookings.length ? Number(((occupied * RULE.SLOT_MINUTES) / 60 / bookings.length).toFixed(1)) : 0,
      });
    }

    const totalOpen = rows.reduce((s, r) => s + r.openSlots, 0);
    const totalOccupied = rows.reduce((s, r) => s + r.occupiedSlots, 0);
    const totalBookings = rows.reduce((s, r) => s + r.bookingCount, 0);
    const totalNoshow = rows.reduce((s, r) => s + r.noshowCount, 0);
    const hourly = await this.hourlyHeat(start, end, query.venueId);

    return {
      from: start,
      to: end,
      summary: {
        totalOpenSlots: totalOpen,
        totalOccupiedSlots: totalOccupied,
        avgUtilization: totalOpen ? Number(((totalOccupied / totalOpen) * 100).toFixed(1)) : 0,
        bookingCount: totalBookings,
        noshowCount: totalNoshow,
        noshowRate: totalBookings ? Number(((totalNoshow / totalBookings) * 100).toFixed(1)) : 0,
        avgDurationHours: totalBookings ? Number(((totalOccupied * RULE.SLOT_MINUTES) / 60 / totalBookings).toFixed(1)) : 0,
      },
      venues: rows,
      hourly,
    };
  }

  /** 时段热度：按 30 分钟格聚合占用次数，供 B5 柱状图 */
  async hourlyHeat(from: string, to: string, venueId?: number) {
    const where: any = { date: { gte: from, lte: to } };
    if (venueId) where.venueId = Number(venueId);
    const rows = await this.prisma.occupancyRecord.groupBy({ by: ['startMin'], where, _count: { startMin: true } });
    const map = new Map<number, number>();
    for (const r of rows) map.set(r.startMin, r._count.startMin);
    // 每个时格在窗口内的「可开放次数」= 场地数 × 天数，作为热度分母，
    // 这样前端拿到的是 0—1 的利用率而不是裸计数，换时间范围时颜色仍然可比。
    const venueCount = await this.prisma.venue.count({ where: { status: 'ACTIVE' } });
    const days = Math.max(1, Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1);
    const capacity = Math.max(1, (venueId ? 1 : venueCount) * days);
    return Array.from({ length: 28 }, (_, i) => {
      const startMin = RULE.OPEN_START_MIN + i * RULE.SLOT_MINUTES;
      const count = map.get(startMin) || 0;
      return {
        startMin,
        label: `${String(Math.floor(startMin / 60)).padStart(2, '0')}:${String(startMin % 60).padStart(2, '0')}`,
        count,
        utilization: Math.min(1, count / capacity),
      };
    });
  }

  /** 爽约名单（后台 B4）：滚动窗口内的爽约次数、最近一次、停权截止 */
  async noshowList(query: { days?: number }) {
    const days = Number(query.days) || RULE.SUSPEND_WINDOW_DAYS;
    const from = addDays(todayStr(), -days);
    const users = await this.prisma.user.findMany({ where: { role: 'STUDENT' } });
    const out: any[] = [];
    for (const u of users) {
      const records = await this.prisma.noShowRecord.findMany({
        where: { userId: u.id, occurredAt: { gte: new Date(`${from}T00:00:00.000Z`) } },
        orderBy: { occurredAt: 'desc' },
        include: { booking: { select: { code: true, date: true, startMin: true } } },
      });
      if (!records.length && !u.suspendedEnd) continue;
      out.push({
        userId: u.id,
        name: u.name,
        studentNo: u.studentNo,
        creditScore: u.creditScore,
        noshowCount: records.filter((r) => !r.consumed).length,
        consumedCount: records.filter((r) => r.consumed).length,
        lastNoShowAt: records[0]?.occurredAt ?? null,
        lastBookingCode: records[0]?.booking.code ?? null,
        suspendedUntil: u.suspendedEnd,
        status: u.suspendedEnd && new Date(u.suspendedEnd) > new Date() ? 'SUSPENDED' : records.length >= RULE.NOSHOW_THRESHOLD - 1 ? 'WARNING' : 'WATCH',
      });
    }
    return { windowDays: days, from, to: todayStr(), items: out.sort((a, b) => b.noshowCount - a.noshowCount) };
  }

  /** 我的信用流水（P6） */
  async myCredit(userId: number) {
    const [user, logs] = await Promise.all([
      this.prisma.user.findUnique({ where: { id: userId } }),
      this.prisma.creditLog.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: 50 }),
    ]);
    return {
      balance: user?.creditScore ?? 0,
      suspendedUntil: user?.suspendedEnd ?? null,
      noshowInWindow: await this.prisma.noShowRecord.count({ where: { userId, consumed: false } }),
      threshold: RULE.NOSHOW_THRESHOLD,
      rules: {
        init: RULE.CREDIT_INIT,
        noShow: RULE.CREDIT_NO_SHOW,
        lateCancel: RULE.CREDIT_LATE_CANCEL,
        complete: RULE.CREDIT_COMPLETE,
        appealRollback: RULE.CREDIT_APPEAL_ROLLBACK,
        suspendDays: RULE.SUSPEND_DAYS,
        windowDays: RULE.SUSPEND_WINDOW_DAYS,
      },
      logs,
    };
  }

  /** 后台首页 KPI（B2 顶部四张卡） */
  async overview() {
    const today = todayStr();
    const [pending, todayApproved, todayRejected, appealsPending, todayBookings, noShowToday] = await Promise.all([
      this.prisma.booking.count({ where: { status: BOOKING_STATUS.PENDING } }),
      this.prisma.auditLog.count({ where: { action: '审批通过', createdAt: { gte: new Date(`${today}T00:00:00.000Z`) } } }),
      this.prisma.auditLog.count({ where: { action: '驳回预约', createdAt: { gte: new Date(`${today}T00:00:00.000Z`) } } }),
      this.prisma.appeal.count({ where: { status: 'PENDING' } }),
      this.prisma.booking.count({ where: { date: today } }),
      this.prisma.booking.count({ where: { date: today, status: BOOKING_STATUS.NO_SHOW } }),
    ]);
    // 爽约率按滚动 30 个自然日算：分母是已结束（COMPLETED + NO_SHOW）的预约，
    // 而不是全部预约——CANCELLED 的单从没占用过时段，放进去会把爽约率稀释成好看的数字。
    const from = addDays(today, -RULE.SUSPEND_WINDOW_DAYS);
    const [finished30, noshow30] = await Promise.all([
      this.prisma.booking.count({
        where: { date: { gte: from, lte: today }, status: { in: [BOOKING_STATUS.COMPLETED, BOOKING_STATUS.NO_SHOW] } },
      }),
      this.prisma.booking.count({ where: { date: { gte: from, lte: today }, status: BOOKING_STATUS.NO_SHOW } }),
    ]);
    return {
      date: today,
      pending,
      todayApproved,
      todayRejected,
      appealsPending,
      todayBookings,
      noShowToday,
      windowDays: RULE.SUSPEND_WINDOW_DAYS,
      noshowCount30d: noshow30,
      noshowRate: finished30 ? Number(((noshow30 / finished30) * 100).toFixed(1)) : 0,
    };
  }
}

import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../common/prisma.service';
import { AuditService } from '../../common/audit.service';
import { BOOKING_STATUS, RULE, addDays, formatHHMM, toInstant } from '../../config/rulecard';
import { CheckinService } from '../checkin/checkin.service';

/**
 * 定时任务（F-08 / F-09 / F-10 / F-11）：
 * 1) 待签到且超过「开始 + 20 分钟」→ NO_SHOW，信用 −10，释放时隙，记 1 次爽约
 * 2) 已签到且超过结束时间 → COMPLETED，信用 +1
 * 3) 爽约次数达阈值（滚动 30 自然日内未消费的 ≥3 次）→ 停权 14 天，并把这 3 次标记为「已消费」
 *
 * 为什么 3 次要被「消费」：停权 14 天比统计窗口 30 天短，如果不消费，解除当天
 * 同一批 3 条记录仍在窗口内 → 立刻再停权，形成死循环（附录 B F-10/F-11）。
 */
@Injectable()
export class NoShowService {
  private readonly logger = new Logger('NoShow');

  constructor(
    private readonly prisma: PrismaService,
    private readonly checkin: CheckinService,
    private readonly audit: AuditService,
  ) {}

  async sweep(now: Date = new Date()) {
    const noShow = await this.markNoShow(now);
    const completed = await this.markCompleted(now);
    const suspended = await this.releaseExpiredSuspensions(now);
    return { noShow, completed, suspensionsLifted: suspended };
  }

  private async markNoShow(now: Date) {
    const pending = await this.prisma.booking.findMany({ where: { status: BOOKING_STATUS.PENDING } });
    const expired = pending.filter((b) => toInstant(b.date, b.startMin + RULE.CHECKIN_GRACE_MINUTES).getTime() < now.getTime());
    let count = 0;

    for (const b of expired) {
      const result = await this.prisma.$transaction(async (tx) => {
        const fresh = await tx.booking.findUnique({ where: { id: b.id } });
        if (!fresh || fresh.status !== BOOKING_STATUS.PENDING) return null; // 期间已被签到/取消
        const updated = await tx.booking.update({
          where: { id: b.id },
          data: { status: BOOKING_STATUS.NO_SHOW, creditDelta: RULE.CREDIT_NO_SHOW },
        });
        await tx.bookingSlot.deleteMany({ where: { bookingId: b.id } });
        await tx.noShowRecord.upsert({
          where: { bookingId: b.id },
          create: { userId: b.userId, bookingId: b.id, occurredAt: now, consumed: false },
          update: {},
        });
        await this.applyCredit(tx, b.userId, RULE.CREDIT_NO_SHOW, 'NO_SHOW', b.id);
        return updated;
      });
      if (!result) continue;
      count++;
      await this.audit.write({
        actorRole: 'SYSTEM',
        action: '未签到释放',
        targetType: 'booking',
        targetId: b.code,
        summary: `状态 PENDING → NO_SHOW，释放 ${formatHHMM(b.startMin)}-${formatHHMM(b.endMin)}，信用 ${RULE.CREDIT_NO_SHOW}`,
      });
      await this.maybeSuspend(b.userId, now);
    }
    return count;
  }

  private async markCompleted(now: Date) {
    const alive = await this.prisma.booking.findMany({ where: { status: BOOKING_STATUS.CHECKED_IN } });
    const finished = alive.filter((b) => toInstant(b.date, b.endMin).getTime() < now.getTime());
    let count = 0;
    for (const b of finished) {
      const done = await this.prisma.$transaction(async (tx) => {
        const fresh = await tx.booking.findUnique({ where: { id: b.id } });
        if (!fresh || fresh.status !== BOOKING_STATUS.CHECKED_IN) return null;
        const updated = await tx.booking.update({
          where: { id: b.id },
          data: { status: BOOKING_STATUS.COMPLETED, completedAt: now, creditDelta: RULE.CREDIT_COMPLETE },
        });
        await this.checkin.markOccupancy(tx, b);
        await this.applyCredit(tx, b.userId, RULE.CREDIT_COMPLETE, 'COMPLETE', b.id);
        return updated;
      });
      if (!done) continue;
      count++;
      await this.audit.write({
        actorRole: 'SYSTEM',
        action: '结束释放',
        targetType: 'booking',
        targetId: b.code,
        summary: `状态 CHECKED_IN → COMPLETED，按时结束，信用 +${RULE.CREDIT_COMPLETE}`,
      });
    }
    return count;
  }

  /** 爽约计数达到阈值则停权，并把触发停权的这几条记录标为已消费 */
  async maybeSuspend(userId: number, now: Date = new Date()) {
    const from = addDays(now.toISOString().slice(0, 10), -RULE.SUSPEND_WINDOW_DAYS);
    const records = await this.prisma.noShowRecord.findMany({
      where: { userId, consumed: false, occurredAt: { gte: new Date(`${from}T00:00:00.000Z`) } },
      orderBy: { occurredAt: 'asc' },
    });
    if (records.length < RULE.NOSHOW_THRESHOLD) return null;

    const endAt = new Date(now.getTime() + RULE.SUSPEND_DAYS * 24 * 3600 * 1000);
    const suspension = await this.prisma.suspension.create({
      data: {
        userId,
        startAt: now,
        endAt,
        reason: `${RULE.SUSPEND_WINDOW_DAYS} 个自然日内累计爽约 ${records.length} 次（阈值 ${RULE.NOSHOW_THRESHOLD} 次）`,
      },
    });
    await this.prisma.user.update({ where: { id: userId }, data: { suspendedEnd: endAt } });
    await this.prisma.noShowRecord.updateMany({
      where: { id: { in: records.map((r) => r.id) } },
      data: { consumed: true, consumedAt: now, suspendedFor: suspension.id },
    });
    await this.audit.write({
      actorRole: 'SYSTEM',
      action: '停权',
      targetType: 'user',
      targetId: userId,
      summary: `停权至 ${endAt.toISOString()}，原因：${RULE.SUSPEND_WINDOW_DAYS} 天内爽约 ${records.length} 次；连续 3 次记录标记为已消费`,
    });
    return suspension;
  }

  /** 停权到期自动解除（C-12 / TC-28）：到期后计数归零，再爽约 1 次不会立即停权 */
  async releaseExpiredSuspensions(now: Date = new Date()) {
    const expired = await this.prisma.user.findMany({ where: { suspendedEnd: { lt: now } } });
    for (const u of expired) {
      await this.prisma.user.update({ where: { id: u.id }, data: { suspendedEnd: null } });
      await this.audit.write({
        actorRole: 'SYSTEM',
        action: '解除停权',
        targetType: 'user',
        targetId: u.id,
        summary: `停权到期自动解除（原截止 ${u.suspendedEnd?.toISOString()}），爽约计数已清零重算`,
      });
    }
    return expired.length;
  }

  private async applyCredit(tx: any, userId: number, delta: number, reason: string, refId?: number) {
    const user = await tx.user.findUnique({ where: { id: userId } });
    const next = Math.min(RULE.CREDIT_MAX, Math.max(RULE.CREDIT_MIN, user.creditScore + delta));
    await tx.user.update({ where: { id: userId }, data: { creditScore: next } });
    await tx.creditLog.create({ data: { userId, delta, balance: next, reason, refType: refId ? 'booking' : null, refId: refId ?? null } });
  }
}

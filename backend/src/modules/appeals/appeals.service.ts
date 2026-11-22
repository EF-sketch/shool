import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../common/prisma.service';
import { AuditService } from '../../common/audit.service';
import { Errors } from '../../common/errors';
import { BookingsService } from '../bookings/bookings.service';
import { BOOKING_STATUS, RULE } from '../../config/rulecard';

@Injectable()
export class AppealsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly bookings: BookingsService,
    private readonly audit: AuditService,
  ) {}

  /** 提申诉：只有「已爽约」的单可以申诉，同一单只能有一条待处理申诉 */
  async create(user: { id: number; role: string }, input: { bookingId: number; type: string; description: string; evidence?: string }) {
    const booking = await this.prisma.booking.findUnique({ where: { id: Number(input.bookingId) } });
    if (!booking) throw Errors.notFound('预约不存在');
    if (booking.userId !== user.id) throw Errors.forbidden('只能对自己的预约提出申诉');
    if (booking.status !== BOOKING_STATUS.NO_SHOW) throw Errors.stateInvalid('只有已爽约的预约可以申诉');

    const pending = await this.prisma.appeal.findFirst({ where: { bookingId: booking.id, status: 'PENDING' } });
    if (pending) throw Errors.stateInvalid('该预约已有待处理的申诉');

    const appeal = await this.prisma.appeal.create({
      data: {
        bookingId: booking.id,
        userId: user.id,
        type: input.type,
        description: input.description,
        evidence: input.evidence || null,
        status: 'PENDING',
      },
    });
    await this.audit.write({
      actorId: user.id,
      actorRole: user.role,
      action: '提交申诉',
      targetType: 'appeal',
      targetId: appeal.id,
      summary: `预约 ${booking.code} 申诉：${input.type}`,
    });
    return appeal;
  }

  async listMine(userId: number) {
    return this.prisma.appeal.findMany({ where: { userId }, orderBy: { createdAt: 'desc' } });
  }

  async listForAdmin(user: { id: number; role: string }, status = 'PENDING') {
    const where: any = status === 'ALL' ? {} : { status };
    if (user.role === 'VENUE_ADMIN') {
      const bound = await this.prisma.venueAdmin.findMany({ where: { userId: user.id }, select: { venueId: true } });
      const ids = bound.map((b) => b.venueId);
      const bookings = await this.prisma.booking.findMany({ where: { venueId: { in: ids } }, select: { id: true } });
      where.bookingId = { in: bookings.map((b) => b.id) };
    }
    return this.prisma.appeal.findMany({ where, orderBy: { createdAt: 'asc' }, include: { booking: true } });
  }

  /**
   * 处理申诉（C-13 / TC-26）：
   * 通过 → 撤销 NO_SHOW（回 CANCELLED）、信用 +10 回补、删掉这条爽约记录（次数 −1）；
   *        若因此未消费爽约次数低于阈值，则解除停权。
   * 驳回 → 只改状态，不动信用与次数。
   */
  async handle(handler: { id: number; role: string }, appealId: number, action: 'APPROVE' | 'REJECT', note?: string, ip?: string) {
    const appeal = await this.prisma.appeal.findUnique({ where: { id: appealId }, include: { booking: true } });
    if (!appeal) throw Errors.notFound('申诉不存在');
    if (appeal.status !== 'PENDING') throw Errors.stateInvalid('该申诉已处理');
    if (handler.role === 'VENUE_ADMIN') await this.bookings.assertVenueScope(handler.id, appeal.booking.venueId);

    if (action === 'REJECT') {
      const rejected = await this.prisma.appeal.update({
        where: { id: appealId },
        data: { status: 'REJECTED', handledBy: handler.id, handledAt: new Date(), handleNote: note || null },
      });
      await this.audit.write({
        actorId: handler.id,
        actorRole: handler.role,
        action: '驳回申诉',
        targetType: 'appeal',
        targetId: appealId,
        summary: `预约 ${appeal.booking.code} 申诉驳回：${note || '证据不足'}`,
        ip,
      });
      return rejected;
    }

    const result = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.appeal.update({
        where: { id: appealId },
        data: { status: 'APPROVED', handledBy: handler.id, handledAt: new Date(), handleNote: note || null },
      });
      await tx.booking.update({
        where: { id: appeal.bookingId },
        data: { status: BOOKING_STATUS.CANCELLED, cancelReason: `申诉成立：${note || appeal.type}`, creditDelta: RULE.CREDIT_APPEAL_ROLLBACK },
      });
      const record = await tx.noShowRecord.findUnique({ where: { bookingId: appeal.bookingId } });
      if (record) await tx.noShowRecord.delete({ where: { bookingId: appeal.bookingId } }); // 次数 −1

      const user = (await tx.user.findUnique({ where: { id: appeal.userId } }))!;
      const balance = Math.min(RULE.CREDIT_MAX, Math.max(RULE.CREDIT_MIN, user.creditScore + RULE.CREDIT_APPEAL_ROLLBACK));
      await tx.user.update({ where: { id: appeal.userId }, data: { creditScore: balance } });
      await tx.creditLog.create({
        data: { userId: appeal.userId, delta: RULE.CREDIT_APPEAL_ROLLBACK, balance, reason: 'APPEAL_ROLLBACK', refType: 'booking', refId: appeal.bookingId },
      });

      // 申诉成功后检查是否还应继续停权：
      // 剩下的未消费爽约次数 < 阈值 → 解除停权（并把这条停权记作已撤销）
      const remaining = await tx.noShowRecord.count({ where: { userId: appeal.userId, consumed: false } });
      let lifted = false;
      if (remaining < RULE.NOSHOW_THRESHOLD && user.suspendedEnd) {
        await tx.user.update({ where: { id: appeal.userId }, data: { suspendedEnd: null } });
        lifted = true;
      }
      return { appeal: updated, balance, remaining, lifted };
    });

    await this.audit.write({
      actorId: handler.id,
      actorRole: handler.role,
      action: '申诉成立',
      targetType: 'appeal',
      targetId: appealId,
      summary: `撤销 NO_SHOW，信用 +${RULE.CREDIT_APPEAL_ROLLBACK}，爽约次数 −1（剩余 ${result.remaining}）${result.lifted ? '，同时解除停权' : ''}`,
      ip,
    });
    return result;
  }
}

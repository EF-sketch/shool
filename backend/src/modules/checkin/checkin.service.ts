import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../common/prisma.service';
import { AuditService } from '../../common/audit.service';
import { Errors } from '../../common/errors';
import { BookingsService } from '../bookings/bookings.service';
import { BOOKING_STATUS, RULE, formatHHMM, toInstant } from '../../config/rulecard';

@Injectable()
export class CheckinService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly bookings: BookingsService,
    private readonly audit: AuditService,
  ) {}

  /**
   * 签到（C-10）：只接受 [start-15min, start+20min] 内的签到。
   * 支持两种方式：扫场地二维码（码里带 venueCode + bookingCode）或输入 6 位签到码。
   * 签到成功写入占用事实，供利用率统计（F-17）。
   */
  async checkin(user: { id: number; role: string }, input: { code?: string; bookingCode?: string }, ip?: string) {
    const raw = (input.bookingCode || input.code || '').toString().trim().toUpperCase();
    if (!raw) throw Errors.validation('缺少签到码');

    // 6 位数字签到码 = 预约单号后 6 位；完整单号也可直接使用
    const booking = raw.length === 6 ? await this.findByTail(raw) : await this.prisma.booking.findUnique({ where: { code: raw } });
    if (!booking) throw Errors.notFound('签到码无效');
    if (booking.userId !== user.id && user.role === 'STUDENT') throw Errors.forbidden('只能为自己的预约签到');

    if (booking.status !== BOOKING_STATUS.PENDING) {
      throw Errors.stateInvalid(`当前状态 ${booking.status} 不可签到`);
    }

    const startAt = toInstant(booking.date, booking.startMin);
    const openAt = toInstant(booking.date, booking.startMin - RULE.CHECKIN_EARLY_MINUTES);
    const closeAt = toInstant(booking.date, booking.startMin + RULE.CHECKIN_GRACE_MINUTES);
    const now = Date.now();
    if (now < openAt.getTime()) {
      throw Errors.checkinWindow(`签到窗口尚未开放，最早 ${formatHHMM(booking.startMin - RULE.CHECKIN_EARLY_MINUTES)} 可签到`, {
        opensAt: openAt.toISOString(),
      });
    }
    if (now > closeAt.getTime()) {
      throw Errors.checkinWindow(`已超过签到截止时间 ${formatHHMM(booking.startMin + RULE.CHECKIN_GRACE_MINUTES)}，请走申诉`, {
        closedAt: closeAt.toISOString(),
      });
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const b = await tx.booking.update({
        where: { id: booking.id },
        data: { status: BOOKING_STATUS.CHECKED_IN, checkinAt: new Date() },
      });
      await this.markOccupancy(tx, booking);
      return b;
    });

    await this.audit.write({
      actorId: user.id,
      actorRole: user.role,
      action: '扫码签到',
      targetType: 'booking',
      targetId: booking.code,
      summary: `状态 PENDING → CHECKED_IN，签到时间 ${new Date().toISOString()}`,
      ip,
    });
    return { ...this.bookings.toView(updated, '', ''), checkinAt: updated.checkinAt };
  }

  /** 写入占用事实（幂等：uk_occupancy 保证同一单同一格只计一次） */
  async markOccupancy(tx: any, booking: { id: number; venueId: number; date: string; startMin: number; endMin: number }) {
    for (let m = booking.startMin; m < booking.endMin; m += RULE.SLOT_MINUTES) {
      await tx.occupancyRecord.upsert({
        where: { uk_occupancy: { bookingId: booking.id, startMin: m } },
        create: { bookingId: booking.id, venueId: booking.venueId, date: booking.date, startMin: m },
        update: {},
      });
    }
  }

  private async findByTail(tail: string) {
    return this.prisma.booking.findFirst({ where: { code: { endsWith: tail } }, orderBy: { createdAt: 'desc' } });
  }
}

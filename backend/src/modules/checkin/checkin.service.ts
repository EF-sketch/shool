import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../common/prisma.service';
import { AuditService } from '../../common/audit.service';
import { Errors } from '../../common/errors';
import { BookingsService } from '../bookings/bookings.service';
import { BOOKING_STATUS, RULE, formatHHMM, toInstant, todayStr } from '../../config/rulecard';

@Injectable()
export class CheckinService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly bookings: BookingsService,
    private readonly audit: AuditService,
  ) {}

  /**
   * 签到（C-10）：只接受 [start-15min, start+20min] 内的签到。
   * 三种入口：
   *   ① 扫门牌二维码 → venueCode（A301）：由服务端找出「我在这个场地、此刻窗口正开着」的单
   *   ② 输入 6 位签到码（预约码后 6 位）
   *   ③ 直接给完整预约码
   * 无论哪一种，窗口与状态判定都在服务端做，前端只负责把码传上来。
   * 签到成功写入占用事实，供利用率统计（F-17）。
   */
  async checkin(
    user: { id: number; role: string },
    input: { code?: string; bookingCode?: string; venueCode?: string; photoUrl?: string },
    ip?: string,
  ) {
    const venueCode = this.normalizeVenueCode(input.venueCode);
    let booking: any;

    if (venueCode) {
      booking = await this.findByVenue(user, venueCode);
    } else {
      const raw = (input.bookingCode || input.code || '').toString().trim().toUpperCase();
      if (!raw) throw Errors.validation('缺少签到码');
      // 6 位数字签到码 = 预约单号后 6 位；完整单号也可直接使用
      booking = raw.length === 6 ? await this.findByTail(raw) : await this.prisma.booking.findUnique({ where: { code: raw } });
      if (!booking) throw Errors.notFound('签到码无效');
    }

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
        data: {
          status: BOOKING_STATUS.CHECKED_IN,
          checkinAt: new Date(),
          // 签到照片只是「到场证据」，落对象存储、库里存 URL（作业三任务 6：二进制不进库）
          checkinPhotoUrl: input.photoUrl ? String(input.photoUrl).slice(0, 255) : undefined,
        },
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

  /**
   * 门牌二维码里可能写成 `ZHIYUE|A301`、`A301` 或带空格的 `a301`，
   * 这里统一解析成场地编号；不是门牌码就返回空串（交给签到码分支）。
   */
  private normalizeVenueCode(raw?: string): string {
    const s = (raw || '').toString().trim();
    if (!s) return '';
    const m = s.match(/(?:^|\|)\s*([A-Za-z]{1,3}\d{1,3})\s*$/);
    return m ? m[1].toUpperCase() : '';
  }

  /**
   * 扫门牌 → 找出「我今天在这个场地、且此刻正处在签到窗口内」的那一单。
   * 找不到窗口内的单时，给出更具体的提示：有单但没到点 / 有单但已超时 / 压根没单。
   */
  private async findByVenue(user: { id: number; role: string }, venueCode: string) {
    const venue = await this.prisma.venue.findUnique({ where: { code: venueCode } });
    if (!venue) throw Errors.notFound(`没有编号为 ${venueCode} 的场地`);

    const today = todayStr();
    const mine = await this.prisma.booking.findMany({
      where: { userId: user.id, venueId: venue.id, date: today, status: BOOKING_STATUS.PENDING },
      orderBy: { startMin: 'asc' },
    });
    if (!mine.length) throw Errors.notFound(`今天在 ${venue.name} 没有你的待签到预约`);

    const now = Date.now();
    const inWindow = mine.find((b) => {
      const openAt = toInstant(b.date, b.startMin - RULE.CHECKIN_EARLY_MINUTES).getTime();
      const closeAt = toInstant(b.date, b.startMin + RULE.CHECKIN_GRACE_MINUTES).getTime();
      return now >= openAt && now <= closeAt;
    });
    if (inWindow) return inWindow;

    const next = mine.find((b) => toInstant(b.date, b.startMin - RULE.CHECKIN_EARLY_MINUTES).getTime() > now);
    if (next) {
      throw Errors.checkinWindow(
        `最早 ${formatHHMM(next.startMin - RULE.CHECKIN_EARLY_MINUTES)} 才能为 ${formatHHMM(next.startMin)} 这一单签到`,
        { opensAt: toInstant(next.date, next.startMin - RULE.CHECKIN_EARLY_MINUTES).toISOString() },
      );
    }
    const last = mine[0];
    throw Errors.checkinWindow(`今天在 ${venue.name} 的预约都已过签到截止时间 ${formatHHMM(last.startMin + RULE.CHECKIN_GRACE_MINUTES)}`, {
      closedAt: toInstant(last.date, last.startMin + RULE.CHECKIN_GRACE_MINUTES).toISOString(),
    });
  }
}

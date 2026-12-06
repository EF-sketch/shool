import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../common/prisma.service';
import { Errors } from '../../common/errors';
import { AuditService } from '../../common/audit.service';
import {
  BOOKING_STATUS,
  RULE,
  addDays,
  conflicts,
  formatHHMM,
  gridStarts,
  nowMinutes,
  todayStr,
  toInstant,
} from '../../config/rulecard';

export type SlotView = {
  startMin: number;
  endMin: number;
  start: string;
  end: string;
  status: 'AVAILABLE' | 'BOOKED' | 'ADJACENT' | 'MAINTENANCE' | 'CLOSED' | 'PAST';
  reason?: string;
  bookingCode?: string;
};

@Injectable()
export class VenuesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(query: { campus?: string; type?: string; keyword?: string; date?: string }) {
    const where: any = { status: 'ACTIVE' };
    // wx.request 会把 undefined 序列化成字符串 "undefined" 拼进查询串，
    // 直接拿来当条件会筛出 0 条（实测 /venues?type=undefined → 0 个场地），
    // 所以这里把空值与 "undefined"/"null" 一律当成「不过滤」。
    const clean = (v?: string) => {
      const s = (v || '').trim();
      return !s || s === 'undefined' || s === 'null' ? '' : s;
    };
    const campus = clean(query.campus);
    const type = clean(query.type);
    const keyword = clean(query.keyword);
    if (campus) where.campus = campus;
    if (type) where.type = type;
    if (keyword) {
      where.OR = [{ name: { contains: keyword } }, { code: { contains: keyword } }];
    }
    const venues = await this.prisma.venue.findMany({ where, orderBy: { code: 'asc' } });
    const date = query.date || todayStr();
    return Promise.all(
      venues.map(async (v) => {
        const slots = await this.availability(v.id, date);
        const free = slots.filter((s) => s.status === 'AVAILABLE');
        return {
          id: v.id,
          code: v.code,
          name: v.name,
          type: v.type,
          campus: v.campus,
          building: v.building,
          floor: v.floor,
          capacity: v.capacity,
          equipment: v.equipment,
          photoUrl: v.photoUrl || null,
          openStart: v.openStart,
          openEnd: v.openEnd,
          open: `${formatHHMM(v.openStart)}-${formatHHMM(v.openEnd)}`,
          date,
          availableCount: free.length,
          firstAvailable: free.length ? free[0].start : null,
        };
      }),
    );
  }

  async detail(venueId: number) {
    const venue = await this.prisma.venue.findUnique({ where: { id: venueId } });
    if (!venue) throw Errors.notFound('场地不存在');
    return venue;
  }

  /** 断言该管理员能管这个场地（对象级鉴权，C-02 / TC-21） */
  async assertCanManage(userId: number, role: string, venueId: number) {
    if (role === 'COLLEGE_ADMIN') return;
    const binding = await this.prisma.venueAdmin.findUnique({ where: { userId_venueId: { userId, venueId } } });
    if (!binding) throw Errors.forbidden('只能管理已绑定的场地');
  }

  /** 保证某天 28 个时隙存在（首次查询/预约时懒创建） */
  async ensureSlots(venueId: number, date: string) {
    const venue = await this.prisma.venue.findUnique({ where: { id: venueId } });
    if (!venue) throw Errors.notFound('场地不存在');
    const existing = await this.prisma.slot.findMany({ where: { venueId, date } });
    const have = new Set(existing.map((s) => s.startMin));
    const missing = gridStarts()
      .filter((m) => m >= venue.openStart && m + RULE.SLOT_MINUTES <= venue.openEnd && !have.has(m))
      .map((m) => ({ venueId, date, startMin: m, endMin: m + RULE.SLOT_MINUTES, status: 'OPEN' }));
    if (missing.length) await this.prisma.slot.createMany({ data: missing });
    return this.prisma.slot.findMany({ where: { venueId, date }, orderBy: { startMin: 'asc' } });
  }

  /**
   * 空档查询：把「已被占」「维护/关闭」「已过时」「挨着别人不足 30 分钟」四类分开标
   * 前端只画四种颜色，判定规则全部在服务端（AI 不参与「有没有空位」）。
   */
  async availability(venueId: number, date: string): Promise<SlotView[]> {
    const venue = await this.prisma.venue.findUnique({ where: { id: venueId } });
    if (!venue) throw Errors.notFound('场地不存在');
    const slots = await this.ensureSlots(venueId, date);

    const bookings = await this.prisma.booking.findMany({
      where: { venueId, date, status: { in: [BOOKING_STATUS.PENDING, BOOKING_STATUS.CHECKED_IN, BOOKING_STATUS.COMPLETED] } },
      select: { code: true, startMin: true, endMin: true },
    });

    const today = todayStr();
    const nowMin = nowMinutes();

    return slots.map((s) => {
      const start = s.startMin;
      const end = s.endMin;
      const base = { startMin: start, endMin: end, start: formatHHMM(start), end: formatHHMM(end) };

      const hit = bookings.find((b) => start >= b.startMin && start < b.endMin);
      if (hit) return { ...base, status: 'BOOKED' as const, bookingCode: hit.code, reason: '该时段已被预约' };

      if (s.status === 'MAINTENANCE') return { ...base, status: 'MAINTENANCE' as const, reason: '维护窗口内，不可预约' };
      if (s.status === 'CLOSED') return { ...base, status: 'CLOSED' as const, reason: '该时段已关闭' };

      if (date < today || (date === today && start <= nowMin)) {
        return { ...base, status: 'PAST' as const, reason: '已过时' };
      }

      const near = bookings.find((b) => conflicts(b.startMin, b.endMin, start, end));
      if (near) {
        return {
          ...base,
          status: 'ADJACENT' as const,
          reason: `与 ${formatHHMM(near.startMin)}-${formatHHMM(near.endMin)} 的预约间隔不足 ${RULE.ADJACENT_GAP_MINUTES} 分钟`,
        };
      }
      return { ...base, status: 'AVAILABLE' as const };
    });
  }

  /** 新增维护窗口：把窗口内的时隙置 MAINTENANCE，并统计受影响的已预约单（F-16 / C-07） */
  async createMaintenance(
    user: { id: number; role: string },
    venueId: number,
    body: { date: string; start: string; end: string; reason: string },
    ip?: string,
  ) {
    await this.assertCanManage(user.id, user.role, venueId);
    const venue = await this.prisma.venue.findUnique({ where: { id: venueId } });
    if (!venue) throw Errors.notFound('场地不存在');

    const startMin = parseStrictTime(body.start);
    const endMin = parseStrictTime(body.end);
    if (endMin <= startMin) throw Errors.timeInvalid('维护窗口的结束必须晚于开始');
    if (startMin < venue.openStart || endMin > venue.openEnd) {
      throw Errors.timeInvalid(`维护窗口必须落在开放时间 ${formatHHMM(venue.openStart)}—${formatHHMM(venue.openEnd)} 内`);
    }

    await this.ensureSlots(venueId, body.date);
    const affected = await this.prisma.booking.findMany({
      where: {
        venueId,
        date: body.date,
        status: { in: [BOOKING_STATUS.PENDING, BOOKING_STATUS.CHECKED_IN] },
        startMin: { lt: endMin },
        endMin: { gt: startMin },
      },
      select: { code: true, startMin: true, endMin: true },
    });

    const record = await this.prisma.maintenanceWindow.create({
      data: { venueId, date: body.date, startMin, endMin, reason: body.reason, createdBy: user.id, status: 'EFFECTIVE' },
    });
    await this.prisma.slot.updateMany({
      where: { venueId, date: body.date, startMin: { gte: startMin, lt: endMin } },
      data: { status: 'MAINTENANCE' },
    });

    await this.audit.write({
      actorId: user.id,
      actorRole: user.role,
      action: '新增维护窗口',
      targetType: 'venue',
      targetId: venueId,
      summary: `${venue.code} ${body.date} ${body.start}-${body.end} ${body.reason}，影响 ${affected.length} 单`,
      ip,
    });
    return { ...record, affectedBookings: affected };
  }

  /** 手动开关某个时隙（后台 B1 的表格式操作） */
  /** 场地图片：只存 URL（对象存储返回的地址），不存二进制 */
  async setPhoto(user: { id: number; role: string }, venueId: number, photoUrl: string, ip?: string) {
    await this.assertCanManage(user.id, user.role, venueId);
    const updated = await this.prisma.venue.update({ where: { id: venueId }, data: { photoUrl } });
    await this.audit.write({
      actorId: user.id,
      actorRole: user.role,
      action: '更新场地图片',
      targetType: 'venue',
      targetId: venueId,
      summary: photoUrl,
      ip,
    });
    return updated;
  }

  async setSlotStatus(    user: { id: number; role: string },
    venueId: number,
    body: { date: string; startMin: number; status: 'OPEN' | 'CLOSED' },
    ip?: string,
  ) {
    await this.assertCanManage(user.id, user.role, venueId);
    await this.ensureSlots(venueId, body.date);
    const slot = await this.prisma.slot.findUnique({
      where: { uk_slot: { venueId, date: body.date, startMin: body.startMin } },
    });
    if (!slot) throw Errors.notFound('时隙不存在');
    const rooms = await this.prisma.bookingSlot.count({ where: { venueId, date: body.date, startMin: body.startMin } });
    if (body.status === 'CLOSED' && rooms > 0) throw Errors.slotConflict({ reason: '该时隙已有预约占用，不能关闭' });
    const updated = await this.prisma.slot.update({ where: { id: slot.id }, data: { status: body.status } });
    await this.audit.write({
      actorId: user.id,
      actorRole: user.role,
      action: '调整开放时段',
      targetType: 'slot',
      targetId: slot.id,
      summary: `${body.date} ${formatHHMM(body.startMin)} 置为 ${body.status}`,
      ip,
    });
    return updated;
  }

  async maintenanceList(venueId: number, date?: string) {
    return this.prisma.maintenanceWindow.findMany({
      where: { venueId, ...(date ? { date } : {}), status: 'EFFECTIVE' },
      orderBy: [{ date: 'asc' }, { startMin: 'asc' }],
    });
  }
}

function parseStrictTime(text: string): number {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(text || '').trim());
  if (!m) throw Errors.timeInvalid('时间格式必须为 HH:MM');
  return Number(m[1]) * 60 + Number(m[2]);
}

export { addDays, toInstant };

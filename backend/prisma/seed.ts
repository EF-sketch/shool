/**
 * 初始化数据（作业二/三共用）
 * 运行：pnpm db:seed
 * 内容：5 个场地、3 类角色 9 个账号、前后各 10 天的时隙、近 7 天的历史预约（用于统计与爽约名单）。
 * 幂等：先按顺序清空业务表再写入，本地反复跑不会叠加脏数据。
 */
// 与 src/main.ts 同理：PrismaClient 一构造就要读 DATABASE_URL，
// 晚一步加载 .env 就会报 P1012「Environment variable not found: DATABASE_URL」
import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { syncRuleCard } from '../src/config/rulecard-db';

const prisma = new PrismaClient();

const RULE = {
  SLOT: Number(process.env.SLOT_MINUTES || 30),
  OPEN_START: Number(process.env.OPEN_START_MIN || 480),
  OPEN_END: Number(process.env.OPEN_END_MIN || 1320),
};

function fmt(date: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}
function addDays(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12));
  dt.setUTCDate(dt.getUTCDate() + n);
  return dt.toISOString().slice(0, 10);
}
function hhmm(min: number) {
  return `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
}

async function main() {
  console.log('清空旧数据 …');
  await prisma.occupancyRecord.deleteMany();
  await prisma.bookingSlot.deleteMany();
  await prisma.noShowRecord.deleteMany();
  await prisma.appeal.deleteMany();
  await prisma.booking.deleteMany();
  await prisma.creditLog.deleteMany();
  await prisma.suspension.deleteMany();
  await prisma.maintenanceWindow.deleteMany();
  await prisma.slot.deleteMany();
  await prisma.venueAdmin.deleteMany();
  await prisma.auditLog.deleteMany();
  await prisma.user.deleteMany();
  await prisma.venue.deleteMany();

  console.log('写入场地 …');
  console.log('写入规则卡参数镜像 …');
  await syncRuleCard(prisma);
  const venueSeed = [
    { code: 'A301', name: '图书馆 A301 研讨室', type: '研讨室', campus: '东校区', building: '图书馆', floor: '3 层', capacity: 6, equipment: '投影 / 白板 / 空调', openStart: 480, openEnd: 1320 },
    { code: 'A302', name: '图书馆 A302 自习位', type: '自习位', campus: '东校区', building: '图书馆', floor: '3 层', capacity: 1, equipment: '插座 / 台灯', openStart: 420, openEnd: 1380 },
    { code: 'B205', name: '学生活动中心 B205', type: '研讨室', campus: '东校区', building: '学生活动中心', floor: '2 层', capacity: 10, equipment: '沙发区 / 白板', openStart: 480, openEnd: 1320 },
    { code: 'G3', name: '体育馆 3 号球场', type: '球场', campus: '东校区', building: '体育馆', floor: '1 层', capacity: 4, equipment: '羽毛球 / 半场', openStart: 360, openEnd: 1320 },
    { code: 'C102', name: '艺术楼 C102 琴房', type: '琴房', campus: '东校区', building: '艺术楼', floor: '1 层', capacity: 2, equipment: '立式钢琴', openStart: 540, openEnd: 1260 },
  ];
  const venues: any[] = [];
  for (const v of venueSeed) venues.push(await prisma.venue.create({ data: v }));

  console.log('写入账号 …');
  const pwd = await bcrypt.hash('zhijue@123', 10);
  const users = {
    college: await prisma.user.create({
      data: { studentNo: '2024000001', name: '惠老师', phone: '13800000001', passwordHash: pwd, role: 'COLLEGE_ADMIN' },
    }),
    venueAdmin: await prisma.user.create({
      data: { studentNo: '2024000002', name: '陈馆员', phone: '13800000002', passwordHash: pwd, role: 'VENUE_ADMIN' },
    }),
    students: [] as any[],
  };
  const studentSeed = [
    { studentNo: '202425001431', name: '李明', phone: '13811116612' },
    { studentNo: '202425001432', name: '王芳', phone: '13922222043' },
    { studentNo: '202425001433', name: '陈晨', phone: '13733338890' },
    { studentNo: '202425001434', name: '孙浩', phone: '13644441177' },
    { studentNo: '202425001435', name: '周雨', phone: '13555550321' },
    { studentNo: '202425001436', name: '郑楠', phone: '13466664408' },
  ];
  for (const s of studentSeed) {
    users.students.push(await prisma.user.create({ data: { ...s, passwordHash: pwd, role: 'STUDENT' } }));
  }
  // 场地管理员绑定 A301 / A302 / B205
  for (const v of venues.slice(0, 3)) {
    await prisma.venueAdmin.create({ data: { userId: users.venueAdmin.id, venueId: v.id } });
  }

  console.log('写入时隙（前后各 10 天）…');
  const today = fmt(new Date());
  let slotCount = 0;
  for (const v of venues) {
    for (let d = -10; d <= 10; d++) {
      const date = addDays(today, d);
      const rows: any[] = [];
      for (let m = v.openStart; m + RULE.SLOT <= v.openEnd; m += RULE.SLOT) {
        rows.push({ venueId: v.id, date, startMin: m, endMin: m + RULE.SLOT, status: 'OPEN' });
      }
      await prisma.slot.createMany({ data: rows });
      slotCount += rows.length;
    }
  }

  console.log('写入历史预约（近 6 天，覆盖已完成/爽约/取消三种状态）…');
  const statuses = ['COMPLETED', 'COMPLETED', 'COMPLETED', 'NO_SHOW', 'CANCELLED', 'COMPLETED'];
  let seq = 0;
  for (let d = -6; d <= -1; d++) {
    const date = addDays(today, d);
    for (let i = 0; i < 6; i++) {
      const v = venues[i % venues.length];
      const student = users.students[(i + Math.abs(d)) % users.students.length];
      const startMin = v.openStart + ((i % 6) * 2 + 1) * RULE.SLOT;
      const endMin = startMin + 2 * RULE.SLOT;
      if (endMin > v.openEnd) continue;
      const status = statuses[i % statuses.length];
      seq++;
      const code = `ZY${date.replace(/-/g, '')}${String(seq).padStart(6, '0')}`;
      const booking = await prisma.booking.create({
        data: {
          code,
          userId: student.id,
          venueId: v.id,
          date,
          startMin,
          endMin,
          people: 2 + (i % 3),
          purpose: ['小组讨论', '项目评审', '练琴', '自习', '班级活动', '社团招新'][i % 6],
          status,
          creditDelta: status === 'NO_SHOW' ? -10 : status === 'COMPLETED' ? 1 : 0,
        },
      });
      if (status !== 'CANCELLED') {
        for (let m = startMin; m < endMin; m += RULE.SLOT) {
          await prisma.occupancyRecord.create({ data: { bookingId: booking.id, venueId: v.id, date, startMin: m } });
        }
      } else {
        for (let m = startMin; m < endMin; m += RULE.SLOT) {
          await prisma.bookingSlot
            .create({ data: { bookingId: booking.id, venueId: v.id, date, startMin: m, slotId: 0 } })
            .catch(() => undefined);
        }
        await prisma.bookingSlot.deleteMany({ where: { bookingId: booking.id } });
      }
      if (status === 'NO_SHOW') {
        await prisma.noShowRecord.create({ data: { userId: student.id, bookingId: booking.id } });
        await prisma.creditLog.create({
          data: { userId: student.id, delta: -10, balance: 90, reason: 'NO_SHOW', refType: 'booking', refId: booking.id },
        });
      }
      if (status === 'COMPLETED') {
        await prisma.creditLog.create({
          data: { userId: student.id, delta: 1, balance: 100, reason: 'COMPLETE', refType: 'booking', refId: booking.id },
        });
      }
    }
  }

  // 让爽约名单有层次：给王芳再补 2 次爽约（累计 3 次 → 触发停权示例）
  const wang = users.students[1];
  const extra = await prisma.booking.findMany({ where: { userId: wang.id, status: 'NO_SHOW' }, take: 1 });
  if (extra.length) {
    for (let k = 0; k < 2; k++) {
      const date = addDays(today, -3 - k);
      const v = venues[k];
      const code = `ZY${date.replace(/-/g, '')}9${k}0001`;
      const b = await prisma.booking.create({
        data: {
          code,
          userId: wang.id,
          venueId: v.id,
          date,
          startMin: v.openStart + 6 * RULE.SLOT,
          endMin: v.openStart + 8 * RULE.SLOT,
          status: 'NO_SHOW',
          creditDelta: -10,
        },
      });
      await prisma.noShowRecord.create({ data: { userId: wang.id, bookingId: b.id } });
    }
  }
  const wangNoshow = await prisma.noShowRecord.count({ where: { userId: wang.id, consumed: false } });
  if (wangNoshow >= 3) {
    const endAt = new Date(Date.now() + 14 * 24 * 3600 * 1000);
    await prisma.user.update({ where: { id: wang.id }, data: { suspendedEnd: endAt, creditScore: 70 } });
    const recs = await prisma.noShowRecord.findMany({ where: { userId: wang.id, consumed: false }, take: 3 });
    const sp = await prisma.suspension.create({
      data: { userId: wang.id, startAt: new Date(), endAt, reason: '30 个自然日内累计爽约 3 次（阈值 3 次）' },
    });
    await prisma.noShowRecord.updateMany({ where: { id: { in: recs.map((r) => r.id) } }, data: { consumed: true, consumedAt: new Date(), suspendedFor: sp.id } });
  }

  // 明天 A301 的 10:00-11:00 预置一条待审批单，方便演示「时段冲突」与后台审批
  const a301 = venues[0];
  const tomorrow = addDays(today, 1);
  await prisma.booking.create({
    data: {
      code: `ZY${tomorrow.replace(/-/g, '')}000001`,
      userId: users.students[0].id,
      venueId: a301.id,
      date: tomorrow,
      startMin: 600,
      endMin: 660,
      people: 4,
      purpose: '小组讨论',
      status: 'PENDING',
    },
  });
  const slot10 = await prisma.slot.findFirst({ where: { venueId: a301.id, date: tomorrow, startMin: 600 } });
  const slot1030 = await prisma.slot.findFirst({ where: { venueId: a301.id, date: tomorrow, startMin: 630 } });
  const pending = await prisma.booking.findFirst({ where: { code: `ZY${tomorrow.replace(/-/g, '')}000001` } });
  await prisma.bookingSlot.createMany({
    data: [
      { bookingId: pending!.id, venueId: a301.id, date: tomorrow, startMin: 600, slotId: slot10!.id },
      { bookingId: pending!.id, venueId: a301.id, date: tomorrow, startMin: 630, slotId: slot1030!.id },
    ],
  });

  // 维护窗口示例：A301 明天 12:00-13:00 日常消杀
  await prisma.maintenanceWindow.create({
    data: { venueId: a301.id, date: tomorrow, startMin: 720, endMin: 780, reason: '日常消杀', createdBy: users.venueAdmin.id },
  });
  await prisma.slot.updateMany({ where: { venueId: a301.id, date: tomorrow, startMin: { gte: 720, lt: 780 } }, data: { status: 'MAINTENANCE' } });

  // 「打开小程序就能演示签到」：给李明造一条此刻正处在签到窗口内的预约
  // 签到窗口是 [开始-15 分钟, 开始+20 分钟]，所以取当前所在的半小时格子；
  // 如果当前已经过了格子起点 20 分钟以上，就挪到下一个格子（此时处在「开始前」的窗口内）
  const nowDate = new Date();
  const nowMin = nowDate.getHours() * 60 + nowDate.getMinutes();
  let demoStart = Math.floor(nowMin / RULE.SLOT) * RULE.SLOT;
  if (nowMin - demoStart > 19) demoStart += RULE.SLOT;
  if (demoStart + 60 > RULE.OPEN_END) demoStart = RULE.OPEN_END - 60;
  const demoVenue = venues[1] || venues[0];
  const demoCode = `ZY${today.replace(/-/g, '')}000900`;
  const demoBooking = await prisma.booking.create({
    data: {
      code: demoCode,
      userId: users.students[0].id,
      venueId: demoVenue.id,
      date: today,
      startMin: demoStart,
      endMin: demoStart + 60,
      people: 2,
      purpose: '签到演示',
      status: 'PENDING',
    },
  });
  const demoSlots = await prisma.slot.findMany({
    where: { venueId: demoVenue.id, date: today, startMin: { gte: demoStart, lt: demoStart + 60 } },
    orderBy: { startMin: 'asc' },
  });
  await prisma.bookingSlot.createMany({
    data: demoSlots.map((s) => ({ bookingId: demoBooking.id, venueId: demoVenue.id, date: today, startMin: s.startMin, slotId: s.id })),
  });

  const counts = {
    venues: await prisma.venue.count(),
    users: await prisma.user.count(),
    slots: await prisma.slot.count(),
    bookings: await prisma.booking.count(),
    occupancy: await prisma.occupancyRecord.count(),
    noshow: await prisma.noShowRecord.count(),
  };
  console.log('初始化完成：', counts);
  console.log('账号（密码统一 zhijue@123）：');
  console.log('  学院管理员 2024000001 惠老师');
  console.log('  场地管理员 2024000002 陈馆员（A301/A302/B205）');
  console.log('  学生 202425001431 李明 / …1435 周雨 等 6 人');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());

/**
 * 作业二验收用例（TC-01 ~ TC-28），直接跑在真实 HTTP 接口 + 真实数据库上。
 * 运行：pnpm test
 *
 * 用例编号与《需求说明书》第 5 章表 5-1 一致，答辩时逐条对照。
 * 说明：TC-09 / TC-10 的"间隔恰好 30 分钟"按规则卡第 3 项（需间隔 30 分钟）解释为
 * 「前一单结束到后一单开始正好 30 分钟」，与规则卡一致（详见 docs/ai-log.md A-08）。
 */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import * as bcrypt from 'bcryptjs';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/common/prisma.service';
import { addDays, formatHHMM, nowMinutes, todayStr } from '../src/config/rulecard';

jest.setTimeout(60000);

let app: INestApplication;
let prisma: PrismaService;
let http: any;

const T: Record<string, string> = {};
const id: Record<string, number> = {};
const venue: Record<string, number> = {};
const D = { today: todayStr(), d1: '', d2: '', d3: '', d4: '', d5: '', d6: '' };

/**
 * 「现在正处于签到窗口」的网格起点。
 *
 * 为什么直接取当前网格、不再在 [openStart, openEnd] 里搜：
 * 签到窗口是 [start-15min, start+20min]，只要 start = 当前网格，窗口必然包含「现在」。
 * 旧实现只在 08:00—22:00 里找，深夜跑测试时找不到就把 start 夹回 21:30，
 * 于是窗口早关了、签到直接 400——白天绿、深夜红的假失败就是这么来的。
 * 用例是直接写库造单（seedBooking），不经过「下单必须未来时间」的校验，
 * 所以这里也不必受开放时间限制。
 */
function startInCheckinWindow(_openStart = 480, _openEnd = 1440) {
  const now = nowMinutes();
  const grid = Math.floor(now / 30) * 30;
  // 签到窗口是 [start-15, start+20]。当前格子只在 now-Grid ≤ 20 时还开着；
  // 超过 20 分钟（每半小时的 :21—:29）就得用下一格——它的窗口 [G+15, G+50] 同样包含现在。
  const candidate = now - grid <= 20 ? grid : grid + 30;
  // 23:51—23:59 这 9 分钟里，当天已没有任何网格的签到窗口还开着，返回 -1 让用例跳过
  if (candidate + 30 > 1440) return -1;
  return candidate;
}

/** 找一个「已经超过签到截止（start+20）」的网格起点；深夜没有更早的格子时返回 0 点那格 */
function startAlreadyExpired(_openStart = 0) {
  const now = nowMinutes();
  const candidate = Math.floor((now - 25) / 30) * 30;
  return candidate >= 0 ? candidate : 0;
}

function auth(token: string) {
  return { Authorization: `Bearer ${token}` };
}

/** 直接写库造既有预约（模拟"别人已经占了这一段"的现场状态） */
async function seedBooking(opts: {
  venueId: number;
  date: string;
  startMin: number;
  endMin: number;
  userId: number;
  status?: string;
  code?: string;
}) {
  const code = opts.code || `ZY${opts.date.replace(/-/g, '')}${String(Math.floor(Math.random() * 900000) + 100000)}`;
  const booking = await prisma.booking.create({
    data: {
      code,
      userId: opts.userId,
      venueId: opts.venueId,
      date: opts.date,
      startMin: opts.startMin,
      endMin: opts.endMin,
      status: opts.status || 'PENDING',
      people: 2,
      purpose: '造数',
    },
  });
  for (let m = opts.startMin; m < opts.endMin; m += 30) {
    const slot = await prisma.slot.findFirst({ where: { venueId: opts.venueId, date: opts.date, startMin: m } });
    if (slot) {
      // 造数用的单可能与人造场景重叠，占位失败可以忽略（uk_booking_slot 是真实业务约束）
      await prisma.bookingSlot
        .create({ data: { bookingId: booking.id, venueId: opts.venueId, date: opts.date, startMin: m, slotId: slot.id } })
        .catch(() => undefined);
    }
  }
  return booking;
}

/** 提前把时隙铺好：口径与 VenuesService.ensureSlots 一致（开放时间内的 30 分钟网格，状态 OPEN） */
async function seedSlots(venueId: number, openStart: number, openEnd: number, date: string) {
  const rows: any[] = [];
  for (let m = openStart; m + 30 <= openEnd; m += 30) rows.push({ venueId, date, startMin: m, endMin: m + 30, status: 'OPEN' });
  await prisma.slot.createMany({ data: rows });
}

/** 复用接口自身的能力保证时隙存在（鉴权用学院管理员） */
async function ensureSlots(venueId: number, date: string) {
  await request(http).get(`/api/venues/${venueId}/availability?date=${date}`).set(auth(T.ca)).expect(200);
}

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = moduleRef.createNestApplication();
  app.setGlobalPrefix('api');
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, transformOptions: { enableImplicitConversion: true } }));
  await app.init();
  http = app.getHttpServer();
  prisma = app.get(PrismaService);

  D.d1 = addDays(D.today, 1);
  D.d2 = addDays(D.today, 2);
  D.d3 = addDays(D.today, 3);
  D.d4 = addDays(D.today, 4);
  D.d5 = addDays(D.today, 5);
  D.d6 = addDays(D.today, 6);

  // 场地
  const a301 = await prisma.venue.create({
    data: { code: 'A301', name: '图书馆 A301 研讨室', type: '研讨室', campus: '东校区', building: '图书馆', floor: '3 层', capacity: 6, equipment: '投影', openStart: 480, openEnd: 1320 },
  });
  const b205 = await prisma.venue.create({
    data: { code: 'B205', name: '学生活动中心 B205', type: '研讨室', campus: '东校区', building: '活动中心', floor: '2 层', capacity: 10, equipment: '白板', openStart: 480, openEnd: 1320 },
  });
  const c102 = await prisma.venue.create({
    data: { code: 'C102', name: '艺术楼 C102 琴房', type: '琴房', campus: '东校区', building: '艺术楼', floor: '1 层', capacity: 2, equipment: '钢琴', openStart: 540, openEnd: 1260 },
  });
  venue.a301 = a301.id;
  venue.b205 = b205.id;
  venue.c102 = c102.id;

  const pwd = await bcrypt.hash('zhijue@123', 10);
  const mk = async (studentNo: string, name: string, role: string, phone: string) =>
    prisma.user.create({ data: { studentNo, name, role, phone, passwordHash: pwd } });
  const s1 = await mk('202425001431', '李明', 'STUDENT', '13811116612');
  const s2 = await mk('202425001432', '王芳', 'STUDENT', '13922222043');
  const s3 = await mk('202425001433', '陈晨', 'STUDENT', '13733338890');
  const va = await mk('2024000002', '陈馆员', 'VENUE_ADMIN', '13800000002');
  const ca = await mk('2024000001', '惠老师', 'COLLEGE_ADMIN', '13800000001');
  id.s1 = s1.id;
  id.s2 = s2.id;
  id.s3 = s3.id;
  id.va = va.id;
  id.ca = ca.id;
  // 场地管理员只绑定 A301：用于 TC-21「跨场地 403」
  await prisma.venueAdmin.create({ data: { userId: va.id, venueId: a301.id } });

  // 时隙：三块场地 × 今天起 7 天，全部提前铺好（与线上 ensureSlots 口径一致）
  for (const v of [a301, b205, c102]) {
    for (let d = 0; d <= 6; d++) await seedSlots(v.id, v.openStart, v.openEnd, addDays(D.today, d));
  }

  // 维护窗口：A301 明天 12:00-13:00（TC-15）
  await prisma.maintenanceWindow.create({
    data: { venueId: a301.id, date: D.d1, startMin: 720, endMin: 780, reason: '日常消杀', createdBy: va.id },
  });
  await prisma.slot.updateMany({ where: { venueId: a301.id, date: D.d1, startMin: { gte: 720, lt: 780 } }, data: { status: 'MAINTENANCE' } });

  // 登录拿 token
  for (const [key, no] of Object.entries({ s1: '202425001431', s2: '202425001432', s3: '202425001433', va: '2024000002', ca: '2024000001' })) {
    const res = await request(http).post('/api/auth/login').send({ studentNo: no, password: 'zhijue@123' }).expect(201);
    T[key] = res.body.token;
  }

  // TC-18 需要 10 个「不同的人」同时抢同一格，否则同一用户重复提交会命中幂等分支
  (T as any).con = [];
  for (let i = 0; i < 10; i++) {
    const no = `2024250016${String(i + 1).padStart(2, '0')}`;
    await mk(no, `并发同学${i + 1}`, 'STUDENT', `138000003${String(i + 1).padStart(2, '0')}`);
    const res = await request(http).post('/api/auth/login').send({ studentNo: no, password: 'zhijue@123' }).expect(201);
    (T as any).con.push(res.body.token);
  }
});

afterAll(async () => {
  await app?.close();
});

describe('TC-01 ~ TC-06 正常场景', () => {
  it('TC-01 学生登录返回 token 与我方身份', async () => {
    const res = await request(http).post('/api/auth/login').send({ studentNo: '202425001431', password: 'zhijue@123' }).expect(201);
    expect(res.body.token).toBeTruthy();
    expect(res.body.user.role).toBe('STUDENT');
    expect(res.body.user.creditScore).toBe(100);
  });

  it('TC-02 空档查询：返回当天 28 个时隙，且标出已被预约的格子', async () => {
    await ensureSlots(venue.a301, D.d2);
    await seedBooking({ venueId: venue.a301, date: D.d2, startMin: 540, endMin: 600, userId: id.s2 });
    const res = await request(http).get(`/api/venues/${venue.a301}/availability?date=${D.d2}`).set(auth(T.s1)).expect(200);
    expect(res.body.length).toBe(28);
    const nine = res.body.find((s: any) => s.startMin === 540);
    expect(nine.status).toBe('BOOKED');
    // 09:30 属于这一单本身 → BOOKED；10:00 虽没被占，但与前单间隔不足 30 分钟 → ADJACENT（不可约）
    const occupied = res.body.find((s: any) => s.startMin === 570);
    expect(occupied.status).toBe('BOOKED');
    const adjacent = res.body.find((s: any) => s.startMin === 600);
    expect(adjacent.status).toBe('ADJACENT');
  });

  it('TC-03 提交预约成功：状态 PENDING，返回单号与时长', async () => {
    const res = await request(http)
      .post('/api/bookings')
      .set(auth(T.s1))
      .send({ venueId: venue.a301, date: D.d1, start: '10:00', end: '11:00', people: 3, purpose: '小组讨论' })
      .expect(201);
    expect(res.body.status).toBe('PENDING');
    expect(res.body.code).toMatch(/^ZY\d{8}\d{6}$/);
    expect(res.body.durationMinutes).toBe(60);
    id.booking = res.body.id;
  });

  it('TC-04 我的预约列表按状态过滤，能查到刚提交的单', async () => {
    const res = await request(http).get('/api/bookings/mine?status=PENDING').set(auth(T.s1)).expect(200);
    expect(res.body.items.some((b: any) => b.id === id.booking)).toBe(true);
    expect(res.body.items[0].checkinDeadline).toBeTruthy();
  });

  it('TC-05 AI 搜索把自然语言翻译成结构化条件，并回到规则引擎查空档', async () => {
    const res = await request(http)
      .post('/api/ai/search')
      .set(auth(T.s1))
      .send({ text: '明天下午三点，两个人，安静点的地方' })
      .expect(201);
    expect(res.body.parsed.date).toBe(D.d1);
    expect(res.body.parsed.start).toBe('15:00');
    expect(res.body.parsed.people).toBe(2);
    expect(res.body.venues.length).toBeGreaterThan(0);
    expect(res.body.boundary).toContain('AI');
    // 原句没说用多久 → 必须追问，而不是默默按 1 小时算
    expect(res.body.clarify.needed).toBe(true);
    expect(res.body.clarify.slot).toBe('duration');
    expect(res.body.clarify.options.length).toBe(3);
  });

  it('TC-05b 槽位补齐后不再追问，并对同一时段给出 3 个带理由的候选', async () => {
    const res = await request(http)
      .post('/api/ai/search')
      .set(auth(T.s1))
      .send({ text: '明天下午两点，两小时，研讨室' })
      .expect(201);
    expect(res.body.clarify.needed).toBe(false);
    expect(res.body.venues.length).toBeGreaterThan(0);
    expect(res.body.venues.length).toBeLessThanOrEqual(3);
    for (const v of res.body.venues) {
      expect(typeof v.reason).toBe('string');
      expect(v.reason.length).toBeGreaterThan(0);
      expect(typeof v.available).toBe('boolean');
    }
  });

  it('TC-05c AI 候选里的不可约场地会说明原因，照它下单仍被同一套校验拒绝', async () => {
    // 先在 A301 造一单占住 14:00-15:00，让 AI 的候选里出现「不可约 + 原因」
    await ensureSlots(venue.a301, D.d1);
    await seedBooking({ venueId: venue.a301, date: D.d1, startMin: 840, endMin: 900, userId: id.s2 });

    const res = await request(http)
      .post('/api/ai/search')
      .set(auth(T.s1))
      .send({ text: '明天下午两点，两小时，研讨室' })
      .expect(201);

    const blocked = res.body.venues.find((v: any) => v.venueId === venue.a301);
    expect(blocked).toBeTruthy();
    expect(blocked.available).toBe(false);
    expect(blocked.reason).toContain('已被预约');

    // 05 确认下单：AI 给的建议不构成授权，POST /bookings 照样按规则卡拒绝
    const book = await request(http)
      .post('/api/bookings')
      .set(auth(T.s1))
      .send({ venueId: venue.a301, date: D.d1, start: '14:00', end: '16:00' })
      .expect(409);
    expect(book.body.code).toBe('SLOT_CONFLICT');
  });

  it('TC-06 签到成功：状态 PENDING → CHECKED_IN，可附一张存对象存储的到场照片', async () => {
    // 造一条"现在正处于签到窗口"的单
    const startMin = startInCheckinWindow();
    if (startMin < 0) {
      console.warn('跳过 TC-06：当前时刻（23:51—23:59）当天已无可用签到窗口');
      return;
    }
    const booking = await seedBooking({ venueId: venue.a301, date: D.today, startMin, endMin: startMin + 30, userId: id.s3 });
    const photoUrl = 'http://127.0.0.1:3000/api/files/misc/2026/12/test-checkin-photo.png';
    const res = await request(http)
      .post('/api/checkin')
      .set(auth(T.s3))
      .send({ bookingCode: booking.code, photoUrl })
      .expect(201);
    expect(res.body.status).toBe('CHECKED_IN');
    // 照片只是证据：库里只记 URL，不参与签到判定（作业三任务 6「二进制不进库」）
    expect(res.body.checkinPhotoUrl).toBe(photoUrl);
    const row = await prisma.booking.findUnique({ where: { id: booking.id } });
    expect(row?.checkinPhotoUrl).toBe(photoUrl);
    id.checkedIn = booking.id;
  });

  it('TC-06b 扫门牌签到：只传 venueCode 也能命中「我此刻在窗口内的那一单」', async () => {
    const startMin = startInCheckinWindow();
    if (startMin < 0) {
      console.warn('跳过 TC-06b：当前时刻（23:51—23:59）当天已无可用签到窗口');
      return;
    }
    const booking = await seedBooking({
      venueId: venue.b205,
      date: D.today,
      startMin,
      endMin: startMin + 30,
      userId: id.s2,
    });
    // 门牌二维码内容是 `ZHIYUE|B205` 这种形式，服务端自己找「我此刻在这一格」的单
    const res = await request(http)
      .post('/api/checkin')
      .set(auth(T.s2))
      .send({ venueCode: 'ZHIYUE|B205' })
      .expect(201);
    expect(res.body.code).toBe(booking.code);
    expect(res.body.status).toBe('CHECKED_IN');
  });

  it('TC-06c 扫到不存在的门牌 → 404 NOT_FOUND（不会误签到别人的单）', async () => {
    const res = await request(http)
      .post('/api/checkin')
      .set(auth(T.s1))
      .send({ venueCode: 'ZHIYUE|ZZZ9' })
      .expect(404);
    expect(res.body.code).toBe('NOT_FOUND');
  });
});

describe('TC-07 ~ TC-17 边界场景（取决于本组规则卡）', () => {
  it('TC-07 前一单 09:00-10:00，再约 10:00-11:00（间隔 0）→ 409 SLOT_CONFLICT', async () => {
    await ensureSlots(venue.b205, D.d1);
    await seedBooking({ venueId: venue.b205, date: D.d1, startMin: 540, endMin: 600, userId: id.s2 });
    const res = await request(http)
      .post('/api/bookings')
      .set(auth(T.s1))
      .send({ venueId: venue.b205, date: D.d1, start: '10:00', end: '11:00' })
      .expect(409);
    expect(res.body.code).toBe('SLOT_CONFLICT');
    expect(res.body.detail.needGapMinutes).toBe(30);
  });

  it('TC-08 后一单 11:00-11:30，再约 10:00-11:00（间隔 0）→ 409 SLOT_CONFLICT', async () => {
    await ensureSlots(venue.b205, D.d2);
    await seedBooking({ venueId: venue.b205, date: D.d2, startMin: 660, endMin: 690, userId: id.s2 });
    const res = await request(http)
      .post('/api/bookings')
      .set(auth(T.s1))
      .send({ venueId: venue.b205, date: D.d2, start: '10:00', end: '11:00' })
      .expect(409);
    expect(res.body.code).toBe('SLOT_CONFLICT');
  });

  it('TC-09 前一单 10:00-11:00，再约 11:30-12:00（间隔恰好 30 分钟）→ 201 允许', async () => {
    await ensureSlots(venue.b205, D.d3);
    await seedBooking({ venueId: venue.b205, date: D.d3, startMin: 600, endMin: 660, userId: id.s2 });
    const res = await request(http)
      .post('/api/bookings')
      .set(auth(T.s1))
      .send({ venueId: venue.b205, date: D.d3, start: '11:30', end: '12:00' })
      .expect(201);
    expect(res.body.status).toBe('PENDING');
  });

  it('TC-10 后一单 10:30-11:30，再约 09:30-10:00（间隔恰好 30 分钟）→ 201 允许', async () => {
    await ensureSlots(venue.b205, D.d4);
    await seedBooking({ venueId: venue.b205, date: D.d4, startMin: 630, endMin: 690, userId: id.s2 });
    const res = await request(http)
      .post('/api/bookings')
      .set(auth(T.s1))
      .send({ venueId: venue.b205, date: D.d4, start: '09:30', end: '10:00' })
      .expect(201);
    expect(res.body.status).toBe('PENDING');
  });

  it('TC-11 跨天 23:00-01:00 → 400 TIME_INVALID（不得跨自然日）', async () => {
    const res = await request(http)
      .post('/api/bookings')
      .set(auth(T.s1))
      .send({ venueId: venue.a301, date: D.d2, start: '23:00', end: '01:00' })
      .expect(400);
    expect(res.body.code).toBe('TIME_INVALID');
  });

  it('TC-12 10:00-10:45 最小粒度不整除 → 400 TIME_INVALID', async () => {
    const res = await request(http)
      .post('/api/bookings')
      .set(auth(T.s1))
      .send({ venueId: venue.a301, date: D.d2, start: '10:00', end: '10:45' })
      .expect(400);
    expect(res.body.code).toBe('TIME_INVALID');
  });

  it('TC-13 14:00-16:30 超最长时长（150 > 120）→ 400 DURATION_EXCEEDED', async () => {
    const res = await request(http)
      .post('/api/bookings')
      .set(auth(T.s1))
      .send({ venueId: venue.a301, date: D.d3, start: '14:00', end: '16:30' })
      .expect(400);
    expect(res.body.code).toBe('DURATION_EXCEEDED');
    expect(res.body.detail.maxMinutes).toBe(120);
  });

  it('TC-14 约第 9 天（窗口 7 天，含当日）→ 400 WINDOW_EXCEEDED', async () => {
    const res = await request(http)
      .post('/api/bookings')
      .set(auth(T.s1))
      .send({ venueId: venue.a301, date: addDays(D.today, 8), start: '10:00', end: '11:00' })
      .expect(400);
    expect(res.body.code).toBe('WINDOW_EXCEEDED');
  });

  it('TC-15 维护窗口内（A301 明天 12:30）→ 409 MAINTENANCE', async () => {
    const res = await request(http)
      .post('/api/bookings')
      .set(auth(T.s1))
      .send({ venueId: venue.a301, date: D.d1, start: '12:30', end: '13:00' })
      .expect(409);
    expect(res.body.code).toBe('MAINTENANCE');
  });

  it('TC-16 结束早于开始（15:00-14:00）→ 400 TIME_INVALID', async () => {
    const res = await request(http)
      .post('/api/bookings')
      .set(auth(T.s1))
      .send({ venueId: venue.a301, date: D.d4, start: '15:00', end: '14:00' })
      .expect(400);
    expect(res.body.code).toBe('TIME_INVALID');
  });

  it('TC-17 14:00-16:00 正好 120 分钟（上限）→ 201 允许', async () => {
    const res = await request(http)
      .post('/api/bookings')
      .set(auth(T.s1))
      .send({ venueId: venue.a301, date: D.d5, start: '14:00', end: '16:00' })
      .expect(201);
    expect(res.body.durationMinutes).toBe(120);
  });
});

describe('TC-18 ~ TC-19 并发', () => {
  it('TC-18 十个人同一时刻抢同一格 → 只有 1 个成功，其余 409', async () => {
    await ensureSlots(venue.c102, D.d5);
    const payload = { venueId: venue.c102, date: D.d5, start: '16:00', end: '17:00' };
    const tokens = (T as any).con as string[];
    expect(tokens.length).toBe(10);
    const results = await Promise.all(
      tokens.map((t) => request(http).post('/api/bookings').set(auth(t)).send(payload)),
    );
    const ok = results.filter((r) => r.status === 201);
    const conflict = results.filter((r) => r.status === 409);
    expect(ok.length).toBe(1);
    expect(conflict.length).toBe(9);
    expect(conflict.every((r) => r.body.code === 'SLOT_CONFLICT')).toBe(true);
  });

  it('TC-19 同一用户重复提交同一时段 → 返回同一单号（幂等，不产生第二单）', async () => {
    const payload = { venueId: venue.a301, date: D.d6, start: '09:00', end: '10:00' };
    const first = await request(http).post('/api/bookings').set(auth(T.s2)).send(payload).expect(201);
    const second = await request(http).post('/api/bookings').set(auth(T.s2)).send(payload).expect(201);
    expect(second.body.code).toBe(first.body.code);
    const count = await prisma.booking.count({ where: { code: first.body.code } });
    expect(count).toBe(1);
  });
});

describe('TC-20 ~ TC-24 权限与脱敏', () => {
  it('TC-20 学生查看他人预约详情 → 403 FORBIDDEN', async () => {
    const res = await request(http).get(`/api/bookings/${id.booking}`).set(auth(T.s2)).expect(403);
    expect(res.body.code).toBe('FORBIDDEN');
  });

  it('TC-21 场地管理员跨场地操作（C102 不在绑定范围）→ 403', async () => {
    const res = await request(http)
      .post(`/api/venues/${venue.c102}/maintenance`)
      .set(auth(T.va))
      .send({ date: D.d2, start: '10:00', end: '11:00', reason: '越权测试' })
      .expect(403);
    expect(res.body.code).toBe('FORBIDDEN');
  });

  it('TC-22 学生调用后台接口（用户列表）→ 403', async () => {
    const res = await request(http).get('/api/users').set(auth(T.s1)).expect(403);
    expect(res.body.code).toBe('FORBIDDEN');
  });

  it('TC-23 删除操作日志 → 无此接口，且日志条数不变', async () => {
    const before = await prisma.auditLog.count();
    await request(http).delete('/api/audit-logs/1').set(auth(T.ca)).expect(404);
    const after = await prisma.auditLog.count();
    expect(after).toBe(before);
    const list = await request(http).get('/api/audit-logs?pageSize=5').set(auth(T.ca)).expect(200);
    expect(list.body.total).toBeGreaterThan(0);
  });

  it('TC-24 手机号在他人视角下脱敏为 138****6612', async () => {
    const res = await request(http).get(`/api/bookings/${id.booking}`).set(auth(T.va)).expect(200);
    expect(res.body.applicant.phone).toBe('138****6612');
  });
});

describe('TC-25 ~ TC-28 状态流转', () => {
  it('TC-25 已取消的预约再签到 → 409 STATE_INVALID', async () => {
    // 这条只验状态机：已取消的单签到必须 409，与「现在几点」无关，所以固定用 18:00 那格
    const startMin = 1080;
    const b = await seedBooking({ venueId: venue.c102, date: D.today, startMin, endMin: startMin + 30, userId: id.s2, status: 'CANCELLED' });
    const res = await request(http).post('/api/checkin').set(auth(T.s2)).send({ bookingCode: b.code }).expect(409);
    expect(res.body.code).toBe('STATE_INVALID');
  });

  it('TC-26 开始后 20 分钟仍未签到 → NO_SHOW，信用 −10，时段可被他人预约', async () => {
    // 用一个本用例专属的学生：sweep 会把「该用户所有已过截止的 PENDING」一次性判爽约，
    // 若借 s3 造单，前面用例遗留的过期单会一起扣分，断言就随执行顺序漂移。
    const base = await prisma.user.findUnique({ where: { id: id.s1 } });
    const victim = await prisma.user.create({
      data: {
        studentNo: '202425009900',
        name: '超时用例',
        phone: '13000000099',
        passwordHash: base!.passwordHash,
        role: 'STUDENT',
        creditScore: 100,
      },
    });

    // 造一条「已经超过签到截止」、仍在 PENDING 的单
    const startMin = startAlreadyExpired(0);
    const b = await seedBooking({
      venueId: venue.b205,
      date: D.today,
      startMin,
      endMin: startMin + 60,
      userId: victim.id,
    });

    const before = (await prisma.user.findUnique({ where: { id: victim.id } }))!.creditScore;
    expect(before).toBe(100);

    const sweep = await request(http).post('/api/system/sweep').set(auth(T.ca)).expect(201);
    expect(sweep.body.noShow).toBeGreaterThanOrEqual(1);

    const after = await prisma.booking.findUnique({ where: { id: b.id } });
    expect(after?.status).toBe('NO_SHOW');
    const user = await prisma.user.findUnique({ where: { id: victim.id } });
    expect(user?.creditScore).toBe(before - 10);
    // 时隙已释放：booking_slots 里不再有它
    const held = await prisma.bookingSlot.count({ where: { bookingId: b.id } });
    expect(held).toBe(0);
    // 同一格现在能约（换成明天同一格验证规则允许）
    const ok = await request(http)
      .post('/api/bookings')
      .set(auth(T.s1))
      .send({ venueId: venue.a301, date: D.d3, start: '18:00', end: '19:00' })
      .expect(201);
    expect(ok.body.status).toBe('PENDING');
  });

  it('TC-27 已完成的预约再取消 → 409 STATE_INVALID', async () => {
    const b = await seedBooking({ venueId: venue.b205, date: D.d2, startMin: 900, endMin: 960, userId: id.s2, status: 'COMPLETED' });
    const res = await request(http).post(`/api/bookings/${b.id}/cancel`).set(auth(T.s2)).send({ reason: '测试' }).expect(409);
    expect(res.body.code).toBe('STATE_INVALID');
  });

  it('TC-27b 提前签退：剩余时段释放回可约池（F-17 v2），信用 +1', async () => {
    // 用一个本用例专属的场地：B205 上还有别的用例造的窗口内单，会干扰「这一格归谁」的判断
    const vres = await request(http)
      .post('/api/venues')
      .set(auth(T.ca))
      .send({ code: 'T27B', name: '签退验证场地', type: '研讨室', campus: '东校区', building: '测试楼', floor: '1', capacity: 4, openStart: 480, openEnd: 1320 })
      .expect(201);
    const v27 = vres.body.id as number;
    await ensureSlots(v27, D.today);

    // 造一张「此刻这一格开始、时长 120 分钟、已签到」的单。
    // 不用 startInCheckinWindow()：那个函数是为「签到窗口」服务的，深夜时它在 [540,1200] 里
    // 找不到匹配格只能回退到过去的格子，endMin 可能早于「下一个 30 分钟边界」，
    // releaseFrom 变成 null，用例会随运行时刻飘。
    // 这里要求：start ≤ now < end-30 且 end ≤ 闭馆时间，才能稳定构造「提前签退」。
    const nowMin = nowMinutes();
    if (nowMin >= 1320 - 30) {
      // 22:00 前后闭馆，今天造不出「进行中且还有剩余时段」的单，跳过而不是误报失败
      console.warn('跳过 TC-27b：当前已过 21:30，无法构造「进行中且剩余时段可释放」的预约');
      return;
    }
    const startMin = Math.max(480, Math.min(1320 - 120, Math.floor(nowMin / 30) * 30));
    const endMin = startMin + 120;
    const b = await seedBooking({
      venueId: v27, date: D.today, startMin, endMin,
      userId: id.s1, status: 'CHECKED_IN',
    });
    const slotsHeld = await prisma.bookingSlot.count({ where: { bookingId: b.id } });

    const res = await request(http).post(`/api/bookings/${b.id}/finish`).set(auth(T.s1)).expect(201);
    expect(res.body.status).toBe('COMPLETED');
    expect(res.body.released).toBe(true);
    expect(res.body.releasedSlots).toBeGreaterThan(0);
    expect(typeof res.body.releasedFrom).toBe('string');

    // 释放点之后的占位与占用记录都被删掉，之前的保留
    const slotsLeft = await prisma.bookingSlot.count({ where: { bookingId: b.id } });
    expect(slotsLeft).toBe(slotsHeld - res.body.releasedSlots);
    const occLeft = await prisma.occupancyRecord.count({ where: { bookingId: b.id } });
    expect(occLeft).toBeLessThanOrEqual(slotsLeft);
    const kept = await prisma.bookingSlot.findMany({ where: { bookingId: b.id }, select: { startMin: true } });
    const releasedFromMin = Number(res.body.releasedFrom.slice(0, 2)) * 60 + Number(res.body.releasedFrom.slice(3, 5));
    for (const s of kept) expect(s.startMin).toBeLessThan(releasedFromMin);

    // 信用分 +1（起初 100，被上限夹在 100）
    const mine = await prisma.user.findUnique({ where: { id: id.s1 } });
    expect(mine?.creditScore).toBe(100);

    // 释放出去的那一格在空档查询里不再是这张单占着
    const av = await request(http)
      .get(`/api/venues/${v27}/availability?date=${D.today}`)
      .set(auth(T.s1))
      .expect(200);
    const cell = (av.body as any[]).find((x) => x.start === res.body.releasedFrom);
    expect(cell.bookingCode).not.toBe(b.code);
    expect(cell.status).not.toBe('BOOKED');

    // 别人能接着约：释放点 + 30 分钟起（相邻判定仍要留 30 分钟间隔）
    const at = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
    if (releasedFromMin + 60 <= 1320) {
      const rebook2 = await request(http)
        .post('/api/bookings')
        .set(auth(T.s2))
        .send({ venueId: v27, date: D.today, start: at(releasedFromMin + 30), end: at(releasedFromMin + 60), people: 2 });
      expect(rebook2.status).toBe(201);
    }

    // 重复签退 → 409
    const again = await request(http).post(`/api/bookings/${b.id}/finish`).set(auth(T.s1)).expect(409);
    expect(again.body.code).toBe('STATE_INVALID');

    // 释放点之前的格子不回收；若恰好卡在整点上签退（releaseFrom === startMin），这一格也会被释放
    const keptFirst = await prisma.bookingSlot.count({ where: { bookingId: b.id, startMin } });
    expect(keptFirst).toBe(releasedFromMin === startMin ? 0 : 1);
    // 再订这一格：要么 409 SLOT_CONFLICT（时段未开始），要么 400 TIME_INVALID（这一格已经开始，创建接口先拒过去时间），
    // 两种都不允许被幂等分支当成「同一单」返回那张 COMPLETED 的单
    const at2 = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
    const rebook = await request(http)
      .post('/api/bookings')
      .set(auth(T.s1))
      .send({ venueId: v27, date: D.today, start: at2(startMin), end: at2(startMin + 30), people: 2 });
    expect([400, 409]).toContain(rebook.status);
    if (rebook.status === 409) expect(rebook.body.code).toBe('SLOT_CONFLICT');
    if (rebook.status === 400) expect(rebook.body.code).toBe('TIME_INVALID');
  });

  it('TC-28 停权用户下单 → 403 USER_SUSPENDED；到期解除后 → 201', async () => {
    await prisma.user.update({ where: { id: id.s1 }, data: { suspendedEnd: new Date(Date.now() + 14 * 24 * 3600 * 1000) } });
    const blocked = await request(http)
      .post('/api/bookings')
      .set(auth(T.s1))
      .send({ venueId: venue.a301, date: D.d5, start: '19:00', end: '20:00' })
      .expect(403);
    expect(blocked.body.code).toBe('USER_SUSPENDED');

    // 定时任务把过期的停权解除
    await prisma.user.update({ where: { id: id.s1 }, data: { suspendedEnd: new Date(Date.now() - 60 * 1000) } });
    await request(http).post('/api/system/sweep').set(auth(T.ca)).expect(201);
    const after = await prisma.user.findUnique({ where: { id: id.s1 } });
    expect(after?.suspendedEnd).toBeNull();

    const ok = await request(http)
      .post('/api/bookings')
      .set(auth(T.s1))
      .send({ venueId: venue.a301, date: D.d5, start: '19:00', end: '20:00' })
      .expect(201);
    expect(ok.body.status).toBe('PENDING');
  });
});

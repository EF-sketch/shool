/**
 * 并发演示：N 个学生账号同一时刻抢同一格，验证「只有 1 个成功，其余 409」。
 *
 * 用法（默认打线上）：
 *   node deploy/scripts/demo-concurrency.js
 *   node deploy/scripts/demo-concurrency.js --base http://127.0.0.1:3000/api --date 2026-12-10 --start 14:00
 *   node deploy/scripts/demo-concurrency.js --json docs/evidence/concurrency.json
 *
 * 它做四件事：
 *   1. 用 6 个种子学生账号并行登录拿 token；
 *   2. 查目标日期该场地的空档，自动挑一个「此刻可约」的 30 分钟格（也可用 --start 指定）；
 *   3. 并行 POST /bookings（真并发，不是依次发）；
 *   4. 打印每个请求的状态码/业务码/耗时，并汇总「成功 / SLOT_CONFLICT」。
 *
 * 只写 1 条演示预约到数据库（purpose 标记为「并发演示」），不会批量污染数据。
 */
const BASE = getArg('--base') || 'http://123.207.248.8/api';
const VENUE_CODE = getArg('--venue') || 'A301';
const DATE_ARG = getArg('--date') || '';
const START_ARG = getArg('--start') || '';
const JSON_OUT = getArg('--json') || '';
const PASSWORD = getArg('--password') || 'zhijue@123';

const ACCOUNTS = [
  '202425001431', // 李明
  '202425001432', // 王芳（停权，预期 403 USER_SUSPENDED，正好演示第二条规则）
  '202425001433', // 陈晨
  '202425001434', // 孙浩
  '202425001435', // 周雨
  '202425001436', // 郑楠
];

function getArg(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : '';
}

const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const hhmm = (m) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
const toMin = (s) => {
  const [h, m] = String(s).split(':').map(Number);
  return h * 60 + m;
};

async function req(method, path, body, token) {
  const started = Date.now();
  const res = await fetch(BASE + path, {
    method,
    headers: Object.assign(
      { 'Content-Type': 'application/json' },
      token ? { Authorization: `Bearer ${token}` } : {},
    ),
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = { raw: text }; }
  return { status: res.status, body: json, ms: Date.now() - started };
}

(async () => {
  console.log(`目标接口: ${BASE}`);
  console.log(`场地: ${VENUE_CODE}   账号数: ${ACCOUNTS.length}\n`);

  // 1) 并行登录
  const logins = await Promise.all(
    ACCOUNTS.map(async (no) => {
      const r = await req('POST', '/auth/login', { studentNo: no, password: PASSWORD });
      return { no, r };
    }),
  );
  const who = {};
  const tokens = [];
  for (const { no, r } of logins) {
    const name = r.body?.user?.name || '(登录失败)';
    who[no] = name;
    if (r.status === 201 && r.body?.token) tokens.push({ no, token: r.body.token });
  }
  console.log('登录结果: ' + logins.map(({ no, r }) => `${who[no]}(${no.slice(-4)}) ${r.status}`).join('  '));
  if (!tokens.length) throw new Error('没有人登录成功，先确认后端地址与密码');

  // 2) 挑一个可约的格子
  let date = DATE_ARG;
  let start = START_ARG ? toMin(START_ARG) : -1;
  if (!date || start < 0) {
    for (let d = 1; d <= 7 && (!date || start < 0); d += 1) {
      const cand = new Date();
      cand.setDate(cand.getDate() + d);
      const ds = ymd(cand);
      const venues = await req('GET', '/venues', undefined, tokens[0].token);
      const venue = (venues.body?.items || venues.body || []).find((v) => v.code === VENUE_CODE);
      if (!venue) throw new Error(`找不到场地 ${VENUE_CODE}`);
      const av = await req('GET', `/venues/${venue.id}/availability?date=${ds}`, undefined, tokens[0].token);
      // 注意：availability 直接返回数组（不是 {slots:[...]}），两种形状都兼容
      const cells = Array.isArray(av.body) ? av.body : (av.body?.slots || []);
      const cell = cells.find((s) => s.status === 'AVAILABLE');
      if (cell) { date = ds; start = toMin(cell.start); }
    }
  }
  if (!date || start < 0) throw new Error('往后 7 天都没有可约的格子');

  const venues2 = await req('GET', '/venues', undefined, tokens[0].token);
  const venue = (venues2.body?.items || venues2.body || []).find((v) => v.code === VENUE_CODE);
  const startStr = hhmm(start);
  const endStr = hhmm(start + 30);
  console.log(`\n抢的格子: ${date} ${startStr}-${endStr}  ${venue.name}\n`);

  // 3) 真并发提交（同一个 Promise.all，同一个毫秒级窗口）
  const payload = { venueId: venue.id, date, start: startStr, end: endStr, people: 2, purpose: '并发演示' };
  const shots = await Promise.all(
    tokens.map(async ({ no, token }) => {
      const r = await req('POST', '/bookings', payload, token);
      return {
        student: no,
        name: who[no],
        status: r.status,
        code: r.body?.code || null,
        message: r.body?.message || '',
        bookingCode: r.body?.code && r.body?.bookingCode ? r.body.bookingCode : (r.status === 201 ? r.body.code : ''),
        ms: r.ms,
      };
    }),
  );

  // 4) 输出
  const line = '─'.repeat(78);
  console.log(line);
  console.log('  学生            状态码  业务码/单号                 耗时');
  console.log(line);
  for (const s of shots) {
    const tag = s.status === 201 ? '✅ 成功' : s.status === 409 ? '⛔ 冲突' : s.status === 403 ? '🚫 停权' : '⚠️ 其它';
    const extra = s.status === 201 ? String(s.code) : `${s.code || ''}`;
    console.log(`  ${s.name.padEnd(6)} ${s.student.slice(-4)}  ${String(s.status).padEnd(6)} ${tag}  ${extra.padEnd(26)} ${s.ms}ms`);
  }
  console.log(line);

  const ok = shots.filter((s) => s.status === 201).length;
  const conflict = shots.filter((s) => s.status === 409).length;
  const other = shots.length - ok - conflict;
  console.log(`\n汇总: 成功 ${ok} / 409 冲突 ${conflict} / 其它 ${other}（共 ${shots.length} 个并发请求）`);
  console.log(ok === 1
    ? '✅ 符合预期：同一格只可能有一个赢家，其余全部被唯一索引挡下（TC-18）'
    : '⚠️ 不符合预期，检查是否有账号重复下单或被停权');

  if (JSON_OUT) {
    const fs = require('fs');
    const path = require('path');
    const out = path.resolve(JSON_OUT);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, JSON.stringify({
      target: BASE, venue: VENUE_CODE, date, start: startStr, end: endStr,
      checkedAt: new Date().toISOString(), shots, summary: { ok, conflict, other },
    }, null, 2) + '\n', 'utf8');
    console.log(`证据已写入: ${out}`);
  }
})().catch((e) => { console.error('FAILED', e.message); process.exit(1); });

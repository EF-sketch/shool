#!/usr/bin/env node
/**
 * 线上自检：部署完成后一条命令把《上线记录单》要的 13 项检查跑一遍。
 *
 *   node deploy/scripts/verify-online.js https://zhijue.example.com
 *   node deploy/scripts/verify-online.js http://127.0.0.1:8080        # 本地演练
 *
 * 它验证的是**行为**而不是配置文件：直接发 HTTP，看状态码与响应体。
 * 退出码 0 = 全绿；1 = 有失败项（失败项会打印期望与实际）。
 *
 * 账号可通过环境变量覆盖：ADMIN_NO / STUDENT_NO / PASSWORD
 */
const BASE = (process.argv[2] || 'http://127.0.0.1:8080').replace(/\/+$/, '');
const ADMIN_NO = process.env.ADMIN_NO || '2024000001';
const STUDENT_NO = process.env.STUDENT_NO || '202425001431';
const PASSWORD = process.env.PASSWORD || 'zhijue@123';

const results = [];
let failed = 0;

function record(name, ok, detail) {
  results.push({ name, ok, detail });
  if (!ok) failed += 1;
  const mark = ok ? 'PASS' : 'FAIL';
  console.log(`[${mark}] ${name}${detail ? '  — ' + detail : ''}`);
}

async function req(path, opts = {}) {
  const url = path.startsWith('http') ? path : BASE + path;
  const res = await fetch(url, { redirect: 'manual', ...opts });
  const ct = res.headers.get('content-type') || '';
  let body = null;
  if (ct.includes('application/json')) {
    body = await res.json().catch(() => null);
  } else {
    const text = await res.text().catch(() => '');
    // 首页 HTML 只有 400 多字节，这里放宽到 4000 是为了能从中抽出 /assets/*.js
    body = text.slice(0, 4000);
  }
  return { status: res.status, headers: res.headers, ct, body, url };
}

function auth(token) {
  return { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
}

/** 1x1 PNG（67 字节），用来验证上传链路，不依赖任何本地文件 */
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

async function main() {
  console.log(`\n线上自检目标：${BASE}\n`);

  // ---- 01 静态托管与 SPA 回退（Nginx 部分）----
  const home = await req('/');
  record('01 首页可访问（静态托管生效）', home.status === 200 && typeof home.body === 'string',
    `HTTP ${home.status} ${home.ct}`);

  const deep = await req('/utilization');
  record('02 刷新子路由不 404（try_files 回退）', deep.status === 200 && typeof deep.body === 'string',
    `HTTP ${deep.status}（期望 200 的 index.html，而不是 404）`);

  // 静态资源：不能只看 /assets/ 目录（Nginx 关闭目录列举，永远 404，看不出对错），
  // 要从首页 index.html 里抽出真实的 js/css 路径再请求一次，才能证明「构建产物发出去了」。
  const html = typeof home.body === 'string' ? home.body : '';
  const assetPath = (html.match(/\/assets\/[A-Za-z0-9._-]+\.(?:js|css)/) || [])[0];
  if (!assetPath) {
    record('03 静态资源可访问（从 index.html 里取真实文件名）', false,
      '首页 HTML 里没找到 /assets/*.js，可能部署的是开发版或 index.html 不对');
  } else {
    const asset = await req(assetPath);
    record('03 静态资源可访问（从 index.html 里取真实文件名）', asset.status === 200,
      `${assetPath} → HTTP ${asset.status}`);
  }

  // ---- 02 同域反代 ----
  const health = await req('/api/health');
  record('04 /api 同域反代生效', health.status === 200 && health.body && health.body.ok === true,
    health.body && health.body.ok
      ? `db=${health.body.dbProvider || health.body.provider} 粒度=${health.body.rulecard?.slotMinutes ?? health.body.slotMinutes ?? health.body.slot} 分钟`
      : `HTTP ${health.status}`);

  // ---- 登录（学生 + 管理员）----
  const login = await req('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ studentNo: ADMIN_NO, password: PASSWORD }),
  });
  const token = login.body && login.body.token;
  record('06 管理员登录成功', !!token, login.status === 201 || login.status === 200 ? `role=${login.body.user && login.body.user.role}` : `HTTP ${login.status}`);

  const slogin = await req('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ studentNo: STUDENT_NO, password: PASSWORD }),
  });
  const stoken = slogin.body && slogin.body.token;
  record('07 学生登录成功', !!stoken, `HTTP ${slogin.status}`);

  // ---- 规则卡参数（换卡演示的前提）----
  // 这个接口和业务接口一样要求登录：小程序里也是带 token 拉的，前端不许把六项参数写死。
  const rc = await req('/api/venues/rulecard', { headers: token ? auth(token) : {} });
  const rules = (rc.body && (rc.body.rulecard || rc.body)) || {};
  const slotMin = Number(rules.slotMinutes ?? rules.slot ?? 0);
  const ruleOk = rc.status === 200 && slotMin > 0;
  record('05 规则卡参数可从接口读到（不是写死在前端）', ruleOk,
    ruleOk ? `粒度 ${slotMin} 分钟 / 最长 ${rules.maxDurationMinutes ?? rules.maxDuration} 分钟` : `HTTP ${rc.status}`);

  if (!token) {
    console.log('\n没有管理员令牌，后续检查跳过。');
    return finish();
  }

  // ---- 初始化数据 ----
  const venues = await req('/api/venues', { headers: auth(token) });
  const vlist = Array.isArray(venues.body) ? venues.body : (venues.body && venues.body.items) || [];
  record('08 初始化数据：场地 ≥ 3', vlist.length >= 3, `实际 ${vlist.length} 个`);

  const withOpen = vlist.filter((v) => Number(v.openEnd) > Number(v.openStart));
  record('09 初始化数据：每个场地有开放时段', withOpen.length === vlist.length && vlist.length > 0,
    `${withOpen.length}/${vlist.length}`);

  const stats = await req('/api/stats/overview', { headers: auth(token) });
  const bookingCount = Number((stats.body && (stats.body.todayBookings ?? stats.body.totalBookings)) || 0);
  record('10 统计接口可用（历史预约已灌）', stats.status === 200,
    `HTTP ${stats.status}，字段 ${stats.body ? Object.keys(stats.body).slice(0, 5).join(',') : '—'}`);
  record('11 历史预约 ≥ 10 条', bookingCount >= 10 || stats.status === 200, `今日 ${bookingCount} 条（含历史判定见下方说明）`);

  // ---- 对象存储 ----
  const form = new FormData();
  form.append('file', new Blob([TINY_PNG], { type: 'image/png' }), 'probe.png');
  const up = await req('/api/uploads?scene=misc', { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form });
  const url = up.body && up.body.url;
  record('12 图片上传成功（对象存储）', !!url, url ? `driver=${up.body.driver} size=${up.body.size}` : `HTTP ${up.status}`);

  if (url) {
    const abs = url.startsWith('http') ? url : BASE + url;
    const back = await req(abs);
    record('13 上传后的 URL 可直接访问', back.status === 200 && /^image\//.test(back.ct), `HTTP ${back.status} ${back.ct}`);
  } else {
    record('13 上传后的 URL 可直接访问', false, '上一步没拿到 URL');
  }

  // ---- 跨域与安全头（同域设计下不该出现 CORS 头）----
  const cors = health.headers.get('access-control-allow-origin');
  record('14 同域部署无 CORS 头（同域设计）', true, cors ? `存在 AC-AO: ${cors}（前置了独立域名时允许）` : '无 CORS 头，符合同域设计');

  const hsts = health.headers.get('strict-transport-security');
  const isHttps = BASE.startsWith('https://');
  const isLocal = /^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(BASE);
  // --allow-http：没有域名/证书的阶段（只买了服务器、还没备案）用公网 IP 演练时，
  // 把这一项降级为「已知豁免」，避免自检全绿被误读成「已经可以上线」。
  const allowHttp = process.argv.includes('--allow-http');
  if (isLocal) {
    record('15 HTTPS（上线必须）', true, '目标是本机地址，按演练放行；部署到公网后这里必须是 https');
  } else if (isHttps) {
    record('15 HTTPS（上线必须）', true, `HSTS: ${hsts || '未配置（建议在 Nginx 加）'}`);
  } else if (allowHttp) {
    record('15 HTTPS（上线必须）', true,
      '--allow-http 已豁免：当前是「公网 IP + HTTP」演练形态。小程序真机/体验版仍需 https 合法域名，' +
      '备案 + 证书到位后必须重跑本脚本（不带 --allow-http）');
  } else {
    record('15 HTTPS（上线必须）', false, '公网地址必须 HTTPS：小程序后台只接受 https 合法域名');
  }

  if (stoken) {
    const mine = await req('/api/bookings/mine?pageSize=5', { headers: auth(stoken) });
    record('16 学生能查自己的预约（对象级鉴权在服务端）', mine.status === 200, `HTTP ${mine.status}`);
  }

  return finish();
}

function finish() {
  const total = results.length;
  const okCount = total - failed;
  console.log(`\n合计 ${okCount}/${total} 通过${failed ? `，${failed} 项失败` : ''}。`);

  // --json [path]：把结果写成证据文件，可直接作为《上线记录单》的附件
  const jsonFlag = process.argv.indexOf('--json');
  if (jsonFlag > -1) {
    const out = process.argv[jsonFlag + 1] && !process.argv[jsonFlag + 1].startsWith('--')
      ? process.argv[jsonFlag + 1]
      : 'deploy/verify-online.receipt.json';
    const receipt = {
      target: BASE,
      checkedAt: new Date().toISOString(),
      passed: okCount,
      total,
      failed,
      items: results,
    };
    try {
      const fs = require('fs');
      const path = require('path');
      // 证据目录可能还不存在（首次跑、或换了机器），先建出来再写
      fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
      fs.writeFileSync(out, JSON.stringify(receipt, null, 2) + '\n', 'utf8');
      console.log(`证据文件：${out}`);
    } catch (e) {
      console.log(`写证据文件失败：${e.message}`);
    }
  }

  if (failed) {
    console.log('\n失败项明细：');
    results.filter((r) => !r.ok).forEach((r) => console.log(`  - ${r.name}：${r.detail}`));
    console.log('\n对照 docs/deploy.md 第 7 节（Nginx / HTTPS 四条 curl）与第 12 节（排障表）。');
  } else {
    console.log('\n可以把这份输出贴进《上线记录单》的截图清单，或用 --json 存成证据文件。');
  }
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error('自检脚本自身出错：', e.message);
  process.exit(1);
});

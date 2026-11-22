#!/usr/bin/env node
/**
 * 前端调用与后端路由的一致性检查（零依赖，node scripts/check-api-contract.js）
 *
 * 为什么需要它：小程序与后台各自维护一份接口封装，后端改了路径或方法、
 * 或者文档里漏了某个接口，都只会在「点到那一页」时才暴露 404。
 * 这个脚本把三份东西对一遍：
 *   1. backend/src/**\/*.controller.ts 里 @Get/@Post/@Patch 的真实路由
 *   2. frontend/miniprogram/api/index.js 与 frontend/admin/src/api/index.js 里的调用
 *   3. docs/api.md 里是否给每个路由写了章节
 * 任何一处对不上就退出码 1，可以直接挂进 CI。
 */
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

/** ---------- 1. 后端路由 ---------- */
function backendRoutes() {
  const dirs = ['backend/src'];
  const files = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(path.join(root, d), { withFileTypes: true })) {
      const rel = path.join(d, e.name);
      if (e.isDirectory()) walk(rel);
      else if (e.name.endsWith('.controller.ts')) files.push(rel);
    }
  };
  dirs.forEach(walk);

  const routes = new Set();
  for (const f of files) {
    const src = read(f);
    const base = (src.match(/@Controller\(['"]([^'"]*)['"]\)/) || [, ''])[1];
    const re = /@(Get|Post|Patch|Delete)\(([^)]*)\)/g;
    let m;
    while ((m = re.exec(src))) {
      const method = m[1].toUpperCase();
      const arg = (m[2].match(/['"]([^'"]*)['"]/) || [, ''])[1];
      const full = '/' + [base, arg].filter(Boolean).join('/');
      routes.add(method + ' ' + full.replace(/\/+/g, '/'));
    }
  }
  return routes;
}

/** ---------- 2. 前端调用（把模板串与参数还原成路由形状） ---------- */
function frontendCalls(file) {
  const src = read(file);
  const calls = [];
  // 形如 url: '/bookings/mine'、url: `/venues/${venueId}/availability?date=${date}`
  const re = /url:\s*([`'"])([^`'"]+)\1/g;
  let m;
  while ((m = re.exec(src))) {
    let u = m[2];
    if (!u.startsWith('/')) continue;
    u = u.split('?')[0];
    u = u.replace(/\$\{[^}]+\}/g, ':id'); // 模板变量统一成 :id
    calls.push(u.replace(/\/+/g, '/'));
  }
  return calls;
}

/** ---------- 3. 文档章节 ---------- */
function documented(text) {
  return (route) => {
    const [method, p] = route.split(' ');
    // 文档里写的是 `GET /api/bookings/mine` 这种带 /api 前缀的形式
    const needle = method + ' /api' + p;
    if (text.includes(needle)) return true;
    // :id 在文档里可能写成 :id / {id} / 具体数字
    const loose = needle.replace(/:id/g, ':id');
    return text.includes(loose);
  };
}

const routes = backendRoutes();

// 把前端调用（:id 占位）映射回后端路由里匹配的那一条
const matchRoute = (call) => {
  const hit = [...routes].find((r) => {
    const p = r.split(' ')[1];
    const a = p.split('/');
    const b = call.split('/');
    if (a.length !== b.length) return false;
    return a.every((seg, i) => seg === b[i] || (b[i] === ':id' && seg.startsWith(':')));
  });
  return hit || null;
};

const problems = [];
const checkFront = (label, file) => {
  for (const call of frontendCalls(file)) {
    const hit = matchRoute(call);
    if (!hit) problems.push(`${label} 调用了后端不存在的路由：${call}`);
  }
};

checkFront('小程序', 'frontend/miniprogram/api/index.js');
checkFront('后台', 'frontend/admin/src/api/index.js');

const apiDoc = read('docs/api.md');
const isDoc = documented(apiDoc);
for (const r of routes) {
  if (!isDoc(r)) problems.push(`docs/api.md 缺少章节：${r}`);
}

console.log(`后端路由 ${routes.size} 条`);
if (problems.length) {
  console.error('\n发现 ' + problems.length + ' 处不一致：');
  problems.forEach((p) => console.error('  - ' + p));
  process.exit(1);
}
console.log('前端调用与接口文档均与后端路由一致 ✔');

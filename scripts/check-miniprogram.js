#!/usr/bin/env node
/**
 * 小程序静态自检（零依赖）：node scripts/check-miniprogram.js
 *
 * 微信开发者工具要人点，但「点了就报错」的问题大多能在启动前查出来：
 *   1. app.json 里登记的页面，四件套（js/json/wxml/wxss）是否齐全
 *   2. WXML 里绑定的每个事件处理函数（bindtap="onXxx" 等），页面 JS 里是否真的定义了
 *   3. WXML 里 {{}} 用到的数据字段，是否在 data 里声明（只做提示，不算错）
 *   4. 页面 JS 是否 require 了不存在的文件
 * 报错则退出码 1。
 */
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..', 'frontend', 'miniprogram');
const problems = [];
const hints = [];

const appJson = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8'));
const pages = appJson.pages || [];

// 1. 四件套
for (const p of pages) {
  for (const ext of ['.js', '.json', '.wxml', '.wxss']) {
    const f = path.join(root, p + ext);
    if (!fs.existsSync(f)) problems.push(`缺少文件：${p}${ext}`);
  }
}

// 2. 事件绑定 -> 方法定义
const eventRe = /\b(?:bind|catch|capture-bind|capture-catch)[:-]?([a-zA-Z]+)\s*=\s*"([^"{}]+)"/g;
for (const p of pages) {
  const wxmlPath = path.join(root, p + '.wxml');
  const jsPath = path.join(root, p + '.js');
  if (!fs.existsSync(wxmlPath) || !fs.existsSync(jsPath)) continue;
  const wxml = fs.readFileSync(wxmlPath, 'utf8');
  const js = fs.readFileSync(jsPath, 'utf8');

  const handlers = new Set();
  let m;
  while ((m = eventRe.exec(wxml))) handlers.add(m[2].trim());
  for (const h of handlers) {
    // 支持 onTap() {} 与 onTap: function / onTap: () =>
    const defined =
      new RegExp(`\\b${h}\\s*\\(`).test(js) || new RegExp(`\\b${h}\\s*:`).test(js);
    if (!defined) problems.push(`${p}.wxml 绑定了 ${h}，但 ${p}.js 里没有定义`);
  }

  // 3. data 字段（只提示）
  const dataMatch = js.match(/data\s*:\s*\{([\s\S]*?)\n\s*\}/);
  if (dataMatch) {
    const dataKeys = new Set(
      (dataMatch[1].match(/^\s*([a-zA-Z_$][\w$]*)\s*:/gm) || []).map((s) => s.trim().replace(/\s*:$/, ''))
    );
    const used = new Set();
    const exprRe = /\{\{([^}]+)\}\}/g;
    let e;
    while ((e = exprRe.exec(wxml))) {
      const ids = e[1].match(/[a-zA-Z_$][\w$]*/g) || [];
      ids.forEach((id) => used.add(id));
    }
    const builtin = new Set(['true', 'false', 'null', 'undefined', 'item', 'index', 'length']);
    for (const u of used) {
      if (dataKeys.has(u) || builtin.has(u)) continue;
      hints.push(`${p}.wxml 用到 {{${u}}}，但 data 里没有声明（可能是 item 的字段或方法调用，可忽略）`);
    }
  }
}

// 4. require 路径
const jsFiles = [];
const walk = (d) => {
  for (const e of fs.readdirSync(path.join(root, d), { withFileTypes: true })) {
    const rel = path.join(d, e.name);
    if (e.isDirectory()) walk(rel);
    else if (e.name.endsWith('.js')) jsFiles.push(rel);
  }
};
walk('.');
for (const f of jsFiles) {
  const src = fs.readFileSync(path.join(root, f), 'utf8');
  const re = /require\(['"](\.[^'"]+)['"]\)/g;
  let m;
  while ((m = re.exec(src))) {
    const target = path.join(root, path.dirname(f), m[1]);
    const candidates = [target, target + '.js', path.join(target, 'index.js')];
    if (!candidates.some((c) => fs.existsSync(c))) {
      problems.push(`${f} require 了不存在的模块：${m[1]}`);
    }
  }
}

console.log(`小程序页面 ${pages.length} 个，检查完成`);
if (hints.length && process.argv.includes('--verbose')) {
  console.log(`\n提示 ${hints.length} 条（不影响编译；多为 wx:for 里的 item 字段，加 --verbose 才显示）：`);
  hints.slice(0, 40).forEach((h) => console.log('  · ' + h));
}
if (problems.length) {
  console.error(`\n发现 ${problems.length} 个会导致运行时报错的问题：`);
  problems.forEach((p) => console.error('  - ' + p));
  process.exit(1);
}
console.log('页面四件套、事件处理函数、require 路径全部就绪 ✔');

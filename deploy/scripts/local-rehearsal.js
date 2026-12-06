/**
 * 本地「部署演练」：用 20 行 Node 复刻 Nginx 的两条关键行为，用来在没有云服务器的前提下
 * 证明三件事（对应作业三任务 5 与记录单第 05 段）：
 *
 *   ① 静态托管：admin 的 vite build 产物由这个服务吐出
 *   ② 刷新子路由不 404：任何找不到的路径都回 index.html（等价于 try_files $uri $uri/ /index.html）
 *   ③ 同域 /api 反代：浏览器只访问一个端口，不存在跨域（等价于 location /api/ { proxy_pass ... }）
 *
 * 用法：
 *   node deploy/scripts/local-rehearsal.js            # 默认 8080
 *   PORT=8080 node deploy/scripts/local-rehearsal.js
 *
 * 注意：这只是**演练**，生产仍需真 Nginx——因为 HTTPS、gzip、缓存头、限流这些
 * 真实站点能力不在本脚本范围内。等价配置见 deploy/nginx/zhijue.conf。
 */
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = Number(process.env.PORT || 8080);
const API = { host: '127.0.0.1', port: Number(process.env.API_PORT || 3000) };
const ROOT = path.resolve(__dirname, '../../frontend/admin/dist');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
};

function proxy(req, res) {
  const opt = { host: API.host, port: API.port, method: req.method, path: req.url, headers: { ...req.headers, host: `${API.host}:${API.port}` } };
  const up = http.request(opt, (r) => {
    res.writeHead(r.statusCode || 502, r.headers);
    r.pipe(res);
  });
  up.on('error', (e) => {
    res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ code: 'BAD_GATEWAY', message: `后端未启动：${e.message}` }));
  });
  req.pipe(up);
}

const server = http.createServer((req, res) => {
  const url = decodeURIComponent((req.url || '/').split('?')[0]);

  // ③ 同域 API：与 Nginx 的 `location /api/ { proxy_pass ... }` 等价
  if (url.startsWith('/api/')) return proxy(req, res);

  // ①② 静态 + SPA 回退
  let file = path.join(ROOT, url);
  if (url === '/' || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    file = path.join(ROOT, 'index.html');
    if (!fs.existsSync(file)) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('前端未构建：请先在 frontend/admin 执行 pnpm build');
    }
    // index.html 不缓存（发版后必须拿到新的 hash 文件名）
    res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-store' });
    return fs.createReadStream(file).pipe(res);
  }

  const ext = path.extname(file).toLowerCase();
  const headers = { 'Content-Type': MIME[ext] || 'application/octet-stream' };
  headers['Cache-Control'] = url.startsWith('/assets/') ? 'public, max-age=2592000, immutable' : 'no-cache';
  res.writeHead(200, headers);
  fs.createReadStream(file).pipe(res);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`演练服务已启动：http://127.0.0.1:${PORT}`);
  console.log(`  静态根目录 ${ROOT}`);
  console.log(`  /api/* 反代到 ${API.host}:${API.port}`);
});

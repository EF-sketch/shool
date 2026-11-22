/**
 * e2e 全局准备：把测试库指向 backend/prisma/test.db 并推送 schema。
 * 用 node 直接调 prisma CLI，避免依赖 shell 与本地安装的 pnpm。
 */
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');

module.exports = async () => {
  const dbFile = path.join(__dirname, '..', 'prisma', 'test.db');
  for (const f of [dbFile, dbFile + '-journal']) {
    if (fs.existsSync(f)) fs.unlinkSync(f);
  }
  process.env.DATABASE_URL = 'file:' + dbFile.replace(/\\/g, '/');
  process.env.DB_PROVIDER = 'sqlite';
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';

  const prismaCli = path.join(__dirname, '..', 'node_modules', 'prisma', 'build', 'index.js');
  execFileSync(process.execPath, [prismaCli, 'db', 'push', '--schema', 'prisma/schema.sqlite.prisma', '--skip-generate'], {
    cwd: path.join(__dirname, '..'),
    env: process.env,
    stdio: 'inherit',
  });
};

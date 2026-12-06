#!/usr/bin/env bash
# 「智约」后端发布脚本（作业三任务 3）：在云服务器上执行，可重复跑。
#
# 前置：git clone 好仓库（默认 /srv/zhijue）、Node 20、pnpm、MySQL 8 已就绪。
# 用法：bash deploy/scripts/deploy-backend.sh
set -euo pipefail

APP_DIR="${APP_DIR:-/srv/zhijue}"
BACK_DIR="$APP_DIR/backend"
BRANCH="${BRANCH:-main}"

echo "==> 1/6 拉取代码（分支 $BRANCH）"
cd "$APP_DIR"
git fetch --prune origin
git checkout "$BRANCH"
git reset --hard "origin/$BRANCH"

echo "==> 2/6 安装依赖（只装生产依赖 + prisma CLI）"
cd "$BACK_DIR"
# allowBuilds 必须生效，否则 prisma 的 postinstall 被跳过，运行时会缺 query engine
pnpm install --prod=false --frozen-lockfile

echo "==> 3/6 生成 Prisma Client（MySQL schema）"
node node_modules/prisma/build/index.js generate --schema prisma/schema.prisma

echo "==> 4/6 数据库迁移（migrate deploy 只跑未执行的 migration，不重置数据）"
if [ -d "prisma/migrations" ]; then
  node node_modules/prisma/build/index.js migrate deploy --schema prisma/schema.prisma
else
  # 还没生成 migration 时先用 db push（课程阶段足够；上生产前应改为 migrate）
  node node_modules/prisma/build/index.js db push --schema prisma/schema.prisma --skip-generate
fi

echo "==> 5/6 编译 TypeScript"
node node_modules/typescript/bin/tsc -p tsconfig.build.json

echo "==> 6/6 用 pm2 重启（零停机 reload，失败会保留旧进程）"
mkdir -p /var/log/zhijue
pm2 startOrReload "$APP_DIR/deploy/pm2/ecosystem.config.js" --env production
pm2 save

echo "==> 自检"
sleep 2
curl -fsS "http://127.0.0.1:3000/api/health" && echo
echo "✅ 后端发布完成：$(date '+%F %T')"

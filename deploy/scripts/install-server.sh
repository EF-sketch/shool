#!/usr/bin/env bash
# 从空服务器到可访问：环境准备（Ubuntu 22.04 / 24.04，作业三任务 3、4、5 的前置）
#
#   bash deploy/scripts/install-server.sh
#
# 装的东西：Node 20 + pnpm + Nginx + MySQL client + pm2 + certbot
# 不装：MySQL Server 本体（课程用云数据库，见 docs/deploy.md 第 3 节；如自建，脚本末尾有注释）
set -euo pipefail

echo "==> 系统更新与基础工具"
sudo apt-get update -y
sudo apt-get install -y curl git ufw unzip jq

echo "==> Node.js 20（NodeSource）"
if ! command -v node >/dev/null 2>&1; then
  curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
  sudo apt-get install -y nodejs
fi
node -v

echo "==> pnpm（优先 corepack，失败退回 npm 全局安装）"
# 注意：不要在 sudo 下跑 corepack（sudo 的 PATH 里通常没有 corepack）
corepack enable 2>/dev/null || true
corepack prepare pnpm@latest --activate 2>/dev/null || sudo npm i -g pnpm
pnpm -v

echo "==> pm2（进程守护，记录单 03 段要用）"
sudo npm i -g pm2

echo "==> Nginx + certbot"
sudo apt-get install -y nginx
sudo apt-get install -y certbot python3-certbot-nginx

echo "==> MySQL 客户端（云数据库只给连接串，本地不需要 mysqld）"
sudo apt-get install -y mysql-client

echo "==> 目录与权限"
sudo mkdir -p /srv/zhijue /var/www/zhijue/admin /var/log/zhijue /var/backups/zhijue /var/www/certbot
sudo chown -R "$USER":"$USER" /srv/zhijue /var/log/zhijue /var/backups/zhijue

echo "==> 日志按天切（Nginx 与 pm2 日志都不该无限增长）"
sudo tee /etc/logrotate.d/zhijue >/dev/null <<'EOF'
/var/log/zhijue/*.log /var/log/nginx/zhijue.*.log {
    daily
    rotate 14
    compress
    missingok
    notifempty
    copytruncate
}
EOF

echo "==> 防火墙（只开 22 / 80 / 443；3000 端口不对外，只走 Nginx 反代）"
sudo ufw allow 22/tcp || true
sudo ufw allow 80/tcp || true
sudo ufw allow 443/tcp || true
sudo ufw --force enable || true

echo
echo "✅ 环境就绪。下一步："
echo "  1) 把仓库放到 /srv/zhijue（git clone）"
echo "  2) 按 docs/deploy.md 第 4 节写 backend/.env"
echo "  3) bash deploy/scripts/deploy-backend.sh"
echo "  4) 前端构建后 rsync 到 /var/www/zhijue/admin，再启用 Nginx 站点"
echo
echo "（可选）如要在本机自建 MySQL："
echo "  sudo apt-get install -y mysql-server"
echo "  sudo mysql -e \"CREATE DATABASE zhijue CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;\""
echo "  sudo mysql -e \"CREATE USER 'zhijue'@'127.0.0.1' IDENTIFIED BY '<强密码>';\"" 
echo "  sudo mysql -e \"GRANT SELECT,INSERT,UPDATE,DELETE ON zhijue.* TO 'zhijue'@'127.0.0.1';\"  # 注意：不授 DELETE ON audit_logs 之外也行，日志表靠应用层禁删"

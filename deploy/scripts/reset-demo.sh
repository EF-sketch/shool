#!/usr/bin/env bash
# 重置演示数据（保留"最小权限"设计）：
#   seed 需要 DELETE 清表，而生产账号特意只授了 4 张表的 DELETE。
#   所以这里临时提权 → 跑 seed → 立刻收回，并把 4 张表的 DELETE 补回去。
# 用法（在服务器上以 root 执行）：sudo bash /tmp/reset-demo.sh
set -euo pipefail

DB=zhijue
DB_PASS=$(grep '^DATABASE_URL' /srv/zhijue/backend/.env | sed -E 's#.*://[^:]+:([^@]+)@.*#\1#')

echo "=== 1/5 临时授予 DELETE（仅用于清表） ==="
# 注意：账号必须写成字面量 'zhijue'@'localhost'，用变量拼 'user@host' 会报
# ERROR 1410 (42000): You are not allowed to create a user with GRANT
mysql -e "GRANT DELETE ON zhijue.* TO 'zhijue'@'localhost';" 2>&1 || true
mysql -e "FLUSH PRIVILEGES;" 2>&1 || true

echo "=== 2/5 跑 seed ==="
cd /srv/zhijue/backend
export PATH=/usr/local/bin:/usr/bin:/bin
node node_modules/ts-node/dist/bin.js prisma/seed.ts 2>&1 | tail -10

echo "=== 3/5 收回库级 DELETE，只给 4 张表 ==="
# 库级 REVOKE 不会连带删掉表级授权，所以下面 4 条其实已经存在；
# 这里再写一遍是为了让脚本在「只授过库级」的机器上也能收敛到同一状态（重复授权是幂等的）。
mysql -e "REVOKE DELETE ON zhijue.* FROM 'zhijue'@'localhost';" 2>&1 || true
mysql -e "GRANT DELETE ON zhijue.booking_slots     TO 'zhijue'@'localhost';" 2>&1 || true
mysql -e "GRANT DELETE ON zhijue.occupancy_records TO 'zhijue'@'localhost';" 2>&1 || true
mysql -e "GRANT DELETE ON zhijue.noshow_records   TO 'zhijue'@'localhost';" 2>&1 || true
mysql -e "GRANT DELETE ON zhijue.venue_admins     TO 'zhijue'@'localhost';" 2>&1 || true
mysql -e "FLUSH PRIVILEGES;" 2>&1 || true

echo "=== 4/5 复核权限（应当看不到 audit_logs 的 DELETE） ==="
mysql -N -B -e "SHOW GRANTS FOR 'zhijue'@'localhost';"

echo "=== 5/5 重启 API 并复核数据 ==="
pm2 restart zhijue-api --update-env >/dev/null 2>&1 || true
mysql -N -B -e "SELECT (SELECT COUNT(*) FROM ${DB}.venues) AS venues, (SELECT COUNT(*) FROM ${DB}.bookings) AS bookings, (SELECT COUNT(*) FROM ${DB}.slots) AS slots;"
mysql -N -B -e "SELECT student_no, name, credit_score, IFNULL(DATE(suspended_end),'-') AS susp FROM ${DB}.users ORDER BY id;"

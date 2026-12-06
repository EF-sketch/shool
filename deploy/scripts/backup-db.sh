#!/usr/bin/env bash
# 「智约」数据库每日备份（作业三任务 4 的「每日自动备份已开启」，记录单图 8）
#
# 用法：
#   chmod +x deploy/scripts/backup-db.sh
#   sudo crontab -e     # 加一行（每天 02:10）：
#   10 2 * * * /srv/zhijue/deploy/scripts/backup-db.sh >> /var/log/zhijue/backup.log 2>&1
#
# 保留 7 天：既满足「每日自动备份」，又不至于把 40G 系统盘写满。
set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-/var/backups/zhijue}"
KEEP_DAYS="${KEEP_DAYS:-7}"
DB_NAME="${DB_NAME:-zhijue}"
DB_USER="${DB_USER:-zhijue}"
DB_PASS="${DB_PASS:?请通过环境变量 DB_PASS 传入数据库密码（不要写进脚本）}"
DB_HOST="${DB_HOST:-127.0.0.1}"

mkdir -p "$BACKUP_DIR"
STAMP="$(date '+%Y%m%d-%H%M%S')"
OUT="$BACKUP_DIR/${DB_NAME}-${STAMP}.sql.gz"

echo "[$(date '+%F %T')] 开始备份 $DB_NAME → $OUT"
# --single-transaction：InnoDB 下不锁表，拿到的是一致性快照
# --no-tablespaces：不带这个参数时 mysqldump 会去 dump 表空间，需要 PROCESS 权限；
#   应用账号按最小权限只给了 SELECT/INSERT/UPDATE，会直接 Access denied（真实踩过）
# 本项目没有存储过程/触发器/定时事件，所以不加 --routines/--triggers/--events
#   （那三个选项分别需要额外权限，加了反而会让备份失败）
mysqldump \
  --host="$DB_HOST" --user="$DB_USER" --password="$DB_PASS" \
  --single-transaction --quick --no-tablespaces \
  --set-gtid-purged=OFF --default-character-set=utf8mb4 \
  "$DB_NAME" | gzip -9 > "$OUT"

SIZE="$(du -h "$OUT" | cut -f1)"
echo "[$(date '+%F %T')] 备份完成，大小 $SIZE"

# 删掉超过保留天数的备份
find "$BACKUP_DIR" -name "${DB_NAME}-*.sql.gz" -type f -mtime "+$KEEP_DAYS" -print -delete

# 校验：能解压且能看到表结构，才算这份备份是「可恢复」的。
# 注意不要写 `zcat "$OUT" | grep -q ...`：grep 命中即退出会让 zcat 收到 SIGPIPE(141)，
# 在 set -o pipefail 下整条管道返回非 0，把「校验通过」误判成「备份失败」。
CHECK_TMP="$(mktemp)"
trap 'rm -f "$CHECK_TMP"' EXIT
if gzip -t "$OUT" && gzip -dc "$OUT" > "$CHECK_TMP" && grep -q "CREATE TABLE" "$CHECK_TMP"; then
  TABLES="$(grep -c "CREATE TABLE" "$CHECK_TMP")"
  echo "[$(date '+%F %T')] 校验通过（gzip 完整，含 $TABLES 张表的建表语句）"
else
  echo "[$(date '+%F %T')] ❌ 备份校验失败，请检查 mysqldump 输出" >&2
  exit 1
fi

# 部署文档：从空服务器到可以访问

> 对应作业三（集成发布）。这份文档的目标是**别人照着能重部署一遍**，所以每一步都写清「在哪台机器上做、跑什么命令、成功长什么样」。
> 所有密钥一律用 `<占位符>` 表示，仓库里不出现真实密钥；真实值只放在服务器的 `backend/.env` 里。

- 目标拓扑：一台 2C2G 云服务器 + 一个已备案域名 + 一个云 MySQL 实例 + 一个对象存储 Bucket
- 端口约定：**只对外开 22 / 80 / 443**；Node 后端只监听 `127.0.0.1:3000`，由 Nginx 反代
- 目录约定：代码 `/srv/zhijue`、后台静态包 `/var/www/zhijue/admin`、日志 `/var/log/zhijue`、备份 `/var/backups/zhijue`

---

## 0. 一页纸顺序（TL;DR）

| 步骤 | 在哪做 | 命令 / 动作 | 成功标志 |
| --- | --- | --- | --- |
| 1 装环境 | 服务器 | `bash deploy/scripts/install-server.sh` | `node -v` / `pnpm -v` / `nginx -v` 都有输出 |
| 2 建数据库 | 云 MySQL 控制台 | 建库 `zhijue`（utf8mb4）+ 建账号 + 只开服务器 IP 白名单 | 从服务器 `mysql -h <host> -u zhijue -p` 能连上 |
| 3 拉代码 | 服务器 | `git clone <仓库地址> /srv/zhijue` | `/srv/zhijue/backend/package.json` 存在 |
| 4 写环境变量 | 服务器 | `cp backend/.env.example backend/.env` 后按第 4 节改 | `node -e "require('dotenv').config()"` 无报错 |
| 5 发后端 | 服务器 | `bash deploy/scripts/deploy-backend.sh` | `curl 127.0.0.1:3000/api/health` 返回 `ok: true` |
| 6 发前端 | 本地或服务器 | 构建后 `rsync` 到 `/var/www/zhijue/admin` | 目录里有 `index.html` 与 `assets/` |
| 7 配 Nginx | 服务器 | 放 `deploy/nginx/zhijue.conf` 并改 `server_name` | `nginx -t` 通过 |
| 8 上证书 | 服务器 | `certbot --nginx -d <域名>` | `https://<域名>` 绿锁 |
| 9 灌初始数据 | 服务器 | `pnpm db:seed`（生产库） | 记录单第 4 节的 4 个数字都对得上 |
| 10 小程序 | 本地 | 改 `config.js` 的 `PROD` → 上传体验版 | 体验版二维码可被非成员扫开 |
| 11 备份与守护 | 服务器 | `crontab` 加 `backup-db.sh`；`pm2 save && pm2 startup` | 次日 `/var/backups/zhijue` 出现 `.sql.gz` |

---

## 1. 前置条件

| 项 | 要求 | 说明 |
| --- | --- | --- |
| 云服务器 | 2 核 2G，Ubuntu 22.04/24.04 | 1G 内存跑不动 MySQL + Node + Nginx；纯后端 + 云数据库时 1G 也能凑合 |
| 域名 | **已完成 ICP 备案** | 没备案的域名 80/443 会被拦；备案是唯一无法压缩时间的环节（7–20 工作日） |
| 云 MySQL | 8.0，字符集 `utf8mb4` | 用云数据库省掉自建与备份的运维 |
| 对象存储 | 阿里云 OSS（或任意 S3 兼容） | 只存签到照片与场地图片 |
| 小程序 | AppID + 体验版 | 个人主体即可；正式号才有「成员管理」 |

---

## 2. 服务器初始化

```bash
bash deploy/scripts/install-server.sh
```

它会装 Node 20、pnpm、pm2、Nginx、certbot、mysql-client，建好目录，配好 logrotate 与 ufw（只开 22/80/443）。

成功标志：

```bash
node -v          # v20.x
pnpm -v          # 11.x
nginx -v         # nginx/1.18 或更高
pm2 -v           # 5.x
```

---

## 3. 云数据库

在云控制台：

1. 建实例（MySQL 8.0，最小规格即可），**不要开公网访问**；
2. 建库：`CREATE DATABASE zhijue CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;`
3. 建账号并授权：

```sql
CREATE USER 'zhijue'@'%' IDENTIFIED BY '<强密码>';
GRANT SELECT, INSERT, UPDATE, DELETE ON zhijue.* TO 'zhijue'@'%';
FLUSH PRIVILEGES;
```

4. 白名单只填**服务器公网 IP**（记录单第 04 段的检查项：仅对服务器 IP 开白名单）；
5. 打开「自动备份」，保留 7 天。

> 为什么不用 root：应用账号只需这四个权限；操作日志「不可删除」在应用层禁止，但账号层面不给 `DROP/ALTER` 能多一层兜底。

从服务器验证连通：

```bash
mysql -h <db-host> -u zhijue -p -e "SELECT 1"
```

---

## 4. 环境变量（`backend/.env`）

```ini
# ---------- 数据库 ----------
DATABASE_URL="mysql://zhijue:<DB_PASSWORD>@<db-host>:3306/zhijue"
DB_PROVIDER="mysql"

# ---------- 服务 ----------
PORT=3000
JWT_SECRET="<64 位随机串，用 openssl rand -hex 32 生成>"
JWT_EXPIRES_IN="2h"
TZ="Asia/Shanghai"

# ---------- 规则卡六项（与 docs/作业一-业务规则卡确认单.docx 完全一致）----------
SLOT_MINUTES=30
MAX_DURATION_MINUTES=120
ADJACENT_GAP_MINUTES=30
BOOKING_WINDOW_DAYS=7
CHECKIN_GRACE_MINUTES=20
CHECKIN_EARLY_MINUTES=15
NOSHOW_THRESHOLD=3
SUSPEND_DAYS=14
SUSPEND_WINDOW_DAYS=30
OPEN_START_MIN=480
OPEN_END_MIN=1320

# ---------- 对象存储（作业三任务 6）----------
STORAGE_DRIVER="oss"                       # local | oss
OSS_REGION="oss-cn-hangzhou"
OSS_BUCKET="<bucket 名>"
OSS_ACCESS_KEY_ID="<RAM 子账号 AK>"
OSS_ACCESS_KEY_SECRET="<RAM 子账号 SK>"
OSS_PUBLIC_BASE="https://<bucket>.<region>.aliyuncs.com"
PUBLIC_BASE_URL="https://<域名>"           # local 驱动时拼图片绝对地址用

# ---------- AI（可选，不填就走本地规则解析）----------
AI_PROVIDER="rule"                          # rule | openai
AI_BASE_URL=""
AI_API_KEY=""
AI_MODEL=""

# ---------- 定时任务 ----------
DISABLE_CRON=0                              # 1 = 关掉爽约扫描（仅测试用）
```

> `STORAGE_DRIVER=oss` 需要先 `pnpm add ali-oss`（默认没装，避免本地被云 SDK 拖慢安装）。
> 密钥只放服务器 `.env`；`.env` 在 `.gitignore` 里，**永远不会进仓库**——记录单第 5 段的自检第 6 问就查这个。

---

## 5. 发布后端

```bash
bash deploy/scripts/deploy-backend.sh
```

脚本做六件事：拉代码 → `pnpm install` → `prisma generate` → `migrate deploy` → `tsc` → `pm2 startOrReload`。
它是幂等的，第二次跑也安全。

两点容易踩：

- 脚本开头会**先检查 `backend/.env`**，不存在就直接退出并提示 `cp .env.example .env`（否则 pm2 起不来只报 `P1012`，很难查）。
- 迁移走的是仓库里的 baseline `backend/prisma/migrations/20261206000000_init/`（13 张表 + 唯一索引）。如果你这台库之前用 `db push` 建过表，第一次会报 table already exists —— 执行一次
  `npx prisma migrate resolve --applied 20261206000000_init` 登记，之后 `migrate deploy` 只跑增量。

成功标志：

```bash
curl -s 127.0.0.1:3000/api/health
# {"ok":true,"service":"zhijue-api","provider":"mysql","slot":30}
pm2 ls
# zhijue-api  online  ...  ↺ 0
```

日志按日期分文件：

```bash
tail -f /var/log/zhijue/api-out.log
tail -f /var/log/zhijue/api-error.log
```

> `api-error.log` 里如果出现 `P1012 Environment variable not found: DATABASE_URL`，
> 说明 `main.ts` 里的 `import 'dotenv/config'` 没生效（必须放在 import AppModule 之前）。

---

## 6. 发布管理后台

本地构建（或服务器上构建，2C2G 也能扛）：

```bash
cd frontend/admin
pnpm install
pnpm build          # 产物在 dist/
```

上传：

```bash
rsync -avz --delete frontend/admin/dist/ root@<server-ip>:/var/www/zhijue/admin/
```

成功标志：`/var/www/zhijue/admin/index.html` 与 `/var/www/zhijue/admin/assets/` 都在。

> 后台用的是 **hash 路由**（`#/utilization`），所以刷新不会把路径发给服务器；
> 但 Nginx 的 `try_files $uri $uri/ /index.html` 仍然要配——万一以后换 history 路由，这一行就是「刷新不 404」的保证。

---

## 7. Nginx 与 HTTPS

```bash
sudo cp deploy/nginx/zhijue.conf /etc/nginx/sites-available/zhijue.conf
sudo vim /etc/nginx/sites-available/zhijue.conf     # 改 server_name 为真实域名
sudo ln -sf /etc/nginx/sites-available/zhijue.conf /etc/nginx/sites-enabled/
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t && sudo systemctl reload nginx

# 证书（自动改配置并加重定向）
sudo certbot --nginx -d <域名> -m <邮箱> --agree-tos --redirect
```

逐条验证（这些就是记录单第 02、05 段的截图内容）：

```bash
curl -I https://<域名>                      # 200，且 Strict-Transport-Security/Certificate 正常
curl -s https://<域名>/api/health           # 同域反代成功：返回 JSON 而不是 404
curl -o /dev/null -s -w "%{http_code}\n" https://<域名>/index.html   # 200
curl -sI https://<域名>/api/health | grep -i "access-control"        # 应该没有 CORS 头，因为不需要
```

「刷新子路由不 404」在 hash 路由下表现为：

```bash
curl -o /dev/null -s -w "%{http_code}\n" https://<域名>/utilization   # 200（回落到 index.html）
```

---

## 8. 初始化数据

```bash
cd /srv/zhijue/backend
pnpm db:seed
```

产出（与记录单第 4 节对应）：

| 数据类型 | 数量 | 说明 |
| --- | --- | --- |
| 场地 | 5 | 研讨室 2 / 自习位 1 / 球场 1 / 琴房 1，开放时间各不相同 |
| 时段规则 | 5 组 + 1 维护窗口 | 每个场地一组开放时段（如 A302 07:00–23:00、G3 06:00–22:00），再加 A301 的午间维护 |
| 历史预约 | 39 | 含已完成、已取消、爽约（王芳停权样本），保证统计页不是空的 |
| 用户 | 8 | 学生 6 + 场地管理员 1 + 学院管理员 1 |

> 演示账号密码统一 `zhijue@123`；**评审期间不改密码**（记录单第 2 节的要求）。

---

## 9. 对象存储

1. 建 Bucket，读写权限设为「公共读」（图片要被 `<image>` 直接加载）；
2. 建 RAM 子账号，只授该 Bucket 的 `PutObject` / `GetObject`；
3. 把 AK/SK 填进 `backend/.env`（见第 4 节），`STORAGE_DRIVER=oss`；
4. 重启：`pm2 reload zhijue-api`；
5. 验证：

```bash
# 用管理员账号登录拿 token，再传一张图
TOKEN=$(curl -s -X POST https://<域名>/api/auth/login -H 'Content-Type: application/json' \
  -d '{"studentNo":"2024000001","password":"zhijue@123"}' | jq -r .token)
curl -s -X POST https://<域名>/api/uploads -H "Authorization: Bearer $TOKEN" -F "file=@./test.png"
# {"url":"https://<bucket>.<region>.aliyuncs.com/misc/2026/12/xxx.png","driver":"oss","size":27581,"mime":"image/png"}
```

6. 确认数据库里只有 URL：`mysql> SELECT photo_url FROM venues WHERE code='A301';`

---

## 10. 备份与守护

```bash
# 每天 02:10 备份，保留 7 天
sudo crontab -e
10 2 * * * /srv/zhijue/deploy/scripts/backup-db.sh >> /var/log/zhijue/backup.log 2>&1

# pm2 开机自启
pm2 save && pm2 startup      # 按输出提示复制执行那一行 sudo 命令
```

验证备份可恢复性（不要只看文件存在）：

```bash
ls -lh /var/backups/zhijue/
zcat /var/backups/zhijue/zhijue-*.sql.gz | head -20    # 能看到 CREATE TABLE
```

---

## 11. 小程序侧

1. `frontend/miniprogram/config.js` 把 `PROD` 改成 `https://<域名>/api`；
2. 微信公众平台 → 开发 → 开发设置 → 服务器域名 → request 合法域名填 `https://<域名>`；
3. 开发者工具 → 上传 → 版本号 `1.0.0`、备注 `作业三 集成发布`；
4. 公众平台 → 版本管理 → 提交审核 / 设为体验版；
5. 把体验版二维码发到群里，让**不在项目成员里**的同学扫——能进即满足第 01 段。

> 个人主体的体验版**只能被「体验成员」打开**。要让陌生手机也能进，两种做法：
> ① 现场把老师加为体验成员；② 过审核发布正式版。
> 兜底方案：管理后台是网页，手机浏览器直接开也能演示完整后台（不需要微信）。

---

## 12. 现场排障（按现象查）

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| `502 Bad Gateway` | Node 没起来 / 端口不对 | `pm2 ls`、`tail /var/log/zhijue/api-error.log`、`curl 127.0.0.1:3000/api/health` |
| 后台白屏、控制台 404 `assets/*.js` | 只传了 `index.html` 没传 `assets/` | 重跑 `rsync`，确认 `/var/www/zhijue/admin/assets/` 有文件 |
| 刷新页面 404 | Nginx 少了 `try_files` | 见第 7 节，`nginx -t` 后 reload |
| 请求报 CORS | 前端配了绝对地址（`VITE_API_BASE=http://ip:3000`） | 改成默认 `/api`，走同域 |
| 图片 403 / 打不开 | Bucket 私有读、或 RAM 没 `GetObject` | 改 Bucket ACL 或补权限 |
| 上传 413 | Nginx `client_max_body_size` 太小 | 已设 `8m`；确认改的是站点块 |
| 小程序「不在以下 request 合法域名列表」 | 后台没配域名 | 配 `https://<域名>`，或开发时勾「不校验合法域名」 |
| `P1012 Environment variable not found: DATABASE_URL` | `.env` 没被加载 | 确认 `main.ts` 首行 `import 'dotenv/config'`；确认 `.env` 在 `backend/` 下 |
| 登录 500 `table 'users' doesn't exist` | 连到了空库 / 没跑迁移 | `migrate deploy`，再 `db:seed` |
| 爽约一直不触发 | `DISABLE_CRON=1` | 改成 0，或手动 `POST /api/system/sweep` |

---

## 13. 换一张规则卡要改哪几行（答辩常问）

> 数据库查看：规则卡六项以 6 行只读镜像保存在 `rule_card` 表（`param_key / param_name / param_value / unit / description`），由后端启动时从 `.env → RULE` 自动同步；线上已有库执行 `backend/prisma/migrations/20261221000000_rule_card/migration.sql` 即可补表并写入初始 6 行，重启后按最新 `.env` 再同步一次。

1. 改 `backend/.env` 里的 `SLOT_MINUTES / MAX_DURATION_MINUTES / ADJACENT_GAP_MINUTES / BOOKING_WINDOW_DAYS / CHECKIN_GRACE_MINUTES / NOSHOW_THRESHOLD / SUSPEND_DAYS`；
2. `pm2 reload zhijue-api`；
3. 前端不用改：小程序启动时从 `GET /api/venues/rulecard` 读参数，后台的只读参数条也从同一接口取。

> 时隙网格由 `SLOT_MINUTES` 动态生成（`gridStarts()`），所以把 30 改成 20 之后，
> 空档页会立刻变成 42 格——这正是「参数从配置读，不硬编码」的价值。

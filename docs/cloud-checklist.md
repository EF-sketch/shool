# 上云采购与备案操作清单（作业三前置）

> 这份清单解决一件事：**把「还没有云服务器、还没有域名」这件事，变成一张今天就能开始勾的待办**。
> 代码与部署脚本已经就绪（`docs/deploy.md`），缺的只是这五样东西。
>
> 顺序很重要：**备案是唯一的硬等待（7–20 个工作日）**，其余都能在一天内办完。所以第 2 项今天就要提交。
>
> 需要「**点哪个菜单、填哪个框、成功标志是什么**」的版本见 `docs/cloud-setup-guide.md`（菜单级逐步操作单）；本文件是速查清单，那份是照着做的操作单。

## 0. 一页纸总览

| # | 需要什么 | 大约多久 | 花钱吗 | 卡不卡人 |
| --- | --- | --- | --- | --- |
| 1 | 云服务器 2C2G / Ubuntu 22.04 | 10 分钟 | ¥10–30/月（学生机更便宜） | 不卡 |
| 2 | **已备案域名** | **7–20 个工作日** | 域名 ¥10–40/年；备案免费 | **卡全流程** |
| 3 | 云 MySQL 8.0（或服务器自建） | 10 分钟 | 学生机常送/¥15 起 | 不卡 |
| 4 | 对象存储 OSS Bucket + AK/SK | 10 分钟 | 按量，几乎为 0 | 不卡 |
| 5 | **正式小程序 AppID**（换掉测试号） | 5 分钟注册 | 免费 | 体验版必须 |

## 1. 云服务器

- [ ] 选 2 核 2G / 40G 系统盘 / Ubuntu 22.04 LTS（阿里云 ECS、腾讯云 CVM 均可；学生认证有特价）
- [ ] 安全组只放 **22 / 80 / 443**（不要开 3306、3000）
- [ ] 记下公网 IP：`________________`
- [ ] 确认可以 `ssh root@<IP>` 登录（先改密码/加公钥，别留弱口令）

> 2C2G 够用：后端 NestJS 常驻约 120–180 MB，Nginx + MySQL 客户端很轻。`deploy/pm2/ecosystem.config.js` 里已设 `max_memory_restart: 512M` 兜底。

## 2. 域名与备案（**今天就提交**）

- [ ] 买域名（`zhijue-xxx.com` / `.cn` 都行，别用 `.top` 这类风控严的）
- [ ] **提交 ICP 备案**（在买域名的同一家云厂商控制台里走「备案」入口）
  - 个人备案材料：身份证正反面、手持身份证照、手机号、邮箱；部分省份要《网站备案信息真实性核验单》
  - 主体信息里「网站名称」写「智约校园共享空间预约平台」；「服务内容」选「其他」或「教育」
  - **备案期间域名不能访问 80/443**，所以第 3–6 步先用 IP 调通，备案下来再切域名
- [ ] 备案号下来后填进《上线记录单》第 3 段「02 域名证书」行：`ICP 备案号：____________`
- [ ] DNS 加两条 A 记录（备案通过后再加）：
  - `@` → 服务器 IP
  - `www` → 服务器 IP

> 如果实在来不及备案：作业三文档里写了「没有条件的同学不要求」，但要提前跟老师说清楚，别到答辩才发现。
> 兜底方案：管理后台是普通网页，用 `http://<IP>:8080` 也能演示功能（证书与域名两项如实打 □）。

## 3. 云 MySQL

- [ ] 建实例：MySQL **8.0**，字符集 `utf8mb4`，规格最小档即可
- [ ] 建库 `zhijue`，建账号 `zhijue`@`%`，**只授 `SELECT, INSERT, UPDATE, DELETE`**（不授 DROP/DELETE 表级删除——这也是 C-11「日志不可删」的第二道保障）
- [ ] 白名单只填**服务器公网 IP**（不要开 0.0.0.0/0）
- [ ] 打开「自动备份」，保留 7 天
- [ ] 记下连接串：`mysql://zhijue:<密码>@<内网或公网地址>:3306/zhijue`
- [ ] 用 `mysql -h <地址> -u zhijue -p zhijue -e "select 1"` 验一次

## 4. 对象存储 OSS

- [ ] 建 Bucket：读写权限 **公共读**（图片要能被 `<image src>` 直接加载）
- [ ] 跨域 CORS 不用配（同域反代 + 公共读足够）
- [ ] 建 RAM 子账号，只授 `oss:PutObject` / `oss:GetObject`，范围限定到这个 Bucket
- [ ] 生成 AccessKey 并把 **AK/SK 只写进服务器 `backend/.env`**（不进仓库、不写进文档）
- [ ] 记下：`OSS_REGION=________`、`OSS_BUCKET=________`
- [ ] **先验一遍再部署**：`node deploy/scripts/verify-oss.js`（put → 匿名 GET → delete 三步全过，才算桶和 AK 都对）

> 本地不配 OSS 也能跑：`STORAGE_DRIVER=local` 会把图片写到 `backend/uploads/`，接口完全一样。
> 答辩现场如果想演示「真的进了 OSS」，把驱动切成 `oss` 后重新上传一张即可，数据库里始终只有 URL。

## 5. 正式小程序 AppID

当前用的是**测试号**（`wxce6f4821fe2ee8d4`）。测试号的限制是硬的：

| 能力 | 测试号 | 正式小程序（个人主体） |
| --- | --- | --- |
| 上传体验版 | ❌ | ✅ |
| 提交审核 / 发布 | ❌ | ✅ |
| 成员管理（加组员/加体验成员） | ❌ 根本没有这个入口 | ✅ |
| 配置 request 合法域名 | ❌ | ✅ |

- [ ] 到 `mp.weixin.qq.com` 注册「小程序」，主体选**个人**（免费，需身份证 + 本人微信扫码）
- [ ] 拿到新 AppID：`________________`
- [ ] 在 `frontend/miniprogram/project.config.json` 改 `appid`
- [ ] 后台「开发管理 → 开发设置 → 服务器域名」把 `https://<你的域名>` 加进 **request 合法域名**
- [ ] 用开发者工具「上传」→ 后台版本管理里设为体验版 → 生成二维码
- [ ] 把组员/老师加为**体验成员**（只有体验成员能扫码打开体验版）

## 6. 拿到这五样之后

```bash
# 1) 服务器初始化（Node/pnpm/pm2/Nginx/certbot + 目录 + logrotate + ufw）
bash deploy/scripts/install-server.sh

# 2) 发后端：拉代码 → install → prisma generate → migrate → build → pm2
bash deploy/scripts/deploy-backend.sh

# 3) 前端构建（本地或服务器上都行）
cd frontend/admin && pnpm install && pnpm build
rsync -av --delete dist/ root@<IP>:/var/www/zhijue/admin/

# 4) Nginx + 证书
cp deploy/nginx/zhijue.conf /etc/nginx/conf.d/zhijue.conf   # 改域名与证书路径
certbot --nginx -d <域名> -d www.<域名>
nginx -t && systemctl reload nginx

# 5) 灌初始化数据
bash deploy/scripts/deploy-backend.sh --seed   # 或 ssh 进去 pnpm db:seed

# 6) 一条命令把《上线记录单》13 项检查全跑一遍并留证据
node deploy/scripts/verify-online.js https://<域名> --json docs/evidence/verify-online-prod.json
```

第 6 步全绿（16/16）之后，《上线记录单》里剩下的 4 个 □ 就可以依次勾上并截图存档了。

## 7. 常见卡点（按发生概率排序）

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| 域名打开是「未备案」拦截页 | 备案没下来或解析到了未备案的 IP | 等备案；有时 2 小时后生效 |
| `certbot` 失败：`Timeout during connect` | 80 端口未放行 / 安全组没开 | 安全组开 80，`ufw allow 80` |
| 后台首页能开，刷新 `/utilization` 404 | `try_files` 没写或 `root` 指错 | 对照 `deploy/nginx/zhijue.conf` 第 20–24 行 |
| 后台能开但接口 502 | 后端没起或 pm2 崩了 | `pm2 logs zhijue-api --lines 50` |
| 小程序报 `url not in domain list` | 合法域名没配 / 配了但没重启工具 | 后台配 `https://<域名>`，工具里重新编译 |
| 体验版扫码「无权限」 | 扫码人不是体验成员 | 后台加体验成员，或用正式版 |
| 上传图片 413 | Nginx `client_max_body_size` 太小 | 已配 `8m`；若改过记得 reload |
| 登录报 500 `Table 'main.users' doesn't exist` | 库连对了但没建表 | `prisma migrate deploy` 或 `db push` |

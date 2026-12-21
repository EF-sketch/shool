# 智约 · 校园共享空间预约平台

> 把学校里最难约的东西——研讨室、自习位、球场、琴房——变成一个可以被预约、被释放、被追责的资源。
>
> 计算机学院 · 专业基础实践（2026—2027 学年第一学期）课程设计 · 

| 项 | 内容 |
| --- | --- |
| 项目代号 | 智约（ZhiYue） |
| 仓库地址 | [github.com/EF-sketch/shool](https://github.com/EF-sketch/shool)（SSH：`git@github.com:EF-sketch/shool.git`，见第 5.4 节） |
| 当前阶段 | 作业三 · 集成发布（已部署到公有云：管理后台 + API + MySQL 8，16 项线上自检全通过；33 条验收用例全绿） |
| 线上地址 | 管理后台 <http://123.207.248.8/>　·　接口健康检查 <http://123.207.248.8/api/health>　·　tag `a3-online` |
| 文档版本 | v1.3（2026-12-06，含部署上线、线上自检证据与上线记录单） |
| 技术栈 | 微信小程序原生 · Vue 3 + Element Plus · Node.js + NestJS + Prisma · 本地 SQLite / 云上 MySQL 8 |

---

## 目录

1. [项目简介与业务规则卡](#1-项目简介与业务规则卡)
2. [技术选型与理由](#2-技术选型与理由)
3. [系统架构](#3-系统架构)
4. [仓库目录结构](#4-仓库目录结构)
5. [Git 分支策略与提交规范](#5-git-分支策略与提交规范)
6. [环境要求](#6-环境要求)
7. [启动步骤](#7-启动步骤)
8. [环境变量清单](#8-环境变量清单)
9. [常见错误排查](#9-常见错误排查)
10. [文档索引](#10-文档索引)
11. [部署上线（作业三）](#11-部署上线作业三)
12. [小组成员](#12-小组成员)

---

## 1. 项目简介与业务规则卡

### 1.1 一句话定位

学生用微信小程序查空档、下单、扫码签到；场地管理员用 Web 后台维护场地与时段、审批、处理爽约；学院管理员管账号角色、看全院统计与操作日志。

核心闭环五步：**查空档 → 提交预约 → 到店签到 → 结束释放 → 信用结算**。前三步决定及格线，后两步决定差距。

### 1.2 业务规则卡（学期内不得更换）

| 序号 | 参数 | 本组取值 | 判定口径 |
| --- | --- | --- | --- |
| 1 | 最小预约粒度 | **30 分钟** | 起止时间必须落在 00 分或 30 分，且时长是 30 分钟的整数倍 |
| 2 | 单次最长时长 | **2 小时** | `end - start ≤ 120 分钟` |
| 3 | 相邻时段 | **需间隔 30 分钟** | 半开区间 `[start, end)`；相邻两单之间的空隙 `< 30 分钟` 判为冲突，等于 30 分钟允许 |
| 4 | 提前预约窗口 | **7 个自然日（含当日）** | 可约日期 ∈ `[今天, 今天 + 6 天]` |
| 5 | 未签到自动释放 | **20 分钟** | 开始后 20 分钟仍未签到 → 置 `NO_SHOW`，剩余时段从下一个 30 分钟网格点起重新开放 |
| 6 | 爽约停权 | **累计 3 次，停权 14 天** | 滚动 30 个自然日内「未消费」的 `NO_SHOW` 达 3 次 → 停权 14 天；触发停权的 3 次标记为已消费，解除后计数归零，到期自动解除 |

> 参数取值与《业务规则卡确认单》一致，是需求、编码、验收的唯一口径来源。改动参数等于改动整套边界用例，因此学期内不允许更换。
>
> 参数之间的相互作用（状态机、扣分、释放、并发、利用率口径等 19 条）已在需求说明书 **附录 B「规则口径冻结表」F-01～F-19** 定死，含四处本来会互相打架的地方：停权期短于统计窗口导致的「到期即再停权」、信用分与爽约次数两套阈值、唯一索引挡不住间隔违规、提前离开与利用率口径冲突。

### 1.3 与示例规则卡的差异（防同质化）

课程给出的示例规则卡（No.17）为「20 分钟 / 3 小时 / 间隔 15 分钟 / 3 天 / 15 分钟 / 2 次 7 天」。本组六项全部不同，直接后果是：时隙表切片方式、冲突判定 SQL、边界用例预期结果、状态机超时阈值、信用规则表结构均需重写，不能照抄。

尤其第 3 项：本组间隔 **30 分钟** 恰好等于一个粒度，意味着相邻两单之间必须空出整整一个时隙；而示例的 15 分钟小于 20 分钟粒度，在整点网格上根本触发不到，属于「写了但测不出」的规则。这是本组选择 30 分钟的原因。

### 1.4 闭环五步：每一步落在哪（可当场对照）

课程验收按「查空档 → 提交预约 → 到店签到 → 结束释放 → 信用结算」五步走，前三步是及格线，后两步是加分项。下表把每一步对应到具体页面、接口、数据落点和用例，答辩时照着点一遍即可。

| 步骤 | 必做/加分 | 学生端看到什么 | 后端落点 | 数据与机制 | 对应用例 |
| --- | --- | --- | --- | --- | --- |
| ① 查空档 | 必做 | 空档页顶部「第 1 步 · 查空档」+ 7 天日期条 + 场地卡 + 30 分钟时段格（六态：可约/已约/需间隔/维护/关闭/已过） | `GET /api/venues/:id/availability`（`venues.service.availability()`） | 读 `slots` + `maintenance_windows`；维护窗口内的格子返回 `MAINTENANCE`，学生端不可点 | TC-02、TC-15 |
| ② 提交预约 | 必做 | 确认预约页：起止时间、人数、用途、规则校验提示、底部提交条 | `POST /api/bookings`（`bookings.service.create()`） | 事务内先 `SELECT … FOR UPDATE` 锁资源行再判间隔，写 `bookings` + `booking_slots`（唯一索引兜底）；并发只成功一个 | TC-03、TC-07～10、TC-18、TC-19 |
| ③ 到店签到 | 必做 | 签到页：扫门牌 / 输 6 位码 / 演示码 + 「距自动释放 N 分」倒计时 | `POST /api/checkin`（支持 `venueCode` 门牌码） | 窗口 `[开始−15, 开始+20]`；同事务写 `occupancy_records`（利用率分子） | TC-06、TC-06b、TC-25 |
| ④ 结束释放 | 加分 | P4 我的预约：卡片进度点走到第 4 步；用完点「**结束使用**」签退，剩余时段立刻回到可约池；超时未签到则变「已爽约」，注明「时段已回到可约池」 | `POST /api/bookings/:id/finish`（学生签退，返回 `released/releasedFrom/releasedSlots`）+ 定时任务 `sweep()` 兜底（每 5 分钟，可手动触发） | 提前签退把「下一个 30 分钟边界」之后的 `booking_slots` 与 `occupancy_records` 一起删掉、`endMin` 截到释放点（F-17 v2）；爽约路径同样删除占位释放时段 | TC-27b（提前签退释放 + 相邻仍留 30 分钟）、TC-26（爽约释放） |
| ⑤ 信用结算 | 加分 | 信用分页：分数环、流水（+1/−10/−2）、停权横幅与「再爽约几次停权」提示 | `GET /api/stats/credit`、`POST /api/appeals` | `credit_logs` 记流水；累计 3 次（未消费）→ `suspensions` 停权 14 天；申诉成立则撤销爽约并回滚信用分 | TC-26（爽约扣分）、TC-28（停权与解除） |

> 后台的四个模块正好对应这条链的「供给侧」与「治理侧」：B1 场地与时段（① 的开放与管理）、B2 预约审批（② 的人工判断项）、B4 爽约名单（④⑤ 的判定与停权）、B5 利用率统计（④ 的口径来源）。
>
> 学生端每张预约卡片上都有一排 `①→⑤` 的进度点（`pages/my-bookings`），当前步高亮——这张卡就是「闭环走到哪了」的可视化。

### 1.5 AI 五步：每一格对应哪段代码（答辩对照页）

课程要求「小程序里必须有的 AI 能力」是五步一条链，本项目按这条链实现，逐步可点：

| 步骤 | 课程要求 | 本项目的实现 | 代码位置 | 对应用例 |
| --- | --- | --- | --- | --- |
| 01 抽槽位 | LLM 负责：日期·时段·人数·偏好 | 默认走**规则解析**（正则 + 词表，完全不联网）；`AI_PROVIDER=openai` 时先调模型，`response_format=json_object` 固定字段 | `backend/src/modules/ai/ai.service.ts` 的 `ruleParse()` / `parseWithLLM()` | TC-05 |
| 02 缺就追问 | LLM 负责：不猜，反问「用多久？」 | 缺时间 → 问「想约几点？」；缺时长 → 问「打算用多久？」，各配 3 个可点选项；人数不追问（只影响容量过滤） | `buildClarify()` 返回 `clarify`；小程序 `pages/slot-search/index.js` 的 `onAiOption()` | TC-05、TC-05b |
| 03 查可用 | 后端负责：确定性查询，排除维护与取消 | 解析完一律回 `venues.availability()`，六种状态由 SQL + 规则算出，AI 不参与 | `AiService.search()` 末尾；`VenuesService.availability()` | TC-02、TC-15 |
| 04 给候选 | 后端 + LLM：3 个结果，各配一句理由 | 可约的排前面，**最多 3 个**，每个带 `reason`（如「14:00-14:30 已被预约」）与 `suggestedStart` | 同上；小程序 `pages/slot-search/index.wxml` 的 `.ai-cands` | TC-05b、TC-05c |
| 05 确认下单 | 用户 + 后端：调预约接口，走同一套校验 | 候选卡「约这个」只带 `venueId + date + start + end` 进下单页，最终仍打 `POST /api/bookings`——被规则卡拒绝就是 409 | `onAiPick()` → `pages/booking/index.js`（`end` 预选）→ `POST /api/bookings` | TC-05c |

三条原则的落地方式：

- **只翻译，不判断**：`/ai/search` 的返回体里固定带 `boundary` 字段，写明「可用性由 availability 的规则判定给出，AI 不参与」；模型永远不读数据库。
- **输出必须结构化**：`parsed` 固定六字段；LLM 走 `response_format: json_object`，解析失败直接回落规则解析，用户不会卡住。
- **降级处理**：模型超时/报错 → `logger.warn` + 规则解析；规则解析也失败不会发生（纯本地），最坏情况是槽位缺失 → 走 02 追问。

答辩现场的最小演示脚本（30 秒）：输入课程那句「明天下午三点，两个人，安静点的地方」→ 弹出「打算用多久？」→ 点「1 小时」→ 出现 3 张候选卡（各带一句理由）→ 点第一张的「约这个」→ 下单页已填好 15:00–16:00 → 提交，成功或按规则报错，全程 AI 只翻译。

---

## 2. 技术选型与理由

| 层 | 选型 | 理由 | 被否方案及原因 |
| --- | --- | --- | --- |
| 学生端 | 微信小程序原生（WXML/WXSS/JS） | 课程要求体验版可被非本组成员扫码打开；原生包体小、扫码/相机能力开箱即用 | Taro / uni-app：多一层编译，问题定位要跨框架，答辩讲不清 |
| 管理后台 | Vue 3 + Vite + Element Plus + Pinia | 表格、表单、弹窗组件齐全，AI 生成 CRUD 质量高；构建产物是纯静态包，Nginx 直接托管 | React + AntD：团队既有 Vue 基础，换栈无收益 |
| 后端 | Node.js 20 + NestJS 10（TypeScript） | 与前端同语言，接口契约用 DTO + class-validator 一处定义；模块化结构天然适配「按功能分模块」的分工方式 | Spring Boot：单机 2C2G 上 JVM 常驻内存偏高，冷启动慢；PHP：团队不熟 |
| ORM | Prisma 5 | 迁移文件可入库、可回滚；复杂冲突判定用 `$queryRaw` 写原生 SQL，不被 ORM 挡住 | TypeORM：迁移与关系配置噪声大 |
| 数据库 | MySQL 8.0（InnoDB） | 事务 + 唯一索引做并发兜底；学校课程与云厂商都默认支持 | PostgreSQL：云上选型成本高，团队不熟 |
| 部署 | Nginx + PM2 + 云服务器（2C2G） | 静态包托管与 `/api` 反代同一台机器，避免跨域；PM2 守护 + 开机自启 | Docker Compose：单机场景收益有限，排障多一层 |
| 对象存储 | 云厂商 OSS / COS | 签到照片、场地图片走对象存储，数据库只存 URL | 二进制存库：备份体积爆炸、慢查询 |

> 技术栈属于工程约定，允许在作业二开工前调整；调整须在 `docs/` 下留一次决策记录。**规则卡六项参数不允许调整。**

---

## 3. 系统架构

```mermaid
flowchart LR
    subgraph 客户端
        A[微信小程序<br/>学生端 6 页]
        B[Vue 3 管理后台<br/>管理员 6 模块]
    end

    subgraph 接入层
        N[Nginx<br/>静态托管 + /api 反代 + HTTPS]
    end

    subgraph 应用层
        API[NestJS API<br/>鉴权 / 校验 / 事务]
        JOB[定时任务<br/>20 分钟未签到扫描<br/>停权到期解除]
    end

    subgraph 数据层
        DB[(MySQL 8.0 / 本地 SQLite<br/>唯一索引 + 资源行锁兜底并发)]
        OSS[(对象存储<br/>照片 / 图片)]
    end

    A -->|HTTPS| N
    B -->|HTTPS| N
    N --> API
    API --> DB
    API --> OSS
    JOB --> DB
    API -.->|订阅消息| A
```

分层职责：

- **接入层**：只做 TLS 终止、静态资源、反向代理，不写业务逻辑；`/api` 与页面同域，因此不存在跨域配置。
- **应用层**：鉴权（JWT）→ 参数校验（DTO）→ 业务规则（Service）→ 事务提交（Prisma）；所有「能不能约」的判断都在这一层的确定性代码里，模型不参与。
- **数据层**：`booking_slots` 对 `(venueId, date, startMin)` 建唯一索引，作并发超卖的最后一道闸；提交事务内先 `SELECT ... FOR UPDATE` 锁**资源行**再判 30 分钟间隔，两道防线缺一不可（见 `docs/database.md` 2.5）。
- **定时任务**：每 **5 分钟**扫一次：`PENDING` 且开始后 20 分钟未签到 → `NO_SHOW` 并释放时段；`CHECKED_IN` 且已过结束时间 → `COMPLETED`；停权到期自动解除。扫描周期必须小于「未签到自动释放 = 20 分钟」，否则释放会迟到最多一个周期。

---

## 4. 仓库目录结构

```
校园共享空间预约平台/
├── frontend/
│   ├── miniprogram/                 # 微信小程序（学生端，6 页）
│   │   ├── pages/
│   │   │   ├── slot-search/         # P1 空档查询
│   │   │   ├── booking/             # P2 预约下单
│   │   │   ├── checkin/             # P3 扫码签到
│   │   │   ├── my-bookings/         # P4 我的预约
│   │   │   ├── cancel-appeal/       # P5 取消与申诉
│   │   │   └── credit/              # P6 信用分
│   │   ├── components/              # 通用组件（时段条、状态标签、空态）
│   │   ├── api/                     # 接口封装，与后端 DTO 一一对应
│   │   ├── utils/                   # 时间与格式化工具（时区、网格对齐）
│   │   ├── styles/                  # 全局 WXSS 变量
│   │   └── app.json / app.js / project.config.json
│   └── admin/                       # Vue 3 管理后台（6 模块）
│       ├── src/
│       │   ├── api/                 # axios 实例与接口定义
│       │   ├── views/               # 场地与时段 / 预约审批 / 用户角色 / 爽约名单 / 利用率 / 操作日志
│       │   ├── components/          # 布局、表格、图表封装
│       │   ├── router/              # 路由与菜单权限守卫
│       │   ├── stores/              # Pinia：登录态、字典
│       │   ├── styles/              # 变量与重置样式
│       │   └── utils/
│       ├── public/
│       └── vite.config.ts / package.json
├── backend/                         # NestJS API（38 个路由，见 docs/api.md）
│   ├── src/
│   │   ├── config/                  # rulecard.ts：六项参数的唯一来源（读 .env）
│   │   ├── common/                  # 守卫、装饰器、异常过滤器、审计服务、PrismaService（含资源行锁）
│   │   ├── modules/                 # auth / venues / bookings / checkin / noshow / appeals / stats / users / audit / ai / storage
│   │   ├── app.module.ts
│   │   ├── health.controller.ts     # GET /api/health，探活用
│   │   └── main.ts                  # 先加载 .env，再 bootstrap
│   ├── prisma/
│   │   ├── schema.prisma            # MySQL（上云用）
│   │   ├── schema.sqlite.prisma     # SQLite（本地演示，与上一份只差 provider 一行）
│   │   └── seed.ts                  # 5 场地 / 8 账号 / 3024 时隙 / 39 条历史预约
│   ├── test/                        # api.e2e-spec.ts：33 条用例（TC-01～TC-28 + TC-05b/05c、TC-06b/06c、TC-27b）
│   ├── uploads/                     # STORAGE_DRIVER=local 时的图片落点（gitignore）
│   ├── pnpm-workspace.yaml          # allowBuilds：放行 prisma / esbuild 等 postinstall
│   └── .env.example
├── deploy/
│   ├── nginx/zhijue.conf            # 静态托管 + try_files 回退 + /api 同域反代 + HTTPS
│   ├── pm2/ecosystem.config.js      # fork 单实例、内存上限、日志按日期
│   ├── docker/                      # 备用容器化方案
│   └── scripts/                     # install-server / deploy-backend / backup-db / local-rehearsal
├── docs/                            # 全部交付文档
│   ├── 作业一-业务规则卡确认单.docx / .pdf
│   ├── 作业一-需求说明书.docx / .pdf
│   ├── 作业一-小组分工与贡献表.docx / .pdf
│   ├── 作业一-低保真原型.docx / .pdf
│   ├── api.md                       # 接口文档（作业二）：五组接口 + 文件存储 + 错误码表 + 调用对照
│   ├── database.md                  # 数据库设计说明（作业二）：14 张表（含 rule_card 规则参数镜像）、索引、字段取值、seed
│   ├── deploy.md                    # 部署文档（作业三）：13 节，从空服务器到可访问
│   ├── 作业三-上线记录单.docx / .pdf  # 上线记录单（作业三）：六段 13 项 + 自检六问
│   ├── ai-log.md                    # AI 使用日志（当前 17 条）
│   ├── prototype/                   # 原型源文件（12 个 HTML，可改后重新截图）
│   ├── images/prototype/            # 原型截图（由 prototype/*.html 生成）
│   ├── images/miniprogram/          # 小程序真机/模拟器截图（含六态时段、AI 五步、签退）
│   ├── images/online/               # 部署演练截图（静态托管 + 同域反代后的后台 6 页）
│   ├── images/qrcodes/              # 场地门牌二维码（ZHIYUE|<场地编号>）
│   └── materials/                   # 课程原始材料：课件、四次作业要求、五个模板（只读留档）
├── scripts/                         # 本地开发辅助脚本
├── .gitignore
├── .gitattributes
└── README.md
```

目录约定三条：

1. **前端、后端、文档、部署脚本四者分离**，任何一方不往另一方目录里塞文件。
2. `docs/` 只放交付物与源文件，不放代码；构建产物（`dist/`、`node_modules/`）一律不入库。
3. 后端按业务模块切目录，**一个模块一个人负责**，减少同一文件的并发修改。

---

## 5. Git 分支策略与提交规范

### 5.1 分支模型

```
main ───●────────────●──────────────●─────────▶  可演示 / 可部署
         \          /              /
feat/...  ●──●──●──●              /            功能分支，一次一件事
                        feat/... ●──●──●
```

- `main`：**主干，永远可跑**。每次合并打 tag（`a1`、`a2`、`a3`、`a5-archive`）。
- `feat/<阶段>-<模块>`：功能分支，从 `main` 切出，命名小写短横线。例：`feat/s1-slot-model`、`feat/s2-booking-api`、`feat/s3-checkin-job`、`feat/s4-admin-stats`。
- `fix/<模块>`：缺陷修复分支，例 `fix/slot-conflict-boundary`。
- `docs/<主题>`：纯文档改动，例 `docs/requirement-v0.2`。

分支已建立（`git branch -a` 可查），功能分支以当前主干为起点，开工时先 `git pull --rebase`。

> **实际用法的说明（避免文档与历史对不上）**：作业一、作业二的后端与前端骨架是组长一人连续开发的，按「一次提交一件事」的粒度直接提交到 `main`（提交信息仍是 Conventional Commits，见 `git log --oneline`）。四条 `feat/*` 已建立并推送到远端，从作业三开始并行推进（部署、接口联调、小程序提审、答辩材料四条线）时按上面的模型走：从 `main` 切分支 → 完成 → PR → Squash 合并。


### 5.2 合并规则

1. 合并前必须：本地跑通 `node scripts/check-api-contract.js`（前端调用与后端路由、接口文档三方一致）与 `backend` 的 33 条用例；PR 描述写清「改了什么、为什么、怎么验」。
2. 合并方式统一 `Squash and merge`，保持主干历史线性、一次提交一件事。
3. 冲突由**后提交者**解决，解决后在群里说明改了哪些文件，避免互相覆盖。
4. 禁止 `git push -f` 到 `main`；禁止提交 `.env`、密钥、数据库导出文件。

### 5.3 提交信息（Conventional Commits）

```
<type>(<scope>): <subject>

type：feat | fix | docs | test | refactor | chore | perf
scope：slot | booking | checkin | credit | admin | db | deploy | docs
```

示例：

```
feat(slot): 冲突判定改为半开区间并加入 30 分钟相邻间隔
fix(booking): 修复并发下同一时隙产生两单的问题
docs(srs): 补充 C-08 未签到释放的系统行为
```

一次提交只做一件事；提交信息写「做了什么」，不写「update」「修改一下」。

### 5.4 首次推送远程仓库

```bash
git remote add origin git@github.com:EF-sketch/shool.git
git push -u origin main
git push origin --all          # 同步各功能分支
```

本组仓库地址为 `git@github.com:EF-sketch/shool.git`（HTTPS 形式：`https://github.com/EF-sketch/shool.git`）。
推送后请确认**教师账号可只读访问**；用 SSH 推送需先在 GitHub 账号里登记本机公钥（`ssh -T git@github.com` 验证）。

---

## 6. 环境要求

| 工具 | 版本 | 用途 |
| --- | --- | --- |
| Node.js | ≥ 20（实测 v24.21.0） | 后端与后台构建 |
| pnpm | 11.x（实测 11.28.5） | 包管理。**不要用 npm**：构建脚本白名单写在 `pnpm-workspace.yaml`，见 9 节第 1 条 |
| 数据库 | 本地 **SQLite**（默认，零安装）/ 云上 **MySQL 8.0** | 两份 schema 只差 `provider` 一行，换库只改 `DATABASE_URL` |
| 微信开发者工具 | 稳定版 | 小程序调试与上传体验版 |
| Git | ≥ 2.40 | 版本管理 |

> 时区必须统一为 `Asia/Shanghai`。数据库、Node 进程两处时区不一致，会让「20 分钟未签到」的判定整体偏移，这是本项目最容易踩的坑之一。
>
> 本机没有安装 MySQL，所以本地演示跑 SQLite；上云切 MySQL 的步骤见作业三的部署文档。

---

## 7. 启动步骤

> 作业二阶段：后端、管理后台、小程序三端已全部跑通，33 条用例全绿。以下命令按顺序执行即可从零复现。

### 7.0 最省事：双击脚本（Windows）

| 脚本 | 作用 |
| --- | --- |
| `scripts\setup.cmd` | **第一次**跑：装依赖 → 生成 `.env` → 建 `dev.db` → 灌演示数据（5 场地 / 8 账号 / 39 预约） |
| `scripts\dev-start.cmd` | 一次起「后端 + 后台」两个窗口，并打开浏览器 |
| `scripts\dev-backend.cmd` | 只起后端（缺 `.env` / `dev.db` / `node_modules` 会自动补齐） |
| `scripts\dev-admin.cmd` | 只起后台（首次自动 `pnpm install`） |
| `scripts\dev-test.cmd` | 跑 33 条用例，结束停住不关窗口 |

三个启动脚本都 `call scripts\find-node.cmd`，按 **PATH → `%ProgramFiles%\nodejs` → `%LOCALAPPDATA%\Programs\nodejs` → `%DSH_NODE%`** 的顺序找 `node.exe`，
找不到时直接打印「装 Node 20+ / `npm install -g pnpm`」而不是静默失败。
所以**组员的电脑只要装好 Node 20+ 与 pnpm 就能直接双击**，不需要本机这套 DSH 运行时。

> 组员第一次上手看 [`docs/run-locally.md`](docs/run-locally.md)：含两种协作模式（各自跑一套 / 连同一台后端）、
> `VITE_PROXY_TARGET` 指向别人后端的写法、真机调试改 `LAN` 的方法，以及一张 9 条的报错对照表。
> 等价的手工命令见 7.1～7.5。

### 7.1 克隆与环境自检

```bash
git clone git@github.com:EF-sketch/shool.git
cd shool
git branch -a                 # 应看到 main 与 feat/* 分支

node -v                       # 期望 v20 以上
pnpm -v                       # 期望 11.x
```

### 7.2 后端（必须最先起）

```bash
cd backend
pnpm install                  # 若报 ERR_PNPM_IGNORED_BUILDS，见第 9 节第 1 条
cp .env.example .env          # 默认已指向本地 SQLite，开箱可用；.env 不入库
pnpm db:push:sqlite           # 建表，生成 backend/dev.db
pnpm db:seed                  # 演示数据：5 场地 / 8 账号 / 3024 时隙 / 39 条历史预约
pnpm start:dev                # http://localhost:3000/api
```

验证：

```bash
curl http://localhost:3000/api/health
# {"ok":true,"provider":"sqlite","rulecard":{"slotMinutes":30,"maxDurationMinutes":120,...}}
```

演示账号（密码统一 `zhijue@123`）：

| 学号 | 姓名 | 角色 | 绑定场地 |
| --- | --- | --- | --- |
| `2024000001` | 惠老师 | 学院管理员 | 全院 |
| `2024000002` | 陈馆员 | 场地管理员 | A301 / A302 / B205 |
| `202425001431` | 李明 | 学生 | — |
| `202425001432` | 王芳 | 学生（停权中，用于演示 403） | — |

### 7.3 管理后台

```bash
cd frontend/admin
pnpm install
pnpm dev                      # http://localhost:5173，/api 由 vite 代理到 3000
pnpm build                    # 产物 dist/，交给 Nginx 托管（hash 路由，刷新不 404）
```

用 `2024000001 / zhijue@123` 登录后逐页点：场地与时段 → 预约审批 → 用户与角色 → 爽约名单 → 利用率统计 → 操作日志。

两个 Windows 上的小坑：
- 开发服务器已设 `host: true`，`localhost:5173` 与 `127.0.0.1:5173` **都能打开**。若你改回固定绑 `localhost`，某些机器上 `localhost` 只解析到 `::1`，用 `127.0.0.1` 访问会报「无法连接到远程服务器」。
- 改完 `vite.config.js` 时，正在跑的 dev server 可能因 Windows 文件锁直接崩掉（`EBUSY: resource busy or locked, watch '.vite.config.js.*.tmpdir'`）。删掉残留的 `.vite.config.js.*.tmpdir` 目录，重新 `pnpm dev` 即可。

### 7.4 小程序

1. 微信开发者工具 → 导入项目 → 目录选 `frontend/miniprogram`（本地联调用测试号即可；出体验版必须换正式 AppID，见 `docs/cloud-checklist.md` 第 5 节）；
2. 「详情 → 本地设置」勾选 **不校验合法域名**，用 `http://127.0.0.1` 联调；
3. 后端地址只在 `frontend/miniprogram/config.js` 一个文件里配，优先级 **登录页长按改的地址 → 开发者工具用 `LOCAL` → 真机/体验版用 `PROD` → 兜底 `LAN`**。当前 `PROD` 已填 `http://123.207.248.8/api`（公网 IP + HTTP，任何联网手机都能连，但只对**真机调试**有效）；拿到备案域名与证书后，把 `PROD` 换成 `https://<域名>/api` 即可，不用改别的代码；
4. 编译预览：登录 → 空档查询 → 下单 → 我的预约 → 签到（页面上有「用演示码试一次」按钮，码是按当前窗口动态算的）→ 信用分。

### 7.5 跑 33 条验收用例

```bash
cd backend
node node_modules/jest/bin/jest.js --runInBand --silent
# Test Suites: 1 passed
# Tests:       33 passed, 33 total
```

用例与 `docs/作业一-需求说明书.docx` 第 5 章的表 5-1 一一对应（TC-01～TC-28），`test/global-setup.js` 每次重建独立的 `prisma/test.db`，不污染开发库。

### 7.5.1 一条命令做前后端契约自检

```bash
node scripts/check-api-contract.js
```

它把「后端 `@Get/@Post/@Patch` 真实路由（38 条）」与「小程序、后台两份接口封装」「`docs/api.md` 的章节」对三遍，任何一处对不上就以退出码 1 结束。防的就是这类事故：后端改了路径、前端忘改，只有点到那一页才 404。

### 7.5.2 小程序静态自检（打不开开发者工具时也能查）

```bash
node scripts/check-miniprogram.js          # 加 --verbose 会列出 {{}} 里未声明的字段提示
```

查三件事：`app.json` 登记的页面四件套是否齐全、WXML 里 `bindtap` 绑定的处理函数在页面 JS 里是否真的存在、`require` 的相对路径是否存在。这三类是「一进页面就报 `xxx is not a function`」的常见原因，在启动工具前就能拦住。

### 7.6 答辩现场「换一张规则卡」

六项参数全部来自 `.env`（`SLOT_MINUTES` / `MAX_DURATION_MINUTES` / `ADJACENT_GAP_MINUTES` / `BOOKING_WINDOW_DAYS` / `CHECKIN_GRACE_MINUTES` / `NOSHOW_THRESHOLD` + `SUSPEND_DAYS`），由 `src/config/rulecard.ts` 统一读取，前端从 `GET /api/venues/rulecard` 拉取并渲染文案。改参数只需：改 `.env` → 重启后端 → 前端自动跟随，**不需要改任何业务代码**。

---

## 8. 环境变量清单

后端 `backend/.env`（**仅提交 `.env.example`，真实值不入库**）：

| 变量 | 示例值 | 说明 |
| --- | --- | --- |
| `DATABASE_URL` | `file:../dev.db`（本地）/ `mysql://user:__PASSWORD__@127.0.0.1:3306/zhijue`（云上） | Prisma 连接串。**SQLite 相对路径以 schema 文件所在目录为基准**，所以是 `../dev.db` 而不是 `./dev.db`（见第 9 节第 3 条） |
| `DB_PROVIDER` | `sqlite` / `mysql` | 决定 `PrismaService.lockVenueRow()` 走 `FOR UPDATE` 还是普通查询 |
| `PORT` | `3000` | API 端口，全局前缀 `/api` |
| `JWT_SECRET` | `__CHANGE_ME__` | 签发令牌密钥，≥32 位随机串 |
| `JWT_EXPIRES_IN` | `2h` | 令牌有效期 |
| `TZ` | `Asia/Shanghai` | 进程时区，必须显式设置 |
| `SLOT_MINUTES` | `30` | 规则卡第 1 项：最小预约粒度 |
| `MAX_DURATION_MINUTES` | `120` | 规则卡第 2 项：单次最长时长 |
| `ADJACENT_GAP_MINUTES` | `30` | 规则卡第 3 项：相邻时段需间隔 |
| `BOOKING_WINDOW_DAYS` | `7` | 规则卡第 4 项：提前预约窗口（含当日） |
| `CHECKIN_GRACE_MINUTES` | `20` | 规则卡第 5 项：未签到自动释放 |
| `CHECKIN_EARLY_MINUTES` | `15` | 可提前多久签到（签到窗口下界） |
| `NOSHOW_THRESHOLD` | `3` | 规则卡第 6 项：爽约次数阈值 |
| `SUSPEND_DAYS` | `14` | 停权天数 |
| `SUSPEND_WINDOW_DAYS` | `30` | 爽约计数的滚动窗口 |
| `OPEN_START_MIN` / `OPEN_END_MIN` | `480` / `1320` | 默认开放时间 08:00—22:00（距 00:00 的分钟数） |
| `AI_PROVIDER` | `rule` / `openai` | `rule` 为本地规则解析，不依赖外部服务 |
| `AI_BASE_URL` / `AI_API_KEY` / `AI_MODEL` | `__PLACEHOLDER__` | 仅 `AI_PROVIDER=openai` 时使用 |
| `STORAGE_DRIVER` | `local` / `oss` | 图片存储驱动：本地磁盘或阿里云 OSS（作业三） |
| `STORAGE_LOCAL_DIR` | `./uploads` | 仅 `local` 时用，相对 `backend/` |
| `OSS_REGION` / `OSS_BUCKET` / `OSS_ACCESS_KEY_ID` / `OSS_ACCESS_KEY_SECRET` | `__PLACEHOLDER__` | 仅 `oss` 时用；密钥只放服务器 `.env` |
| `PUBLIC_BASE_URL` | `https://<已备案域名>` | 拼对象 URL 用；本地留空则用请求 Host |
| `DISABLE_CRON` | `1` | 测试用：关掉定时扫描，避免干扰造数 |

前端 `frontend/admin`：

| 变量 | 示例值 | 说明 |
| --- | --- | --- |
| `VITE_API_BASE` | `/api` | 与页面同域，避免跨域；独立预览 dist 时可临时改成绝对地址 |
| `VITE_PROXY_TARGET` | `http://127.0.0.1:3000` | 仅 dev 时 vite 代理用 |

小程序 `frontend/miniprogram/app.js`：

| 常量 | 示例值 | 说明 |
| --- | --- | --- |
| `globalData.baseUrl` | `http://127.0.0.1:3000/api`（开发）/ `https://<已备案域名>/api`（上线） | 上线必须 HTTPS 且在小程序后台配置合法域名 |

---

## 9. 常见错误排查

| 现象 | 可能原因 | 处理 |
| --- | --- | --- |
| `pnpm install` 报 `ERR_PNPM_IGNORED_BUILDS: Ignored build scripts: prisma, @prisma/engines, @nestjs/core, esbuild` | pnpm 11 不再读 `package.json` 的 `pnpm.onlyBuiltDependencies` | 写进 `pnpm-workspace.yaml` 的 `allowBuilds:`（`pnpm approve-builds` 会自动改写），然后重装。装完 `prisma --version` 应能看到 query engine 路径 |
| 启动即崩，日志 `P1012 Environment variable not found: DATABASE_URL` | `.env` 在 `AppModule` 之后才加载，`PrismaService` 初始化时还读不到 | `main.ts` 第一行必须 `import 'dotenv/config';`（要在 import AppModule 之前）；`dotenv` 需显式加入依赖 |
| 登录报 500：`The table 'main.users' does not exist` | SQLite 相对路径按 **schema 目录**（`backend/prisma/`）解析，连到了空的 `prisma/dev.db` | `.env` 用 `file:../dev.db`；删掉误建的 `backend/prisma/dev.db` 后重跑 `pnpm db:seed` |
| `pnpm run build` 报 `'node' is not recognized` | node 不在 PATH（本机 node 装在运行时目录里） | 先把 node 所在目录加进 `$env:PATH` 再执行 |
| `pnpm run build --reporter=...` 报 `CACError: Unknown option '--reporter'` | 该参数会被透传给 vite | `run` 后面只写脚本名，参数留给 `add/install` |
| 改了代码但接口仍 404 | 3000 端口上跑的是旧进程 | `Get-NetTCPConnection -LocalPort 3000 -State Listen` 查 PID → `Stop-Process` → 重启 |
| `git clone` 后目录是空的 | 只推了空仓库，未推提交 | 在源仓库 `git push -u origin main`，确认远端有 `main` |
| 小程序请求报 `url not in domain list` | 未配置合法域名，或用了 http / IP | 开发阶段勾选「不校验合法域名」；上线前配置 HTTPS 域名 |
| 后台刷新子路由 404 | Nginx 未配置 `try_files $uri $uri/ /index.html` | 见 `deploy/nginx/site.conf`；后台本身用的是 hash 路由，天然规避 |
| 接口 404 但后端在跑 | `/api` 反代漏了路径前缀 | Nginx `proxy_pass http://127.0.0.1:3000;` 不要吃掉 `/api` |
| 预约时间整体偏 8 小时 | 时区未设 `Asia/Shanghai` | 数据库与 Node 同时设置 `TZ` |
| 明明没人约却提示冲突 | 未排除 `CANCELLED` / `NO_SHOW` 记录 | 冲突查询只统计 `PENDING`、`CHECKED_IN` |
| 定时任务不释放 | 扫描周期大于释放阈值，或进程未常驻 | 扫描周期（5 分钟）< 20 分钟；PM2 `--instances 1` 防止多实例重复执行 |
| 用 `Invoke-RestMethod` 测中文参数接口，后端收到的关键字是乱码 | PowerShell 默认用 ANSI 编码发送 body | `[System.Text.Encoding]::UTF8.GetBytes($json)` + `ContentType 'application/json; charset=utf-8'` |

---

## 10. 文档索引

| 交付物 | 位置 | 说明 |
| --- | --- | --- |
| 业务规则卡确认单 | `docs/作业一-业务规则卡确认单.docx` / `.pdf` | 六项参数 + 签字确认，学期内不得更换 |
| 需求说明书 | `docs/作业一-需求说明书.docx` / `.pdf` | 25 页，正文约 6900 字（不含表格）：项目概述、角色权限、13 条约束、28 条验收用例（作业二自动化扩到 33 条）、非功能需求、原型说明、**附录 B 规则口径冻结表（F-01～F-19）** |
| 小组分工与贡献表 | `docs/作业一-小组分工与贡献表.docx` / `.pdf` | 首次提交填写分工；作业四补 Git 统计与互评 |
| 低保真原型 | `docs/作业一-低保真原型.pdf`（9 页） | 小程序 6 页 + 后台 6 模块；DOCX 版同目录 |
| 接口文档 | `docs/api.md` | 38 个路由、五组接口（预约 / 查询 / 签到 / 取消 / 统计）+ 文件存储组、请求与响应示例、错误码表 |
| 数据库设计说明 | `docs/database.md` | 14 张表（13 张业务表 + `rule_card` 规则参数镜像）、索引、关键字段取值、`booking_slots` 与 `occupancy_records` 的分工 |
| AI 使用日志 | `docs/ai-log.md` | 20 条，含任务 / 提示词要点 / 采纳或驳回 / 发现的问题 |
| 部署文档（作业三） | `docs/deploy.md` | 从空服务器到可访问的 13 节，含 Nginx / HTTPS / 云 MySQL / OSS / 体验版 / 排障 10 条 |
| 上线记录单（作业三） | `docs/作业三-上线记录单.docx` / `.pdf` | 六段 13 项检查 + 演示账号 + 初始化数据 + 自检六问，4 页 |
| 上云采购清单 | `docs/cloud-checklist.md` | 服务器/备案/云 MySQL/OSS/正式 AppID 五件事的逐项操作与 8 条卡点 |
| 上云逐步操作单 | `docs/cloud-setup-guide.md` | 菜单级的「第一步点哪里」：买服务器/域名、**ICP 备案材料与时限**、DNS、HTTPS、云 MySQL、COS、正式 AppID、体验版，附时间成本表与 6 个坑 |
| OSS 连通性验证 | `deploy/scripts/verify-oss.js` | `put` → 匿名 GET → `delete` 三步，专治「桶私有读导致图片全 403」 |
| 上线自检脚本 | `deploy/scripts/verify-online.js` | 发真实 HTTP 逐项验 16 条上线检查，`--json` 出证据文件 |
| 自检证据 | `docs/evidence/verify-online-local.json` | 本地演练 16/16 的原始输出 |
| 部署演练截图 | `docs/images/online/` | 生产构建经同域反代后的 6 个后台页面（本地演练证据） |
| 课程原始材料 | `docs/materials/` | 课件、四次作业要求、五个模板（只读留档） |

---

## 11. 部署上线（作业三）

**已上线（2026-12-06）**：腾讯云轻量应用服务器 2C2G / Ubuntu 22.04 / Nginx 1.18 / Node 22 / MySQL 8.0.46 / pm2 7，形态是「公网 IP + HTTP」——域名与 ICP 备案还在流程中，所以暂不启用 HTTPS。

| 项 | 值 |
| --- | --- |
| 管理后台 | <http://123.207.248.8/> |
| 后端 API | 同域 `/api`（`http://123.207.248.8/api/health` 可直接看健康状态） |
| 云数据库 | 同机 MySQL 8.0.46，只监听 `127.0.0.1:3306`，未对外开端口 |
| 对象存储 | `STORAGE_DRIVER=local`，落 `/srv/zhijue/backend/var/uploads`，经 `/api/files/**` 直出；接口与 OSS 驱动一致，切 OSS 只改 `.env` 四项 |
| 进程守护 | pm2 fork 单实例 + `max_memory_restart 512M` + 开机自启（systemd unit `pm2-ubuntu`） |
| 每日备份 | `/etc/cron.d/zhijue-backup` 每天 02:00 执行 `zhijue-backup.sh`，保留 7 天，`gzip -t` + 建表语句校验 |
| 线上自检 | `docs/evidence/verify-online-remote.json`（**16/16 通过**） |
| 小程序体验版 | 暂缺：当前是「测试号 AppID」，无成员管理、不能提交审核（见 `docs/cloud-checklist.md` 第 5 节） |
| 仓库发布标签 | `a3-online` |

> 没有做 HTTPS 的后果要说清楚：管理后台用浏览器直接打开完全正常；但小程序的**真机/体验版**要求「https + 已备案的 request 合法域名」，所以现在只能走「开发者工具 + 不校验域名」或手机同 WiFi 直连。备案下来后：DNS 解析 → `certbot` 签证书 → 软链换成 `deploy/nginx/zhijue.conf` → 去掉 `--allow-http` 重跑自检。

### 11.0 复现这次部署

```bash
# 在空服务器上（Ubuntu 22.04，root 或 sudo）
bash deploy/scripts/install-server.sh          # Node 22 + pnpm + pm2 + nginx + certbot + swap
# 上传代码后
bash deploy/scripts/deploy-backend.sh          # 装依赖 → prisma generate → migrate deploy → tsc → pm2 reload
bash deploy/scripts/deploy-frontend.sh        # 本机构建 + rsync 到 /var/www/zhijue/admin
sudo cp deploy/nginx/zhijue-http-only.conf /etc/nginx/sites-available/zhijue && sudo nginx -t && sudo systemctl reload nginx
node deploy/scripts/verify-online.js http://<IP> --allow-http --json docs/evidence/verify-online-remote.json
```

逐条命令、期望输出与 10 条排障见 `docs/deploy.md`；采购与备案待办见 `docs/cloud-checklist.md`。

### 11.1 一条命令本地演练线上形态

真 Nginx 之前先在本机把「静态托管 + SPA 回退 + 同域反代」跑一遍，验证的不是配置文本而是行为：

```powershell
$env:PATH = 'C:\Users\disguiser\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin;' + $env:PATH
node deploy/scripts/local-rehearsal.js        # 监听 8080
```

| 请求 | 期望 |
| --- | --- |
| `http://127.0.0.1:8080/` | 200，返回后台首页 |
| `http://127.0.0.1:8080/utilization` | 200（**不是 404**，SPA 回退生效） |
| `http://127.0.0.1:8080/api/health` | 200 JSON（同域反代生效，前端不需要 CORS） |

> 这个脚本只复刻两条最关键的行为（`try_files` 回退、`/api` 反代）。HTTPS、gzip、限流、证书续期仍需真 Nginx，见 `docs/deploy.md` 第 7 节。

### 11.2 部署物料清单

| 文件 | 作用 |
| --- | --- |
| `deploy/nginx/zhijue.conf` | 443 站点：`try_files … /index.html`、`/api` 反代、`/assets` 长缓存、`client_max_body_size 8m` |
| `deploy/pm2/ecosystem.config.js` | fork 单实例（2C2G 上 cluster 只会让内存翻倍）、`max_memory_restart 512M`、日志按日期 |
| `deploy/scripts/install-server.sh` | Node 20 + pnpm + pm2 + nginx + certbot、建目录、logrotate、ufw 只开 22/80/443 |
| `deploy/scripts/deploy-backend.sh` | 拉代码 → install → generate → migrate → build → `pm2 startOrReload` → `curl /api/health` 自检 |
| `deploy/scripts/backup-db.sh` | `mysqldump --single-transaction` + gzip + 保留 7 天 + `gzip -t` 校验可恢复 |
| `deploy/scripts/local-rehearsal.js` | 本地演练「静态托管 + SPA 回退 + 同域反代」，零依赖 |

### 11.3 对象存储（任务 6）

图片不进数据库，只存 URL。两个字段：`venues.photo_url`、`appeals.evidence`。

```bash
# 1) 传图拿 URL（三种角色都可以）
curl -X POST https://<域名>/api/uploads -H "Authorization: Bearer $TOKEN" \
     -F "file=@a301.png" -F "scene=venues"
# 2) 写回场地
curl -X PATCH https://<域名>/api/venues/1/photo -H "Authorization: Bearer $TOKEN" \
     -H "Content-Type: application/json" \
     -d '{"photoUrl":"https://<bucket>.<region>.aliyuncs.com/venues/2026/12/xxx.png"}'
```

`STORAGE_DRIVER=local` 时 URL 形如 `/api/files/venues/2026/12/<时间戳>-<随机>.png`，读接口是公开的（`<image src>` 带不上请求头）；切到 `oss` 后 URL 直接指向 OSS，同一套接口不变。详见 `docs/api.md` 第 8A 节。

### 11.4 上线当天：一条命令自检

《上线记录单》里 13 项检查不用手点，直接跑（当前线上是「IP + HTTP」形态，所以要带 `--allow-http`）：

```bash
node deploy/scripts/verify-online.js http://123.207.248.8 --allow-http --json docs/evidence/verify-online-remote.json
```

它发真实 HTTP，逐项检查 16 条：首页可访问、**刷新 `/utilization` 返回 200 而不是 404**、`/api/health` 同域反代、规则卡参数来自接口（不是前端写死）、管理员/学生登录、场地≥3、开放时段齐全、统计接口、图片上传并回读、无多余 CORS 头、HTTPS。全绿退出码 0，失败会打印期望与实际。线上实测 **16/16**，证据在 `docs/evidence/verify-online-remote.json`。

### 11.4.1 本组没做域名与备案：边界写在这里

| 受影响 | 不受影响 |
| --- | --- |
| 小程序**体验版**（测试号无提审资格 + 体验版需 https 合法域名） | 管理后台（浏览器直接开公网 IP） |
| 小程序**真机/体验版**发请求（需 https 合法域名，演示时关闭域名校验） | 全部 API、MySQL、Nginx 托管与反代、对象存储 |
| 证书、备案号 | 「公有云地址可打开」「陌生手机能进」（用手机 4G 打开后台即可证明） |

替换证据与答辩口径写在 `docs/作业三-上线记录单.pdf` 第 3.1 节；现场怎么演、被问到怎么答，见 **`docs/demo-script.md`**（9 分钟时间轴 + 三种演示路径 + 4 条兜底）。

> 一句话：这套形态**放弃的是「小程序体验版」这一条**，不是「上线」。判据原话是「公有云地址现场打开就能用、换一台陌生手机也能进」——公网 IP 满足这两点，而体验版反而要求先把微信号加成体验成员。

### 11.5 对象存储先验证，再部署

`STORAGE_DRIVER=oss` 这条路径在本机跑不到（没有 AK），最容易在上线当天翻车：桶是私有读、AK 没授 `PutObject`、`OSS_PUBLIC_BASE` 写错，症状都是「图片全 403/500」。拿到 AK 后先跑一次：

```bash
OSS_REGION=oss-cn-shenzhen OSS_BUCKET=zhijue-1250000000 \
OSS_ACCESS_KEY_ID=xxx OSS_ACCESS_KEY_SECRET=yyy \
OSS_PUBLIC_BASE=https://zhijue-1250000000.cos.ap-shenzhen.myqcloud.com \
node deploy/scripts/verify-oss.js
```

三个动作：`put`（能不能写）、**匿名 GET**（桶必须「公有读私有写」，否则小程序 `<image src>` 全部 403）、`delete`（清理测试图）。变量名与 `backend/.env` 的 `OSS_*` 完全一致，验证通过就直接抄过去，把 `STORAGE_DRIVER` 改成 `oss`。


---

## 12. 答辩与归档（作业四）

| 交付物 | 位置 | 说明 |
| --- | --- | --- |
| 实践报告 | `docs/作业四-实践报告.docx` / `.pdf` | 20 页，正文约 6900 字（不含表格）：概述 / 需求与约束 / 架构与选型 / 关键实现 / 测试与上线 / **AI 帮倒忙** / 复盘 / 附录 A 证据命令 |
| 答辩 PPT | `docs/slides/作业四-答辩PPT.pptx`（14 页） | 同目录还有 `.html`（双击放映，`P` 提词台、`R` 批注、`Ctrl+K` 速搜）与 `.json`（工程源，可用 `ppt_edit` 继续改） |
| 演示脚本 | `docs/demo-script.md` | 9 分钟时间轴、答辩前 30 分钟预检、三种演示路径、4 条常见提问、失败兜底表、并发演示附录 |
| 源码归档包 | `dist/zhijue-a5-archive.zip` | `git archive` 生成，含 `docs/archive/zhijue-20261207.sql.gz`（线上库导出，14 表 13 组 INSERT） |
| 数据库导出 | `docs/archive/zhijue-20261207.sql.gz` | 从线上 MySQL 用 `mysqldump --single-transaction` 导出并 `gzip -9`，21 KB |
| 发布标签 | `a3-online`（作业三）/ `a5-archive`（作业四） | 两个标签都对应一次可复现的提交 |

**9 分钟怎么分**：开场 1′（一句话 + 规则卡六项）→ 技术难点 3′（并发双防线 + 线上真并发表）→ AI 帮倒忙 1′（`BETWEEN` 闭区间案例 + diff）→ 数据 1′（33 条用例 / 16 项自检）→ 代码解释 2′（换规则卡改哪几个常数）→ 总结 1′（重做改哪三件事）。

**现场入口**：管理后台 <http://123.207.248.8/>，学生 `202425001431` / 学院 `2024000001` / 场地 `2024000002`，密码统一 `zhijue@123`；手机浏览器直接打开即可，不需要安装、不需要加成员。

---

## 13. 小组成员

| 姓名 | 学号 | 角色 | 负责模块 |
| --- | --- | --- | --- |
| 潘炜俊 | 2024030202103 | 组长 / 后端 | 项目统筹、Git 主干与发布、预约与冲突判定（时隙模型/资源行锁/唯一索引）、接口文档、答辩主讲 |
| 孙树锋 | 2024030202110 | 小程序前端 | P1 空档查询、P2 预约下单、P3 扫码签到、P4 我的预约、P5 取消与申诉、P6 信用分、12 页原型与截图 |
| 吴亮年 | 2024030202121 | 后台前端 | 管理后台 B1—B6 六个模块、统计口径与图表、管理端交互自测 |
| 陈玉和 | 2024030202011 | 测试与部署 | 28 条用例脚本化与回归、10 并发与幂等压测、Nginx / 云数据库 / 备份、文档校对与提交检查 |

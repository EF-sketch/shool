# 「智约」数据库设计说明

> 对应作业：作业二 · 项目编码　｜　版本 v1.0（2026-11-22）
>
> DBMS：本地 **SQLite**（零安装、随仓库跑）/ 线上 **MySQL 8.0 InnoDB**，字符集 `utf8mb4`，时区 `Asia/Shanghai`
> ORM：Prisma 5.22　｜　schema 文件：`backend/prisma/schema.prisma`（MySQL）、`backend/prisma/schema.sqlite.prisma`（SQLite）

---

## 1. 设计原则（先说服自己，再说服评审）

| 原则 | 具体做法 | 为什么这么做 |
| --- | --- | --- |
| **时间是「自然日 + 分钟数」，不是时间戳** | `date CHAR(10)` 存 `YYYY-MM-DD`，`startMin/endMin INT` 存距 00:00 的分钟数 | 规则卡的口径是「东八区的今天、30 分钟一格」。存绝对时间戳会让「今天」在换时区/夏令时后偏移一天，还会让「是否落在 30 分钟网格上」变成比较时间戳的余数，容易算错 |
| **不用 enum、不用 Decimal、不用 Json** | 状态一律 `VARCHAR` + 代码里的常量（`src/config/rulecard.ts`） | 两份 schema（MySQL / SQLite）必须只差 `provider` 一行，否则换库要改代码。SQLite 没有原生 enum |
| **同一份事实只写一次** | 占用历史进 `occupancy_records`，当下占用锁进 `booking_slots` | 两者生命周期不同：取消要立刻释放锁，但统计不能因为「取消」而抹掉历史（详见 2.5） |
| **能用唯一索引解决的，不靠程序判断** | `uk_booking_slot(venueId, date, startMin)` | 并发下「先查后写」必然有窗口期。唯一索引是数据库给的原子保证 |
| **惩罚可追溯，事实不可改** | `credit_logs` 记每一笔增减与余额；`noshow_records` 只标 `consumed` 不删除；`audit_logs` 无删除入口 | 用户申诉时要能看到依据；「删了记录」比「记错了」更难解释 |
| **外键用整数、业务用编码** | 关联用 `id`，但对外（小程序、后台、日志）用 `code`（`ZY20261122000001`、`A301`） | 自增 id 不该出现在用户面前，业务码可读、可人工核对 |

---

## 2. 实体关系

```mermaid
erDiagram
    users ||--o{ venue_admins : "绑定"
    venues ||--o{ venue_admins : "被绑定"
    venues ||--o{ slots : "开放/关闭/维护"
    venues ||--o{ maintenance_windows : "维护窗口"
    users ||--o{ bookings : "下单"
    venues ||--o{ bookings : "被预约"
    bookings ||--o{ booking_slots : "占用锁(取消即删)"
    slots ||--o{ booking_slots : "被占用"
    bookings ||--o{ occupancy_records : "占用事实(永不删)"
    bookings ||--o| noshow_records : "爽约流水"
    users ||--o{ noshow_records : "谁的爽约"
    users ||--o{ suspensions : "停权期"
    users ||--o{ credit_logs : "信用流水"
    bookings ||--o{ appeals : "申诉"
    users ||--o{ appeals : "提出"
    users ||--o{ audit_logs : "操作人"
```

14 张表分四层（13 张业务表 + 1 张规则卡只读镜像表）：

| 层 | 表 | 说明 |
| --- | --- | --- |
| 主体 | `users`、`venues`、`venue_admins` | 谁、在哪个场地、能管什么 |
| 资源 | `slots`、`maintenance_windows` | 可开放的格子、不可开放的窗口 |
| 业务 | `bookings`、`booking_slots`、`occupancy_records`、`noshow_records`、`suspensions`、`credit_logs`、`appeals` | 预约生命周期与后果 |
| 审计 | `audit_logs` | 只增不改不删 |
| 规则镜像 | `rule_card` | 6 行规则卡参数只读镜像，后端启动时按 `.env → RULE` 同步，供答辩直接查看 |

---

## 3. 表结构

### 3.1 `users` — 用户与角色

| 字段 | 类型 | 约束 | 说明 |
| --- | --- | --- | --- |
| `id` | INT | PK, auto | — |
| `student_no` | VARCHAR(64) | **UNIQUE**, NOT NULL | 学号也作登录名；教师账号用 `2024000001` 这种编号 |
| `name` | VARCHAR(64) | NOT NULL | — |
| `phone` | VARCHAR(32) | NOT NULL | **明文存储，接口一律脱敏输出**（`138****6612`） |
| `password_hash` | VARCHAR(255) | NOT NULL | bcrypt，cost ≥ 10；不存明文、不存可逆加密 |
| `role` | VARCHAR(20) | NOT NULL, default `STUDENT` | `STUDENT` / `VENUE_ADMIN` / `COLLEGE_ADMIN` |
| `credit_score` | INT | default 100 | 取值 `[0, 100]`，初始 100 |
| `suspended_end` | DATETIME(3) NULL | — | 停权截止时刻；`NULL` 表示未停权。**这是「是否停权」的唯一判据**，`suspensions` 表只是历史 |
| `created_at` | DATETIME(3) | default now | — |

索引：`uk_users_student_no(student_no)`。

> 为什么不用「role 关联角色表」：本项目角色固定三个、权限写死在代码里（`roles.guard.ts`），做成表只会多一次 join 和一份可能不一致的数据。真需要自定义角色时再迁移。

### 3.2 `venues` — 场地

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | INT PK | — |
| `code` | VARCHAR | UNIQUE，`A301` 这种短码，用于二维码与日志 |
| `name` | VARCHAR | 展示名 |
| `type` | VARCHAR | `研讨室` / `自习位` / `球场` / `琴房` |
| `campus` / `building` / `floor` | VARCHAR | 位置三级 |
| `capacity` | INT | 容量，`people` 不得超过它 |
| `equipment` | VARCHAR | 设备描述，纯展示 |
| `open_start` / `open_end` | INT | 开放区间（分钟数），默认 `480` / `1320`（08:00—22:00） |
| `status` | VARCHAR | `ACTIVE` / `CLOSED` |
| `created_at` | DATETIME(3) | — |

> `open_start/open_end` 每个场地可以不同（A302 是 07:00—23:00、G3 是 06:00—22:00），时隙生成按场地的开放区间切，而不是全局常量。

### 3.3 `venue_admins` — 管理员与场地的多对多

| 字段 | 说明 |
| --- | --- |
| `user_id` | 场地管理员 |
| `venue_id` | 场地 |

约束：`@@unique(user_id, venue_id)`。这张表是 C-02「数据范围」的物理依据——场地管理员的每个查询都要先 `findMany({ where: { userId } })` 拿到场地集合再过滤。

### 3.4 `slots` — 时隙（可开放的最小单位）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `venue_id` | INT | 场地 |
| `date` | VARCHAR(10) | `YYYY-MM-DD` |
| `start_min` / `end_min` | INT | 如 600 / 630 = 10:00—10:30 |
| `status` | VARCHAR | `OPEN`（可约）/ `CLOSED`（手动关）/ `MAINTENANCE`（维护窗口） |

索引：

- `uk_slot(venue_id, date, start_min)` — 同一场地同一天同一开始时间只能有一行；
- `idx_slot_date_venue(date, venue_id)` — availability 查询按「日期 + 场地」走。

> 时隙是**懒生成**的：查某天的 availability 时，若该场地该日还没有时隙行，`ensureSlots()` 按 `open_start/open_end` 与 30 分钟粒度补齐。这样不必为一年后的日期预生成几十万行，也不必承担「跨月批量生成」的定时任务。

### 3.5 `maintenance_windows` — 维护窗口

| 字段 | 说明 |
| --- | --- |
| `venue_id` / `date` / `start_min` / `end_min` | 窗口范围 |
| `reason` | 如「日常消杀」「投影设备检修」 |
| `status` | `EFFECTIVE` / `CANCELLED`（撤销窗口不删除记录） |
| `created_by` | 操作人 |

索引：`idx_mw_venue_date(venue_id, date)`。

新增窗口时**同一事务**把覆盖到的 `slots` 由 `OPEN` 置 `MAINTENANCE`；若有冲突预约，返回受影响单号，由管理员决定是否强制取消。

### 3.6 `bookings` — 预约单

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | INT PK | — |
| `code` | VARCHAR | **UNIQUE**，`ZY + yyyyMMdd + 6 位序号`，如 `ZY20261122000001`；签到码取后 6 位 |
| `user_id` / `venue_id` | INT | 谁、哪个场地 |
| `date` | VARCHAR(10) | 自然日 |
| `start_min` / `end_min` | INT | 时段 |
| `people` | INT | 使用人数，default 1 |
| `purpose` | VARCHAR NULL | 用途，审批时看 |
| `status` | VARCHAR | `PENDING` → `CHECKED_IN` → `COMPLETED`；`CANCELLED` / `NO_SHOW` 为终态 |
| `checkin_at` | DATETIME NULL | 签到时刻 |
| `checkin_photo_url` | VARCHAR(255) NULL | 签到照片地址（可选）。**只存 URL**，图片在对象存储 —— 作业三任务 6 的「二进制不进库」 |
| `completed_at` | DATETIME NULL | 结束时刻 |
| `cancel_reason` / `cancelled_by` | — | 取消原因与操作人（学生自己取消或被管理员驳回） |
| `credit_delta` | INT | 本单造成的信用分变化，冗余一列便于列表展示 |
| `created_at` | DATETIME(3) | — |

索引：

- `idx_booking_user_status(user_id, status)` — 「我的预约」按状态筛；
- `idx_booking_venue_date(venue_id, date)` — 冲突判定按场地+日期扫；
- `idx_booking_status_date(status, date)` — 定时任务扫 `PENDING`、统计按日聚合。

状态机（`ALLOWED_TRANSITIONS`）：

```
PENDING ──签到──▶ CHECKED_IN ──到点──▶ COMPLETED
   │                   │
   ├──取消──▶ CANCELLED │
   └──超 20 分钟未签到──▶ NO_SHOW ──申诉成立──▶ CANCELLED
```

> **没有 `APPROVED` 状态**。审批只在「事由、特殊用途、跨场地」这类机器判不了的事情上做人工判断，不改状态机；冲突、超时长、超窗口在提交时就被拒绝，进不了审批队列。这是 C-06 与 C-09 的分工，也是被 AI 建议「加一个 APPROVED」时驳回的那一条（见 `docs/ai-log.md` A-08）。

### 3.7 `booking_slots` — 占用锁（并发第一道防线）

| 字段 | 说明 |
| --- | --- |
| `booking_id` | 哪张单占的 |
| `venue_id` / `date` / `start_min` | 占的是哪一格 |
| `slot_id` | 指向 `slots` |

索引：**`uk_booking_slot(venue_id, date, start_min)`**、`idx_booking_slot_booking(booking_id)`。

一个 90 分钟的预约会写 3 行（3 个 30 分钟格）。取消时**删除这些行**，格子立刻回到可约状态。

### 3.8 `occupancy_records` — 占用事实（统计口径）

| 字段 | 说明 |
| --- | --- |
| `booking_id` / `venue_id` / `date` / `start_min` | 哪张单、哪一格 |
| `created_at` | 写入时刻 |

索引：`uk_occupancy(booking_id, start_min)`、`idx_occ_venue_date(venue_id, date)`。

写入时机：**签到成功 / 定时任务置 `COMPLETED` / 置 `NO_SHOW`**（三种都表示「这一格真的被占用了」）。永不删除。

### 3.9 `noshow_records` — 爽约流水（含「计数消费」）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `user_id` / `booking_id` | INT | `booking_id` 建 **UNIQUE**，一张单最多一条爽约记录（幂等） |
| `occurred_at` | DATETIME(3) | 爽约发生时刻，滚动窗口按它算 |
| `consumed` | BOOLEAN | **default false**；`true` = 这 1 次已被某次停权「消费」 |
| `consumed_at` | DATETIME NULL | 被消费的时刻 |
| `suspended_for` | INT NULL | 因它触发了几天的停权（14） |

索引：`idx_noshow_user(user_id, consumed, occurred_at)` — 判停权就查「该用户 `consumed=false` 且 `occurred_at >= now-30d` 的条数」。

### 3.10 `suspensions` — 停权历史

| 字段 | 说明 |
| --- | --- |
| `user_id` / `start_at` / `end_at` / `reason` | 停权区间与原因（如「30 天内爽约 3 次」） |

索引：`idx_susp_user_end(user_id, end_at)`。

> `users.suspended_end` 是「当前是否停权」的快照，`suspensions` 是「历次停权」的流水。两者由同一个事务写入；定时任务解停权时清快照、不删历史。

### 3.11 `credit_logs` — 信用流水

| 字段 | 说明 |
| --- | --- |
| `user_id` / `delta` / `balance` | 谁、变化量、变化后余额（**存余额是为了对账**，只存 delta 就要累加全表） |
| `reason` | `NO_SHOW` / `LATE_CANCEL` / `COMPLETE` / `APPEAL_ROLLBACK` / `ADMIN_ADJUST` |
| `ref_type` / `ref_id` | 关联对象，如 `booking` / 36 |

索引：`idx_credit_user(user_id, created_at)`。

信用分规则（都写在 `rulecard.ts`，可被环境变量覆盖）：初始 100、上限 100、下限 0；爽约 −10、临期取消（距开始 <2 小时）−2、正常完成 +1、申诉成立 +10。

> **信用分不负责触发停权**。停权只看「30 天内未消费爽约次数 ≥ 3」。否则两套阈值会给出互相矛盾的结论（分数到 60 停权 vs 爽约 3 次停权，谁先到算谁的？）——这是 F-12 冻结的口径。

### 3.12 `appeals` — 申诉

| 字段 | 说明 |
| --- | --- |
| `booking_id` / `user_id` | 对哪张单、谁提的 |
| `type` | `CHECKIN_ABNORMAL` / `DEVICE_FAULT` / `OTHER` |
| `description` | ≥10 字 |
| `evidence` | 凭证 URL，逗号分隔（作业三接对象存储后启用） |
| `status` | `PENDING` / `APPROVED` / `REJECTED` |
| `handled_by` / `handled_at` / `handle_note` | 处理人与结论 |

索引：`idx_appeal_status(status, created_at)`。

`APPROVED` 的连锁动作（同一事务）：预约 `NO_SHOW → CANCELLED`、删 `noshow_records`、`credit_logs(+10)`、未消费次数低于阈值时清 `suspended_end`、写 `audit_logs`。

### 3.13 `audit_logs` — 操作日志（只增不改不删）

| 字段 | 说明 |
| --- | --- |
| `actor_id` / `actor_role` | 操作人；系统任务 `actor_id` 为 NULL、`actor_role` 为 `SYSTEM` |
| `action` | 动作名：`登录`、`提交预约`、`审批通过`、`驳回预约`、`取消预约`、`越权访问`、`导出报表`、`调整角色`… |
| `target_type` / `target_id` | 对象类型与 id |
| `summary` | 人可读的一句话，含「变更前 → 变更后」 |
| `result_code` | 200 / 401 / 403 / 409，失败也要记 |
| `ip` | 来源 IP（内网测试环境可能为 NULL） |

索引：`idx_audit_created(created_at)`、`idx_audit_actor(actor_id, created_at)`。

**不可删的两道保证**：① 应用层没有 `DELETE /api/audit-logs/:id` 路由（调用返回 404，TC-23 验证）；② 上云时应用使用的 MySQL 账号只授 `SELECT/INSERT/UPDATE`，**不授 `DELETE`**——即使有人写出删除代码，数据库也会拒绝。

---

## 4. 关键设计说明

### 4.1 为什么一个预约要写两张表

| | `booking_slots` | `occupancy_records` |
| --- | --- | --- |
| 语义 | 当下的占用锁 | 历史占用事实 |
| 生命周期 | 预约有效期间存在，取消即删 | 写入后永不删除 |
| 谁写 | 下单时写、取消时删 | 签到 / 完成 / 爽约时写 |
| 谁读 | availability 判空、冲突判定 | 利用率统计（分子） |
| 索引 | `uk_booking_slot` 防并发重复占格 | `uk_occupancy` 防同一单重复计数 |

只留一张表会怎样：

- 只留 `booking_slots`：取消一多，分子就被删掉，同一份报表不同时间跑出不同数字（AI 一开始就是这么建议的，见 A-09）；
- 只留 `occupancy_records`：并发时没有唯一约束挡住「两个人同时占同一格」。

### 4.2 并发下单的两道防线

```
事务开始
  ├─ SELECT id FROM venues WHERE id=? FOR UPDATE     ← 第一道：串行化同一场地的判定
  ├─ 查该场地该日已被占用的格子（含 30 分钟间隔的等价扩张）
  ├─ 判定：冲突 / 维护 / 关闭 → 抛 409
  ├─ INSERT bookings
  └─ INSERT booking_slots ...                          ← 第二道：uk_booking_slot 唯一索引
事务提交（命中 P2002 → 翻译成 409 SLOT_CONFLICT）
```

**为什么需要两道**：唯一索引只能保证「同一格不被重复插入」，挡不住「不共享时隙却违反间隔」的情况——已有 10:00—11:00 时，两个事务分别插 11:00 与 10:00，两行都不与任何已有行冲突，但都违反了 30 分钟间隔。行锁把「查—判—写」串行化，唯一索引作为兜底（行锁写错、或将来有人绕过 Service 直接写库时还有一层）。

TC-18 用 10 个不同学生并发抢同一格，实测 1 成功 9 冲突。

### 4.3 停权与「计数消费」

```
爽约发生 → noshow_records(consumed=false)
                │
      30 天内未消费次数 ≥ 3 ?
                │ 是
        suspensions 新增一条 14 天
        users.suspended_end = now + 14d
        触发本次停权的 3 条 → consumed=true, consumed_at=now, suspended_for=14
                │
        停权到期 → 定时任务清 suspended_end（不删 noshow_records）
```

如果不做「消费」标记，停权到期那一刻，同一批 3 条记录仍然满足「30 天内 ≥3 次」，用户会被**立刻再停一次**，形成死循环。王芳的种子数据就是这个状态：`noshowCount=0`、`consumedCount=3`、`suspendedUntil=2026-12-06`（见 `GET /api/stats/noshow`）。

### 4.4 两份 schema 如何保持同步

```bash
# 只改 schema.prisma（MySQL 那份），然后派生 SQLite 版
node .build/derive-sqlite-schema.js   # 或按 README 的正则替换步骤手写
```

派生规则：`provider = "mysql"` → `"sqlite"`，并删除 `@db.DateTime(3)`、`@db.VarChar(10)` 这类 Prisma 的原生类型注解。因为模型里**没有 enum / Decimal / Json**，派生后除了 provider 一行完全一致——代码里没有任何 `if (provider === 'mysql')` 的分叉，只有 `PrismaService.lockVenueRow()` 一处（MySQL 走 `SELECT ... FOR UPDATE`，SQLite 没有行锁，退回普通查询 + 唯一索引）。

### 4.5 时间字段一览

| 字段 | 类型 | 时区语义 |
| --- | --- | --- |
| `slots.date` / `bookings.date` / `maintenance_windows.date` | `CHAR(10)` | 东八区自然日，**不带时刻** |
| `slots.start_min` / `bookings.start_min` … | `INT` | 距当日 00:00 的分钟数 |
| `bookings.checkin_at` / `completed_at` / `audit_logs.created_at` … | `DATETIME(3)` | 绝对时刻（UTC 存储，按 `Asia/Shanghai` 展示与判定） |

需要绝对时刻的地方只有三类：签到、完成、日志。「今天」「是否在窗口内」一律用 `date + startMin` 与 `todayStr()/nowMinutes()` 计算。

---

## 5. 索引清单与用途

| 表 | 索引 | 服务于 |
| --- | --- | --- |
| `users` | `uk_users_student_no` | 登录、按学号查重（批量导入） |
| `slots` | `uk_slot(venue_id, date, start_min)` | 时隙唯一；availability 主查询 |
| `slots` | `idx_slot_date_venue(date, venue_id)` | 按日期跨场地取格子 |
| `bookings` | `idx_booking_user_status` | 「我的预约」按状态 |
| `bookings` | `idx_booking_venue_date` | 冲突判定、场地当日占用 |
| `bookings` | `idx_booking_status_date` | 定时任务扫 `PENDING`、统计按日聚合 |
| `booking_slots` | `uk_booking_slot(venue_id, date, start_min)` | **并发防重（第一道防线）** |
| `booking_slots` | `idx_booking_slot_booking(booking_id)` | 取消时按单删除 |
| `occupancy_records` | `uk_occupancy(booking_id, start_min)` | 幂等写入 |
| `occupancy_records` | `idx_occ_venue_date` | 利用率聚合 |
| `noshow_records` | `idx_noshow_user(user_id, consumed, occurred_at)` | 判停权、爽约名单 |
| `suspensions` | `idx_susp_user_end(user_id, end_at)` | 到期解停 |
| `credit_logs` | `idx_credit_user(user_id, created_at)` | 信用流水倒序 |
| `appeals` | `idx_appeal_status(status, created_at)` | 后台待处理申诉 |
| `audit_logs` | `idx_audit_created`、`idx_audit_actor` | 日志按时间/按人查 |

---

## 6. 种子数据（`backend/prisma/seed.ts`）

可重复执行：先按外键顺序清空 13 张业务表，再写入（`rule_card` 不参与清空，按配置 upsert 同步）。

| 内容 | 数量 | 说明 |
| --- | --- | --- |
| 场地 | 5 | A301 研讨室 6 人 / A302 自习位 / B205 研讨室 10 人 / G3 球场 / C102 琴房，开放时间各不相同 |
| 账号 | 8 | 学院管理员 惠老师、场地管理员 陈馆员（绑定 A301/A302/B205）、6 个学生；密码统一 `zhijue@123`（bcrypt cost 10） |
| 时隙 | 3024 | 前后各 10 天 × 5 场地，按各自开放区间切 30 分钟 |
| 历史预约 | 39 | 近 6 天，`COMPLETED` / `NO_SHOW` / `CANCELLED` 混排，并同步写占用事实、爽约流水、信用流水 |
| 停权样本 | 1 | 王芳：30 天内 3 次爽约已触发停权 14 天（信用 70、3 条记录 `consumed=true`） |
| 待审批样本 | 1 | 明天 A301 10:00—11:00 的 `PENDING` 单（含 2 行 `booking_slots`） |
| 维护窗口 | 1 | 明天 A301 12:00—13:00「日常消杀」，对应 slots 置 `MAINTENANCE` |

跑完 `pnpm db:seed` 的实际统计：`venues 5, users 8, slots 3024, bookings 39, occupancy 60, noshow 8`。

> 种子数据刻意做出「四种边界同时可见」的状态：10:00—11:00 已占 → 09:30 与 11:00 是 `ADJACENT`；12:00—13:00 维护 → 不可约；王芳停权 → 下单 403；待审批 1 单 → 后台 B2 有数据可点。这样答辩现场不用现造数据。

### 6.1 「5 个时段规则」在本项目里指什么

作业三要求初始化数据含「≥5 个时段规则」。本项目**没有单独的 `slot_rules` 表**，一条时段规则由两处共同表达：

| 规则要素 | 存在哪里 | 例 |
| --- | --- | --- |
| 开放区间（几点到几点） | `venues.openStart` / `venues.openEnd`（分钟数，480 = 08:00） | A302 `07:00–23:00` = `420/1380`、G3 `06:00–22:00` |
| 切分粒度与最长时长、间隔 | `.env` → `backend/src/config/rulecard.ts` 的 `RULE`（`SLOT_MINUTES=30`、`MAX_DURATION_MINUTES=120`、`ADJACENT_GAP_MINUTES=30`） | 全局唯一，六个场地同一张规则卡 |
| 具体某格的开关 / 维护 | `slots.status`（`OPEN` / `CLOSED` / `MAINTENANCE`）+ `maintenance_windows` | A301 明天 12:00–13:00 消杀 |

因此「5 个时段规则」= 5 个场地各自的开放区间（彼此不同），时隙本身由 `VenuesService.ensureSlots()` **按需生成**（查询某天时才补那一天，3024 行 ≈ 5 场地 × 21 天 × 最长 32 格）。加第 6 条规则不用改表结构，只要 `POST /api/venues` 建一个新场地并给出 `openStart/openEnd`。

> 为什么不建 `slot_rules` 表：规则卡六项在课程里是「全组统一、学期内不得更换」，多一张按场地配置的表只会引入「某场地用另一套粒度」这种本不该存在的状态；真要按场地差异化，`openStart/openEnd` + `slots.status` 已经够用（见 §10「已知取舍」第 3 条）。
>
> 但答辩要求能直接打开数据库查看规则参数，因此新增了 `rule_card`（`backend/prisma/migrations/20261221000000_rule_card/`）：6 行只读镜像，后端 `PrismaService.onModuleInit` 启动时按当前 `RULE` upsert 同步；它不是第二配置源，修改参数仍走 `.env` → 重启。

---

## 7. 典型查询

### 7.1 某场地某日的占用（冲突判定用）

```sql
SELECT start_min, end_min
FROM bookings
WHERE venue_id = ? AND date = ?
  AND status IN ('PENDING', 'CHECKED_IN');   -- 只统计「真的占着」的状态
```

`CANCELLED` / `NO_SHOW` / `COMPLETED` 不参与冲突判定：已取消和已爽约的格子要能被别人约（TC-26 的验证点），已完成的单是历史，日期已过去。

### 7.2 某用户 30 天内未消费爽约次数

```sql
SELECT COUNT(*) FROM noshow_records
WHERE user_id = ?
  AND consumed = 0
  AND occurred_at >= DATETIME('now', '-30 days');
```

### 7.3 利用率（按场地）

```sql
SELECT
  s.venue_id,
  COUNT(DISTINCT s.id)                    AS open_slots,
  COUNT(DISTINCT o.id)                    AS occupied_slots,
  ROUND(100.0 * COUNT(DISTINCT o.id) / COUNT(DISTINCT s.id), 1) AS utilization
FROM slots s
LEFT JOIN occupancy_records o
       ON o.venue_id = s.venue_id AND o.date = s.date AND o.start_min = s.start_min
WHERE s.status = 'OPEN' AND s.date BETWEEN ? AND ?
GROUP BY s.venue_id;
```

分母只算 `OPEN`（不含维护与关闭），分子来自 `occupancy_records`（含爽约与提前离开）。

---

## 8. 迁移与上云（作业三接续）

本地：

```bash
cd backend
pnpm db:push:sqlite     # 直接按 schema 建表（作业阶段不生成迁移文件）
pnpm db:seed
```

上云（MySQL）：

```bash
# 1) .env 改为 MySQL 连接串，DB_PROVIDER=mysql
DATABASE_URL="mysql://zhijue:__PASSWORD__@127.0.0.1:3306/zhijue"
DB_PROVIDER=mysql

# 2) 应用仓库里已有的 baseline 迁移（backend/prisma/migrations/20261206000000_init/migration.sql，13 张表 + 22 条索引）
npx prisma migrate deploy --schema prisma/schema.prisma

# 3) 建库时就定死字符集与时区
CREATE DATABASE zhijue DEFAULT CHARSET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
```

> 这份 baseline 不是手写的：`prisma migrate diff --from-empty --to-schema-datamodel prisma/schema.prisma --script` 离线生成（本机没有 MySQL 也能生成，只做 schema 到 SQL 的翻译），所以它和 `schema.prisma` 一定一致。生成脚本在 `.build/make_migration.py`。
>
> **如果这台库之前用 `db push` 建过表**，`migrate deploy` 会报「table already exists」。此时不要删库重来，执行一次 baseline 登记即可：
> `npx prisma migrate resolve --applied 20261206000000_init --schema prisma/schema.prisma`，之后 `migrate deploy` 就只跑后续新增的迁移。
>
> 本地开发走的是 SQLite（`prisma/schema.sqlite.prisma` + `db push`），**不读 migrations**，两条路互不干扰。

上云必须确认的三件事：

1. **字符集 `utf8mb4`**：场地名里有中文、设备描述里有「·」，用 `utf8` 会出现截断或乱码；
2. **时区**：MySQL `time_zone`、Node 进程 `TZ`、Nginx 日志时区三处统一，否则「20 分钟未签到」会整体偏移；
3. **账号权限**：应用账号只授 `SELECT/INSERT/UPDATE`，`audit_logs` 与 `credit_logs` **不授 DELETE**——这是 F-11「日志不可删」的第二道保证。

---

## 9. 容量与性能估算

| 项 | 估算 | 依据 |
| --- | --- | --- |
| 场地 | 5 → 50 | 单校区单学期 |
| 时隙 | 5 场地 × 28 格 × 365 天 ≈ 5.1 万行/年 | 懒生成，只在实际查询到的日期补 |
| 预约 | 约 200 单/天 → 3 万单/学期 | 按 6 万学生里 0.5% 日活估 |
| `booking_slots` | 预约数 × 平均 2.5 格 ≈ 7.5 万行/学期 | 取消即删，稳态比历史小 |
| `occupancy_records` | 与 `booking_slots` 同量级，但**只增不删** | 每学期归档一次 |
| 单查询耗时 | availability 主查询命中 `uk_slot` / `idx_slot_date_venue`，实测 < 5 ms；提交预约事务 < 20 ms | 本机 SQLite；MySQL 上量级相同 |

压测指标见需求说明书 6.1（N-01 空档查询 P95 ≤ 500 ms、N-02 提交预约 P95 ≤ 800 ms 且 10 并发只成功 1 个）。

---

## 10. 已知取舍

| 取舍 | 现在的做法 | 将来若变化 |
| --- | --- | --- |
| 时隙懒生成 | 查询时补齐当天/当天附近的格子 | 若要支持「提前一学期看空档」，改为批量预生成 + 归档旧数据 |
| 手机号明文存库 | 只在接口层脱敏 | 若要合规加密，改用 KMS 托管密钥 + 应用层加解密，索引列另存哈希 |
| 状态用字符串 | 由 `rulecard.ts` 常量约束 | 若引入工作流引擎，再考虑枚举表 |
| 不分库分表 | 单库单表，靠索引 | 用户量到万级后按月分区 `bookings` / `occupancy_records` |
| 信用分只用于展示 | 不触发停权 | 若要「低分限制预约」，必须新增一条独立约束，不能复用爽约次数阈值 |

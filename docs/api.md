# 「智约」接口文档

> 对应作业：作业二 · 项目编码　｜　版本 v1.0（2026-11-22）　｜　后端：NestJS 10 + Prisma 5
>
> 本文档由 `backend/src` 的实际路由与真实响应整理，**示例 JSON 均为本地跑通后抓取的原始返回**（非手写）。共 38 个路由，按作业要求覆盖**预约、查询、签到、取消、统计**五组，另含文件存储（8A）与管理组。

---

## 1. 通用约定

| 项 | 约定 |
| --- | --- |
| Base URL | 本地 `http://127.0.0.1:3000/api`；线上 `https://<已备案域名>/api` |
| 全局前缀 | 所有路由都在 `/api` 下（`main.ts` 的 `setGlobalPrefix('api')`） |
| 认证方式 | `Authorization: Bearer <token>`，JWT 有效期 2 小时（`JWT_EXPIRES_IN`） |
| 编码 | 请求与响应均为 `application/json; charset=utf-8` |
| 时间格式 | 请求里日期用 `YYYY-MM-DD`，时刻用 `HH:MM`；响应里额外给出 `startMin/endMin`（距 00:00 的分钟数），便于前端排格子 |
| 时区 | 全部按 `Asia/Shanghai` 解释，「今天」以该时区为准 |
| 分页 | `page`（默认 1）、`pageSize`（默认 20，上限 100），返回 `{ total, page, pageSize, items }` |
| 成功状态码 | `GET` → 200；`POST` → **201**（Nest 默认，注意与 200 区分）；`PATCH` → 200 |
| 响应包装 | **不包装**，业务字段直接返回；分页接口直接返回分页对象 |

### 1.1 错误响应格式

所有错误由全局 `AllExceptionsFilter` 统一成同一形状：

```json
{
  "code": "SLOT_CONFLICT",
  "message": "所选时段与已有预约冲突",
  "detail": { "conflictWith": "ZY20261122000001", "occupied": "10:00-11:00", "needGapMinutes": 30 },
  "path": "/api/bookings",
  "timestamp": "2026-11-22T09:30:52.823Z"
}
```

- `code` 是给程序判定的**稳定枚举**，前端按它分支（小程序就是这么把 409 翻成「换一个时间」的引导文案）；
- `message` 是给人看的中文，**可直接上屏**；
- `detail` 可选，携带可计算的补充信息（冲突单号、最大时长、还需间隔几分钟等）；
- 500 不返回堆栈，只返回 `INTERNAL_ERROR`，堆栈写服务端日志。

### 1.2 认证与角色

| 角色 | 枚举值 | 数据范围 |
| --- | --- | --- |
| 学生 | `STUDENT` | 本人（自己的预约、信用、申诉） |
| 场地管理员 | `VENUE_ADMIN` | 本场地（`venue_admins` 绑定的场地） |
| 学院管理员 | `COLLEGE_ADMIN` | 全院 |

越权一律返回 **403 `FORBIDDEN`**，而不是返回空数组——空数组会让前端以为「没有数据」，403 才说得清是「不许看」（对应 C-02）。

---

## 2. 错误码表

| HTTP | code | 触发条件 | 典型 detail | 对应用例 |
| --- | --- | --- | --- | --- |
| 401 | `UNAUTHORIZED` | 未带 token、token 过期或伪造 | — | TC-01 |
| 403 | `FORBIDDEN` | 角色或数据范围不允许 | — | TC-20、TC-21、TC-22、TC-23 |
| 403 | `USER_SUSPENDED` | 停权期内新建预约 | `suspendedUntil` | TC-28 |
| 404 | `NOT_FOUND` | 资源不存在（含**故意不存在**的删除日志接口） | — | TC-23 |
| 400 | `VALIDATION_FAILED` | DTO 校验失败（缺字段、格式错、超长） | `errors[]` 或字符串 | — |
| 400 | `TIME_INVALID` | 时刻非法：跨天、结束早于开始、不在 30 分钟网格上 | — | TC-11、TC-12、TC-16 |
| 400 | `DURATION_EXCEEDED` | `end - start > 120` 分钟 | `maxMinutes` | TC-13 |
| 400 | `WINDOW_EXCEEDED` | 预约日期超出「今天 + 6 天」 | `days` | TC-14 |
| 400 | `CHECKIN_WINDOW` | 不在签到窗口 `[开始-15 分钟, 开始+20 分钟]` | `windowStart`/`windowEnd` | TC-03、TC-26 |
| 409 | `SLOT_CONFLICT` | 时隙已被占用，或与已有预约间隔 < 30 分钟 | `conflictWith`、`occupied`、`needGapMinutes` | TC-07、TC-08、TC-10、TC-18 |
| 409 | `MAINTENANCE` | 落在维护窗口内 | `window` | TC-06、TC-15 |
| 409 | `STATE_INVALID` | 状态机不允许该操作 | `current`、`allowed[]` | TC-25、TC-27 |
| 500 | `INTERNAL_ERROR` | 未预期异常 | —（堆栈只进日志） | — |

> **404 的一个特例**：`DELETE /api/audit-logs/:id` 这个路由**根本不存在**，任何角色调用都拿到 404。这不是漏写，而是 C-11「日志不可删」的实现方式之一：没有入口，就没有被绕过写法的可能（数据库账号也没有 DELETE 权限）。TC-23 就是验证这一条。

---

## 3. 查询组（场地 / 空档 / 规则卡 / AI 搜索）

### 3.1 `GET /api/health` — 探活

无需认证。用于部署后自检与压测前的连通性确认。

```json
{
  "ok": true,
  "service": "zhijue-api",
  "time": "2026-11-22T09:30:20.565Z",
  "dbProvider": "sqlite",
  "rulecard": {
    "slotMinutes": 30, "maxDurationMinutes": 120, "adjacentGapMinutes": 30,
    "bookingWindowDays": 7, "checkinGraceMinutes": 20, "noshowThreshold": 3, "suspendDays": 14
  }
}
```

`dbProvider` 直接反映 `DB_PROVIDER`，答辩时能一句话说清「本地跑 SQLite、线上跑 MySQL，同一套代码」。

### 3.2 `GET /api/venues/rulecard` — 六项参数（前端渲染文案用）

```json
{
  "slotMinutes": 30,
  "maxDurationMinutes": 120,
  "adjacentGapMinutes": 30,
  "bookingWindowDays": 7,
  "checkinGraceMinutes": 20,
  "checkinEarlyMinutes": 15,
  "noshowThreshold": 3,
  "suspendDays": 14,
  "openTime": "08:00-22:00"
}
```

**为什么单独设一个接口**：小程序与后台都不许把「30 分钟」「2 小时」「7 天」写死在代码里。参数只存在于 `.env` → `src/config/rulecard.ts` → 这个接口。答辩的「换一张规则卡要改哪几行代码」就指这条链：改 `.env` 重启，前端文案自动跟着变，业务代码零改动。

### 3.3 `GET /api/venues` — 场地列表（带今日可约概况）

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `type` | string | 否 | 场地类型：`研讨室` / `自习位` / `球场` / `琴房` |
| `date` | string | 否 | 统计哪天的可约数，默认今天 |
| `keyword` | string | 否 | 按名称/编号模糊匹配 |

响应（数组，非分页）：

```json
[
  {
    "id": 1, "code": "A301", "name": "图书馆 A301 研讨室", "type": "研讨室",
    "campus": "东校区", "building": "图书馆", "floor": "3 层",
    "capacity": 6, "equipment": "投影 / 白板 / 空调",
    "open": "08:00-22:00", "date": "2026-11-22",
    "availableCount": 8, "firstAvailable": "18:00"
  },
  {
    "id": 5, "code": "C102", "name": "艺术楼 C102 琴房", "type": "琴房",
    "campus": "东校区", "building": "艺术楼", "floor": "1 层",
    "capacity": 2, "equipment": "立式钢琴",
    "open": "09:00-21:00", "date": "2026-11-22",
    "availableCount": 6, "firstAvailable": "18:00"
  }
]
```

`availableCount` 与 `firstAvailable` 是**当天剩余可约**的概览，列表页直接展示「今天还剩 N 个时段、最早 18:00」，避免用户点进去才发现没位置。

### 3.4 `GET /api/venues/:id/availability` — 空档查询（本项目最核心的读接口）

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `date` | string | **是** | `YYYY-MM-DD`，须在 `[今天, 今天+6]` 内 |

响应是按 30 分钟切好的**整条时间轴**（08:00—22:00 共 28 格），每格一个状态：

```json
[
  { "startMin": 480, "endMin": 510, "start": "08:00", "end": "08:30", "status": "AVAILABLE" },
  { "startMin": 570, "endMin": 600, "start": "09:30", "end": "10:00", "status": "ADJACENT",
    "reason": "与 10:00-11:00 的预约间隔不足 30 分钟" },
  { "startMin": 600, "endMin": 630, "start": "10:00", "end": "10:30", "status": "BOOKED",
    "bookingCode": "ZY20261123000001", "reason": "该时段已被预约" },
  { "startMin": 660, "endMin": 690, "start": "11:00", "end": "11:30", "status": "ADJACENT",
    "reason": "与 10:00-11:00 的预约间隔不足 30 分钟" },
  { "startMin": 720, "endMin": 750, "start": "12:00", "end": "12:30", "status": "MAINTENANCE",
    "reason": "维护窗口内，不可预约" }
]
```

| status | 含义 | 前端表现 |
| --- | --- | --- |
| `AVAILABLE` | 可约 | 蓝色可点 |
| `BOOKED` | 已被占用（`PENDING` / `CHECKED_IN`） | 灰色，附单号后 4 位 |
| `ADJACENT` | 本身空着，但离已有预约不足 30 分钟，按 C-06 不可约 | 灰色 + 「需空出 30 分钟」 |
| `MAINTENANCE` | 维护窗口内 | 橙色 |
| `CLOSED` | 管理员关闭了这一格 | 灰色 |
| `PAST` | 已过时刻 | 置底不显示 |

> **`ADJACENT` 是「允许紧邻」与「需间隔 30 分钟」两种规则卡的分水岭**。本组选「需间隔 30 分钟」，所以 10:00—11:00 被占后，09:30 与 11:00 两格都是 `ADJACENT`；换一张「允许紧邻」的规则卡，这两格会变成 `AVAILABLE`，而判定代码只改一个 `gap` 参数。这也是为什么把「间隔」做成参数而不是硬编码。

### 3.5 `GET /api/venues/:id` — 场地详情

```json
{
  "id": 1, "code": "A301", "name": "图书馆 A301 研讨室", "type": "研讨室",
  "campus": "东校区", "building": "图书馆", "floor": "3 层",
  "capacity": 6, "equipment": "投影 / 白板 / 空调",
  "openStart": 480, "openEnd": 1320, "status": "ACTIVE",
  "createdAt": "2026-11-22T09:03:12.504Z"
}
```

### 3.6 `POST /api/ai/search` — 自然语言查空档
请求体只有一个字段 `text`（≤200 字）：

```json
{ "text": "明天下午三点，两个人，安静点的地方" }
```

响应（原句没说时长 → 先追问，同时给一份用默认时长算出来的预览）：

```json
{
  "query": "明天下午三点，两个人，安静点的地方",
  "parsed": {
    "date": "2026-11-23", "start": "15:00", "end": "16:00",
    "durationMinutes": 60, "people": 2, "venueType": null, "keywords": ["安静"]
  },
  "clarify": {
    "needed": true, "slot": "duration",
    "question": "打算用多久？（单次最长 2 小时）",
    "field": "durationMinutes",
    "options": [
      { "label": "30 分钟", "append": "半小时" },
      { "label": "1 小时", "append": "一小时" },
      { "label": "2 小时", "append": "两小时" }
    ]
  },
  "venues": [
    { "venueId": 1, "code": "A301", "name": "图书馆 A301 研讨室", "type": "研讨室",
      "capacity": 6, "available": true, "reason": "该时段连续可用",
      "suggestedStart": "15:00", "suggestedEnd": "16:00" },
    { "venueId": 3, "code": "B205", "name": "学生活动中心 B205", "type": "研讨室",
      "capacity": 10, "available": false, "reason": "15:00-15:30 已被预约",
      "suggestedStart": "15:30", "suggestedEnd": null }
  ],
  "candidatesTotal": 4,
  "note": "规则解析：日期/时段/钟点/时长/人数/场地类型六个槽位，未识别的部分按默认值补全",
  "boundary": "AI 只把自然语言翻译成条件；是否可约由 availability 接口的规则判定给出，AI 不参与判定。"
}
```

槽位补齐后（`"明天下午两点，两小时，研讨室"`）`clarify.needed` 变 `false`，`venues` 最多 3 个、可约的排前面：

```json
{ "clarify": { "needed": false, "slot": null, "question": "", "field": null, "options": [] },
  "venues": [ { "venueId": 3, "name": "学生活动中心 B205", "available": true,
                "reason": "该时段连续可用", "suggestedStart": "14:00", "suggestedEnd": "16:00" } ],
  "candidatesTotal": 2 }
```

五个设计要点（答辩必问）：

1. **AI 只做六槽位抽取**，不做「能不能约」的判断。`available` 字段是拿 `parsed` 去查 availability 后由**规则**得出的，不是模型说的。
2. **缺槽位就追问，不猜**：没给时间 → 问「想约几点？」；没给时长 → 问「打算用多久？」，各配 3 个可直接点的选项。`options[].append` 是拼回原句的词（前端把「一小时」接到原文本末尾再请求一次，对话观感一致，后端只认一个入口）。人数不追问——它只影响容量过滤，默认 1 人足够安全。
3. **给候选最多 3 个，每个都带一句人话理由**：`reason` 会说明「该时段连续可用」「14:00-14:30 已被预约」「12:00-13:00 处于维护窗口」；不可约的还会给 `suggestedStart`（下一个能排开整段时长的起点）。
4. **点「约这个」不构成授权**：前端只是把 `venueId + date + suggestedStart + suggestedEnd` 带进下单页，最终仍走 `POST /api/bookings`，被规则卡拒绝就是 409（TC-05c 专门验证「AI 说可以不算数」）。
5. `AI_PROVIDER=rule` 时完全不联网，纯正则 + 词表；`AI_PROVIDER=openai` 时先调模型，**失败自动回落规则解析**，模型漏槽位同样会触发追问。`boundary` 字段把「AI 不判可用性」写进接口返回，是可被评审直接看到的约束，不是文档里的一句口号。

### 3.7 `POST /api/venues` — 新建场地（学院管理员）

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `code` | string | 是 | 短码，全局唯一，如 `A303` |
| `name` | string | 是 | 展示名 |
| `type` | string | 是 | `研讨室` / `自习位` / `球场` / `琴房` |
| `campus` / `building` / `floor` | string | 是 | 位置 |
| `capacity` | number | 是 | 容量，提交预约时校验 `people ≤ capacity` |
| `equipment` | string | 否 | 设备描述，纯展示 |
| `openStart` / `openEnd` | number | 否 | 开放区间（分钟数），默认 480 / 1320 |

```json
{
  "code": "A303", "name": "图书馆 A303 研讨室", "type": "研讨室",
  "campus": "东校区", "building": "图书馆", "floor": "3 层",
  "capacity": 8, "equipment": "投影 / 白板", "openStart": 480, "openEnd": 1320
}
```

201 返回创建后的场地（同 3.5 的结构）。`code` 重复 → 409 `STATE_INVALID`（提示「场地编号已存在」）。

> 新建场地后**不会**立即生成时隙：`slots` 是懒生成的，第一次查该场地某天的 availability 时才按开放区间切格子。所以新增场地的操作是瞬间完成的，不会因为「预生成一年时隙」而卡住。

---

## 4. 预约组

### 4.1 `POST /api/bookings` — 提交预约

| 字段 | 类型 | 必填 | 约束 |
| --- | --- | --- | --- |
| `venueId` | number | 是 | 存在的场地 |
| `date` | string | 是 | `YYYY-MM-DD`，`[今天, 今天+6]` |
| `start` | string | 是 | `HH:MM`，必须在 30 分钟网格上 |
| `end` | string | 是 | `HH:MM`，`start < end` 且 ≤ 2 小时，不得跨天 |
| `people` | number | 是 | ≥1，≤ 场地容量 |
| `purpose` | string | 否 | ≤ 50 字，后台审批时展示 |

请求：

```json
{ "venueId": 1, "date": "2026-11-25", "start": "10:00", "end": "11:00", "people": 2, "purpose": "小组讨论" }
```

成功（**201**）：

```json
{
  "id": 40, "code": "ZY20261122000001", "venueId": 1, "venueCode": "A301",
  "venueName": "图书馆 A301 研讨室", "date": "2026-11-25",
  "start": "10:00", "end": "11:00", "startMin": 600, "endMin": 660,
  "durationMinutes": 60, "status": "PENDING", "creditDelta": 0,
  "createdAt": "2026-11-22T09:30:52.805Z"
}
```

校验顺序（**顺序本身是设计**，先便宜后昂贵、先本单后跨单）：

```
1. 身份与停权          → 403 USER_SUSPENDED（带解除时间）
2. 时间格式与网格      → 400 TIME_INVALID
3. 时长上限            → 400 DURATION_EXCEEDED（带 maxMinutes）
4. 预约窗口            → 400 WINDOW_EXCEEDED（带 days）
5. 场地与维护窗口      → 409 MAINTENANCE
6. 冲突与间隔（事务内） → 409 SLOT_CONFLICT（带冲突单号与还需间隔分钟数）
```

另有一条防守性检查：**这一天还没生成过时隙**时返回 `409 STATE_INVALID`「该时段还没有生成时隙，请让场地管理员在「场地与时段」里刷新这一天」。时隙是按天懒生成的（见 `docs/database.md` §6.1），正常查过空档页的日期都已生成；这条是为了避免 `slot_id=0` 触发外键错误、最后变成一个没有信息量的 500。

第 6 步在**一个事务**里完成：`SELECT ... FOR UPDATE` 锁 `venues` 行 → 查该场地该日的占用 → 判定 → 写 `bookings` + `booking_slots`。唯一索引 `uk_booking_slot(venueId, date, startMin)` 兜底，命中 `P2002` 也翻成 `SLOT_CONFLICT`。

冲突示例（**这就是「需间隔 30 分钟」的直接证据**）：

```json
{
  "code": "SLOT_CONFLICT",
  "message": "所选时段与已有预约冲突",
  "detail": { "conflictWith": "ZY20261122000001", "occupied": "10:00-11:00", "needGapMinutes": 30 }
}
```

同样在 2026-11-25 的 A301：

| 请求时段 | 结果 | 原因 |
| --- | --- | --- |
| 10:00—11:00 | 201 创建成功 | — |
| 11:00—12:00 | 409 `SLOT_CONFLICT` | 紧邻，间隔 0 分钟 < 30（TC-08） |
| **11:30—12:00** | **201 创建成功** | 间隔恰好 30 分钟，等于允许（TC-09） |

### 4.2 `GET /api/bookings/mine` — 我的预约

| 参数 | 说明 |
| --- | --- |
| `status` | 可选，`PENDING` / `CHECKED_IN` / `COMPLETED` / `CANCELLED` / `NO_SHOW` |
| `page` / `pageSize` | 分页，默认 1 / 20 |

```json
{
  "total": 7, "page": 1, "pageSize": 20,
  "items": [
    {
      "id": 39, "code": "ZY20261123000001", "venueId": 1, "venueCode": "A301",
      "venueName": "图书馆 A301 研讨室", "date": "2026-11-23",
      "start": "10:00", "end": "11:00", "startMin": 600, "endMin": 660,
      "durationMinutes": 60, "status": "PENDING", "creditDelta": 0,
      "createdAt": "2026-11-22T09:03:13.217Z",
      "checkinDeadline": "2026-11-23T02:20:00.000Z"
    },
    {
      "id": 22, "code": "ZY20261119000022", "venueId": 4, "venueCode": "G3",
      "venueName": "体育馆 3 号球场", "date": "2026-11-19",
      "start": "09:30", "end": "10:30", "status": "NO_SHOW", "creditDelta": -10,
      "checkinDeadline": "2026-11-19T01:50:00.000Z"
    }
  ]
}
```

`checkinDeadline` = 开始时间 + 20 分钟（UTC 时刻），小程序用它渲染「距自动释放 18 分 32 秒」的倒计时——**倒计时的终点由服务端给，前端不自己算**，否则手机时间不准就会误导用户。

### 4.3 `GET /api/bookings/:id` — 预约详情

返回同 `items[]` 的单条结构，另含 `checkinAt` / `completedAt` / `cancelReason` / `cancelledBy` / `purpose` / `people`。

**对象级鉴权**：学生只能看自己的单；场地管理员只能看绑定场地的单；跨范围 → 403 `FORBIDDEN`（TC-20、TC-21）。

### 4.4 `GET /api/bookings` — 后台预约列表（数据范围过滤）

| 参数 | 说明 |
| --- | --- |
| `status` | 可选，通常传 `PENDING` 看待审批 |
| `venueId` | 可选；场地管理员传非绑定场地会被 403 |
| `date` | 可选 |
| `page` / `pageSize` | 分页 |

```json
{
  "total": 1, "page": 1, "pageSize": 3,
  "items": [
    {
      "id": 39, "code": "ZY20261123000001", "venueId": 1, "venueCode": "A301",
      "venueName": "图书馆 A301 研讨室", "date": "2026-11-23",
      "start": "10:00", "end": "11:00", "durationMinutes": 60, "status": "PENDING",
      "purpose": "小组讨论", "people": 4,
      "applicant": { "name": "李明", "studentNo": "2024****31", "phone": "138****6612", "creditScore": 100 }
    }
  ]
}
```

- **不复用 `/bookings/mine`**：`mine` 的语义是「本人的单」，管理员用它会被对象级鉴权挡成空列表，看起来像「没有待审批」。单独一个路由，才能把「数据范围」显式写在服务层的 `venueAdmin.findMany` 上（C-02）。
- `applicant.studentNo` 与 `phone` 均已脱敏（服务端脱敏，不是前端遮的）。

### 4.5 `POST /api/bookings/:id/approve` — 审批通过

```json
{ "note": "活动已备案" }
```

返回更新后的预约（`status` 仍为 `PENDING`，见下方说明）+ 写入一条 `audit_logs`。

> **审批不改变状态**。冲突、超时长、超窗口在提交时就被拒了，不会进审批队列；审批只处理「事由、特殊用途、跨场地活动」这类**机器判不了的人工判断项**。所以「通过」的语义是「准予使用」，预约状态照旧走 `PENDING → CHECKED_IN → COMPLETED`。这一条是本组 C-06 与状态机 C-09 的分工，评审最容易追问「通过之后状态变什么」。

### 4.6 `POST /api/bookings/:id/reject` — 驳回

```json
{ "reason": "同一时段场地另有教学安排" }
```

`reason` 必填（≤100 字）。效果：状态 → `CANCELLED`，释放 `booking_slots`，写日志，**不扣信用分**（不是学生的错）。

### 4.7 `POST /api/bookings/:id/cancel` — 取消预约

```json
{ "reason": "临时有事，来不了" }
```

规则（`LATE_CANCEL_MINUTES = 120`）：

| 取消时刻 | 结果 |
| --- | --- |
| 距开始 ≥ 2 小时 | 状态 → `CANCELLED`，**不扣分**，时段立即释放 |
| 距开始 < 2 小时 | 状态 → `CANCELLED`，信用分 **−2**，时段释放，写 `credit_logs(LATE_CANCEL)` |
| 已开始（`CHECKED_IN`） | 409 `STATE_INVALID`，只能等结束或走爽约流程 |
| 已结束（`COMPLETED` / `NO_SHOW`） | 409 `STATE_INVALID`（TC-27） |

取消后 `booking_slots` 里的行立刻删除，**下一次 availability 就看不到这一格**（TC-26 的「时段可被他人约到」验证的就是这条链路）。

### 4.8 `POST /api/bookings/:id/finish` — 结束使用（签退）

闭环第 ④ 步的人为入口：学生用完场地后主动结束，不用等到点。

无请求体。权限：本人（或管理员代操作）。

```http
POST /api/bookings/39/finish
Authorization: Bearer <token>
```

成功（201）：

```json
{
  "id": 39, "code": "ZY20261206000001", "status": "COMPLETED",
  "date": "2026-12-06", "start": "16:00", "end": "16:30",
  "creditDelta": 1,
  "released": true,
  "releasedFrom": "16:30",
  "releasedSlots": 3
}
```

约束：

| 场景 | 返回 |
| --- | --- |
| 当前不是 `CHECKED_IN` | 409 `STATE_INVALID`（未签到 / 已结束 / 已取消都不能签退） |
| 非本人（学生） | 403 `FORBIDDEN` |
| 重复签退 | 409 `STATE_INVALID`（TC-27b） |

> **`released` 的语义（F-17 v2）：提前签退会把剩余时段还给可约池。**
> 课程把这个闭环步骤直接命名为「结束释放」，不释放等于名字与行为不符，因此早期版本「早退不回收」的口径已废弃。
>
> 释放规则：
> 1. **释放点** = 「下一个最小粒度边界」（`ceil(now / 30min) × 30min`），不超过原结束时间、不早于开始时间。
>    ——已经开始的这半格不回收（人可能还在用、也已经用掉了一部分）。
> 2. 释放点及之后的 `booking_slots` 与 `occupancy_records` 一并删除；该单的 `endMin` 截到释放点，
>    所以 `availability` 与冲突判定都按**真实使用区间**算。
> 3. 释放后**相邻判定照旧**：下一单最早从「释放点 + 30 分钟」开始约（规则卡第 3 项）。
> 4. `occupancy_records` 一起删是为了不让同一格被计两次——利用率分子回归「实际使用」，
>    分母仍是「可开放时隙」。
>
> 响应里 `releasedFrom` 是释放起点（`HH:MM`，没释放则为 `null`），`releasedSlots` 是释放掉的时隙个数。
> 若刚好在结束点签退，则不产生释放（`released:false`）。
> 到点没人点签退时，定时任务（每 5 分钟）会把 `CHECKED_IN` 置为 `COMPLETED`，但**不会**产生释放——
> 自然结束本来就用满了整个区间。

---

## 5. 签到组

### 5.1 `POST /api/checkin` — 扫码 / 输码签到

三种入口，服务端判定完全一样（窗口、状态、归属都在这边做）：

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `venueCode` | string | 三选一 | **门牌二维码**里的场地编号，`A301` 或 `ZHIYUE\|A301`。服务端自己找「我今天在这个场地、此刻窗口正开着」的那一单 |
| `code` | string | 三选一 | 预约单号，或**单号后 6 位**（手输签到码走这个） |
| `bookingCode` | string | 三选一 | `code` 的同义字段（早期接口遗留，等价） |
| `photoUrl` | string | 可选 | 签到照片地址：先 `POST /api/uploads` 拿到 URL 再带上来。库里只记 `checkin_photo_url`（`VARCHAR(255)`），图片在对象存储 |

扫门牌（最贴近真实使用）：

```json
{ "venueCode": "ZHIYUE|A301" }
```

手输 / 扫预约码（可附一张到场照片）：

```json
{ "code": "000731", "photoUrl": "http://127.0.0.1:3000/api/files/misc/2026/12/1796562565495-ad7d6f30.png" }
```

> `photoUrl` 只是「到场证据」，**不参与签到判定**：传了不改变窗口与状态校验，不传也能签成功；`photoUrl` 不是 http(s) 地址时会被 `class-validator` 挡下（400 `VALIDATION_FAILED`）。

成功：

```json
{
  "id": 39, "code": "ZY20261123000001", "status": "CHECKED_IN",
  "checkinAt": "2026-11-23T02:05:11.000Z",
  "venueName": "图书馆 A301 研讨室", "date": "2026-11-23", "start": "10:00", "end": "11:00"
}
```

错误：

| 场景 | 返回 |
| --- | --- |
| 不在 `[开始-15 分钟, 开始+20 分钟]` | 400 `CHECKIN_WINDOW`（带 `opensAt` / `closedAt`） |
| 单号不存在 / 扫了不存在的门牌 / 今天该场地没有我的待签到单 | 404 `NOT_FOUND` |
| 已取消 / 已完成 / 已爽约 | 409 `STATE_INVALID`（TC-25） |
| 学生替别人签到 | 403 `FORBIDDEN` |
| 已签到过 | 幂等：直接返回当前状态，不再报错 |

> 扫门牌时如果**有单但没到点**，返回的是 `CHECKIN_WINDOW` 并告诉你「最早 \
> `HH:MM` 才能为 `HH:MM` 这一单签到」；如果**有单但已过截止**，则提示当天最晚那一单的截止时间。
> 这两种比笼统的「不在窗口内」更好排错，答辩被问「凭什么不让我签」时可直接演示。

签到成功时**同一事务**里写 `occupancy_records`（利用率分子的事实表）。所以「签到 → 利用率 +1 格」是同一次提交，不存在统计漏记。

---

## 6. 取消与申诉组

取消（4.7 节）在预约组，申诉单独一组：**爽约是系统判的，申诉是人对系统的唯一反驳通道**。

### 6.1 `POST /api/appeals` — 提交申诉

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `bookingId` | number | 是 | 只能对 `NO_SHOW` 的单申诉 |
| `type` | string | 是 | `CHECKIN_ABNORMAL`（签到异常）/ `DEVICE_FAULT`（设备故障）/ `OTHER` |
| `description` | string | 是 | ≥10 字、≤300 字 |
| `evidence` | string | 否 | 凭证 URL（作业三接对象存储后填） |

```json
{
  "bookingId": 22,
  "type": "CHECKIN_ABNORMAL",
  "description": "当日 15:58 已到琴房，扫码提示「不在签到时间范围」，门禁记录可查"
}
```

成功（201）：返回 `{ id, bookingId, type, status: "PENDING", createdAt }`，同时写 `audit_logs`。

约束：

- 同一预约已有 `PENDING` 申诉时重复提交 → 409 `STATE_INVALID`（避免刷单）；
- 预约不是 `NO_SHOW` → 400 `VALIDATION_FAILED`（只有爽约可申诉）；
- 超过爽约发生时刻 7 天 → 400 `VALIDATION_FAILED`（申诉窗口）。

### 6.2 `GET /api/appeals/mine` — 我的申诉

```json
{
  "total": 1, "page": 1, "pageSize": 20,
  "items": [
    { "id": 1, "bookingCode": "ZY20261118910001", "type": "CHECKIN_ABNORMAL",
      "status": "PENDING", "createdAt": "2026-11-22T09:03:13.300Z",
      "handleNote": null, "handledAt": null }
  ]
}
```

### 6.3 `GET /api/appeals` — 后台申诉列表（本场地 / 全院）

参数 `status`、`venueId`、分页。场地管理员只看到绑定场地的申诉，字段含申请人姓名与学号（脱敏）。

### 6.4 `PATCH /api/appeals/:id` — 处理申诉

```json
{ "status": "APPROVED", "note": "门禁记录核实，撤销本次爽约" }
```

| status | 效果（同一事务） |
| --- | --- |
| `APPROVED` | 预约 `NO_SHOW` → `CANCELLED`；删掉对应 `noshow_records`；信用分 **+10**（`APPEAL_ROLLBACK`）；若该用户「未消费爽约次数」已低于阈值，**自动解除停权**；写日志 |
| `REJECTED` | 仅写 `handleNote` 与日志，状态不变 |

> 申诉成立时为什么要「删记录 + 回滚分 + 解除停权」三件事一起做：任何一件漏掉，用户会在下一次下单时被拦住，而界面显示「申诉已通过」——这是最伤信任的一类不一致。TC-26 与 TC-28 就是钉这条。

---

## 7. 统计组

### 7.1 `GET /api/stats/utilization` — 利用率

| 参数 | 默认 | 说明 |
| --- | --- | --- |
| `days` | 30 | 统计窗口 |
| `venueId` | 全部 | 单场地 |

```json
{
  "from": "2026-10-24", "to": "2026-11-22",
  "summary": {
    "totalOpenSlots": 1584, "totalOccupiedSlots": 60, "avgUtilization": 3.8,
    "bookingCount": 38, "noshowCount": 8, "noshowRate": 21.1, "avgDurationHours": 0.8
  },
  "venues": [
    { "venueId": 1, "code": "A301", "name": "图书馆 A301 研讨室", "openSlots": 308,
      "occupiedSlots": 24, "utilization": 7.8, "bookingCount": 13, "noshowCount": 1,
      "noshowRate": 7.7, "avgDurationHours": 0.9 },
    { "venueId": 5, "code": "C102", "name": "艺术楼 C102 琴房", "openSlots": 264,
      "occupiedSlots": 0, "utilization": 0, "bookingCount": 6, "noshowCount": 0,
      "noshowRate": 0, "avgDurationHours": 0 }
  ],
  "hourly": [
    { "startMin": 480, "label": "08:00", "count": 0, "utilization": 0 },
    { "startMin": 510, "label": "08:30", "count": 12, "utilization": 0.08 }
  ]
}
```

**口径（评审必问，写在这里而不是只在代码里）**：

- 分子 = `occupancy_records` 里被占用的时格数，**含爽约、含提前离开**（已占用的资源不会再给别人，就该算占用）；
- 分母 = `slots.status = OPEN` 的时格数，**不含维护窗口与手动关闭**（不可约的时段不该拉低利用率）；
- 所有百分比字段**已经是百分数**（`7.8` 表示 7.8%），前端不再乘 100——这一条踩过坑，早期前端乘了 100 显示成 780%；
- `noshowRate` 的分母是**已结束预约**（`COMPLETED + NO_SHOW`），**不把 `CANCELLED` 算进分母**，否则有人一取消爽约率就被稀释；
- `avgDurationHours` = 占用格数 × 30 分钟 ÷ 预约数。

### 7.2 `GET /api/stats/noshow` — 爽约与停权名单

```json
{
  "windowDays": 30, "from": "2026-10-23", "to": "2026-11-22",
  "items": [
    { "userId": 3, "name": "李明", "studentNo": "202425001431", "creditScore": 100,
      "noshowCount": 1, "consumedCount": 0,
      "lastNoShowAt": "2026-11-22T09:03:13.082Z", "lastBookingCode": "ZY20261119000022",
      "suspendedUntil": null, "status": "WATCH" },
    { "userId": 4, "name": "王芳", "studentNo": "202425001432", "creditScore": 70,
      "noshowCount": 0, "consumedCount": 3,
      "lastNoShowAt": "2026-11-22T09:03:13.206Z", "lastBookingCode": "ZY20261118910001",
      "suspendedUntil": "2026-12-06T09:03:13.209Z", "status": "SUSPENDED" }
  ]
}
```

`status`：`SUSPENDED`（停权中）/ `WATCH`（有爽约但未达阈值）/ `NORMAL`。

注意 `王芳` 这行：`noshowCount` 是 **0** 而 `consumedCount` 是 **3**。这正是「计数消费」机制的可见证据——触发停权的 3 次爽约被标记为已消费，解除停权后计数归零重算，否则她将在停权到期的当天因为同一批记录被**再次停权**（需求说明书 F-10）。

### 7.3 `GET /api/stats/overview` — 后台首页四张 KPI

```json
{
  "date": "2026-11-22",
  "pending": 1, "todayApproved": 0, "todayRejected": 0, "appealsPending": 0,
  "todayBookings": 0, "noShowToday": 0,
  "windowDays": 30, "noshowCount30d": 8, "noshowRate": 25
}
```

### 7.4 `GET /api/stats/credit` — 我的信用分与流水

```json
{
  "balance": 100, "suspendedUntil": null, "noshowInWindow": 1, "threshold": 3,
  "rules": { "init": 100, "noShow": -10, "lateCancel": -2, "complete": 1,
             "appealRollback": 10, "suspendDays": 14, "windowDays": 30 },
  "logs": [
    { "id": 30, "delta": 1, "balance": 100, "reason": "COMPLETE",
      "refType": "booking", "refId": 36, "createdAt": "2026-11-22T09:03:13.197Z" },
    { "id": 19, "delta": -10, "balance": 90, "reason": "NO_SHOW",
      "refType": "booking", "refId": 22, "createdAt": "2026-11-22T09:03:13.084Z" }
  ]
}
```

`rules` 由后端下发，小程序「信用分」页的计分说明直接渲染它，**不在前端写死文案**。

---

## 8. 管理与系统组

### 8.1 `POST /api/auth/login`

```json
{ "studentNo": "202425001431", "password": "zhijue@123" }
```

```json
{
  "token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
  "user": { "id": 3, "studentNo": "202425001431", "name": "李明", "role": "STUDENT",
            "creditScore": 100, "suspendedUntil": null, "managedVenueIds": [] }
}
```

失败一律返回 401 `UNAUTHORIZED` +「学号或密码错误」，**不区分账号不存在与密码错误**（防枚举）。停权用户**允许登录**（他要能看自己被停权的依据、能申诉），只是不能新建预约。

`managedVenueIds` 让后台侧栏与场地筛选直接按范围渲染，不必再请求一次「我能管哪些场地」。

### 8.2 `GET /api/auth/me` — 当前用户

返回同 `user` 结构。每次请求都会回库取用户，所以**改角色、停权、解除停权立刻生效**，不用等 token 过期。

### 8.3 `GET /api/users` — 用户列表（脱敏）

```json
{
  "total": 8, "page": 1, "pageSize": 3,
  "items": [
    { "id": 1, "studentNo": "2024000001", "name": "惠老师", "role": "COLLEGE_ADMIN",
      "phoneMasked": "138****0001", "creditScore": 100,
      "suspendedUntil": null, "managedVenues": [] },
    { "id": 2, "studentNo": "2024000002", "name": "陈馆员", "role": "VENUE_ADMIN",
      "phoneMasked": "138****0002", "creditScore": 100,
      "suspendedUntil": null, "managedVenues": ["A301", "A302", "B205"] }
  ]
}
```

字段名叫 `phoneMasked` 而不是 `phone`，是为了让「这里返回的已经是脱敏值」在类型层面无法被误用（TC-24）。学生看不到他人手机号：同一接口对学生返回 403。

### 8.4 `POST /api/users` — 新建用户

```json
{ "studentNo": "202425001499", "name": "新同学", "phone": "13800001111",
  "role": "STUDENT", "password": "zhijue@123" }
```

201 返回创建结果（不含密码哈希）。

### 8.5 `PATCH /api/users/:id/role` — 调整角色

```json
{ "role": "VENUE_ADMIN", "venueIds": [1, 2] }
```

- 只有 `COLLEGE_ADMIN` 可调；
- **二次确认**由前端 `ElMessageBox.confirm` 完成，后端要求请求体带 `confirm: true`（少一个真按钮，就多一次误操作）；
- 每次调角色都写 `audit_logs`，summary 形如「学生 → 场地管理员，绑定场馆：图书馆 A301/A302」。

### 8.6 `POST /api/users/:id/lift-suspension` — 手动解除停权

```json
{ "note": "辅导员说明材料已核，教学冲突属实" }
```

效果：清 `users.suspendedEnd`、写 `suspensions` 结束记录、写日志。**不删除** `noshow_records`（那是事实），只解除惩罚。

### 8.7 `GET /api/audit-logs` — 操作日志（只读）

| 参数 | 说明 |
| --- | --- |
| `from` / `to` | 日期区间 |
| `action` | 动作名，如 `登录`、`提交预约`、`审批通过`、`越权访问` |
| `actorId` / `targetId` | 操作人 / 对象 |
| `page` / `pageSize` | 分页 |

```json
{
  "total": 18, "page": 1, "pageSize": 3,
  "items": [
    { "id": 18, "actorId": 1, "actorRole": "COLLEGE_ADMIN", "action": "登录",
      "targetType": "user", "targetId": "1", "summary": "惠老师（COLLEGE_ADMIN）登录成功",
      "resultCode": 200, "ip": null, "createdAt": "2026-11-22T09:30:27.038Z" }
  ]
}
```

- 写入时机：**所有写操作 + 越权访问 + 登录失败**；
- 任何角色都没有删除入口（`DELETE` 路由不存在 → 404，TC-23），数据库账号也没有 DELETE 权限；
- 保留 180 天，由定时任务归档。

### 8.8 `POST /api/venues/:id/maintenance` — 新增维护窗口

```json
{ "date": "2026-11-25", "start": "14:00", "end": "16:00", "reason": "设备检修" }
```

效果：写 `maintenance_windows`，把覆盖到的 `slots` 置 `MAINTENANCE`；**若与已有预约冲突**，返回 409 并列出受影响的预约单号（`detail.conflicts`），由管理员决定是否强制（强制则把这些预约置 `CANCELLED` 并通知）。

### 8.9 `GET /api/venues/:id/maintenance` — 维护窗口列表

返回 `[{ id, date, start, end, reason, status: "EFFECTIVE" | "CANCELLED", createdBy, createdAt }]`。

### 8.10 `PATCH /api/venues/:id/slots` — 开关某一格

```json
{ "date": "2026-11-25", "start": "20:00", "status": "CLOSED" }
```

只允许 `OPEN ↔ CLOSED`。已被预约的格子不能关闭 → 409 `STATE_INVALID`，提示先处理预约。

### 8.11 `POST /api/system/sweep` — 手动触发一次扫描

给演示与测试用（`DISABLE_CRON=1` 时也能手动跑）。

```json
{ "noShow": 2, "completed": 1, "liftedSuspensions": 1 }
```

定时任务本身是 `@Cron(EVERY_5_MINUTES)`，做三件事：`PENDING` 且开始后 20 分钟未签到 → `NO_SHOW` + 释放 + 扣 10 分 + 爽约次数 +1（达 3 次则停权 14 天并标记已消费）；`CHECKED_IN` 且已过结束时间 → `COMPLETED` + 加 1 分；停权到期的用户解除停权。**扫描周期 5 分钟 < 释放阈值 20 分钟**，保证释放最多迟到 5 分钟而不是 20 分钟。

---

## 8A. 文件与对象存储

作业三要求「照片/图片进对象存储，**不把二进制存进数据库**」。本项目把这条落到两个字段上：`venues.photo_url`（场地图片）与 `appeals.evidence`（申诉凭证），两者都只存 URL 字符串。

存储层有两套驱动，由 `STORAGE_DRIVER` 决定，接口完全一样：

| `STORAGE_DRIVER` | 落点 | 用于 |
| --- | --- | --- |
| `local`（默认） | 服务器本地 `backend/uploads/<scene>/<y>/<m>/`，经 `GET /api/files/...` 读 | 本地开发、本机演练 |
| `oss` | 阿里云 OSS，返回 `https://<bucket>.<region>.aliyuncs.com/...` | 云上部署 |

### 8.12 `POST /api/uploads` — 上传图片，返回可访问 URL

`multipart/form-data`，字段名固定为 `file`。三种角色都可上传（学生传申诉凭证、场地管理员传场地图片）。

| 参数 | 位置 | 说明 |
| --- | --- | --- |
| `file` | form-data | 图片文件；仅 `image/jpeg`、`image/png`、`image/webp`、`image/gif`；**≤ 5 MB** |
| `scene` | query（可选） | `appeals`（默认）/ `venues` / `misc`，只影响目录，不影响权限 |

```bash
curl -X POST http://127.0.0.1:3000/api/uploads \
  -H "Authorization: Bearer $TOKEN" \
  -F "file=@door.png" -F "scene=venues"
```

```json
{
  "url": "http://127.0.0.1:3000/api/files/venues/2026/12/1765000000000-a1b2c3d4.png",
  "driver": "local",
  "size": 157,
  "mime": "image/png"
}
```

**为什么不用原始文件名**：重复上传同名文件会互相覆盖、原始名可能带 `../`、中文名还要处理编码。所以 key 统一生成为 `<毫秒时间戳>-<8 位随机>.<扩展名>`。

**错误**：超过 5 MB 或不是四种图片之一 → 400 `VALIDATION_FAILED`（提示语直接说清「只支持 jpg / png / webp / gif 四种图片」）。

### 8.13 `GET /api/files/:scene/:y/:m/:name` — 读取本地存储的文件（公开）

`STORAGE_DRIVER=local` 时用它回读刚上传的图。**故意不需要登录**：`<image src="...">` 这类请求带不上 Authorization 头，加了鉴权就只能走 base64 内联，反而把二进制塞回了 JSON。

安全性靠三点：key 里含 8 位随机串（猜不到）、路径做归一化并校验前缀（挡住 `../` 穿越）、只允许读 `uploads/` 下已有的文件。

响应头带 `Cache-Control: public, max-age=86400`。

`STORAGE_DRIVER=oss` 时这个路由用不到——URL 直接指向 OSS。

### 8.14 `PATCH /api/venues/:id/photo` — 设置场地图片

先调 8.12 拿到 `url`，再把它写到场地上。只有该场地的管理员或学院管理员能改（`assertCanManage`），并按 C-02 写一条审计日志。

```json
{ "photoUrl": "http://127.0.0.1:3000/api/files/venues/2026/12/1765000000000-a1b2c3d4.png" }
```

`photoUrl` 必须匹配 `^https?://`，`javascript:`、`data:` 之类的伪协议一律 400 `VALIDATION_FAILED`（前端渲染时也不会把它当脚本执行，但服务端先挡一层更稳）。

上传后 `GET /api/venues` 的每一项会带上 `photoUrl`，后台「场地与时段」页左侧列表与右侧预览都能直接显示。

---

## 9. 端到端调用样例（可直接粘贴执行）

```bash
BASE=http://127.0.0.1:3000/api

# 1) 登录
TOKEN=$(curl -s -X POST $BASE/auth/login -H 'Content-Type: application/json' \
  -d '{"studentNo":"202425001431","password":"zhijue@123"}' | jq -r .token)

# 2) 查空档（看 09:30 / 11:00 是否为 ADJACENT）
curl -s "$BASE/venues/1/availability?date=2026-11-25" -H "Authorization: Bearer $TOKEN" | jq '.[] | select(.status!="AVAILABLE")'

# 3) 下单
curl -s -X POST $BASE/bookings -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"venueId":1,"date":"2026-11-25","start":"10:00","end":"11:00","people":2,"purpose":"小组讨论"}'

# 4) 紧邻同一场地再下一单 → 409 SLOT_CONFLICT
curl -s -X POST $BASE/bookings -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"venueId":1,"date":"2026-11-25","start":"11:00","end":"12:00","people":2}'

# 5) 间隔恰 30 分钟 → 201
curl -s -X POST $BASE/bookings -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"venueId":1,"date":"2026-11-25","start":"11:30","end":"12:00","people":2}'

# 6) 签到（演示码 = 单号后 6 位）
curl -s -X POST $BASE/checkin -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"code":"000731"}'

# 7) 统计（学院管理员）
ADMIN=$(curl -s -X POST $BASE/auth/login -H 'Content-Type: application/json' \
  -d '{"studentNo":"2024000001","password":"zhijue@123"}' | jq -r .token)
curl -s "$BASE/stats/utilization?days=30" -H "Authorization: Bearer $ADMIN" | jq .summary
```

> **PowerShell 用户注意**：`Invoke-RestMethod` 会用 ANSI 编码发送 body，中文参数到后端会变成乱码，必须 `[System.Text.Encoding]::UTF8.GetBytes($json)` + `ContentType 'application/json; charset=utf-8'`。这一条已写进 README 第 9 节。

---

## 10. 接口与验收用例的对应

| 接口 | 覆盖用例 |
| --- | --- |
| `POST /auth/login` | TC-01 |
| `GET /venues/:id/availability` | TC-02、TC-06 |
| `POST /bookings` | TC-03、TC-07～TC-19 |
| `GET /bookings/mine` | TC-04 |
| `POST /ai/search` | TC-05、TC-05b、TC-05c |
| `POST /checkin` | TC-03、TC-25 |
| `GET /bookings/:id`、`GET /bookings` | TC-20、TC-21、TC-22 |
| `GET /audit-logs`（无 DELETE） | TC-23 |
| `GET /users` | TC-24 |
| `POST /system/sweep` | TC-26、TC-28 |
| `POST /bookings/:id/cancel` | TC-27 |
| `POST /bookings/:id/finish` | TC-27b |

28 条用例的可执行版本在 `backend/test/api.e2e-spec.ts`（另含 AI 追问 TC-05b/05c、门牌扫码 TC-06b/06c、签退 TC-27b，共 **33 条**），`node node_modules/jest/bin/jest.js --runInBand` 一键跑完。

---

## 11. 变更记录

| 版本 | 日期 | 变更 | 原因 |
| --- | --- | --- | --- |
| v1.0 | 2026-11-22 | 首版，34 个路由全量 | 作业二交付 |
| v1.1 | 2026-11-29 | 签到支持门牌码 `venueCode`，补 TC-06b/06c | 让「扫门牌」真的能扫 |
| v1.2 | 2026-12-06 | 新增 `POST /bookings/:id/finish`（签退），补 TC-27b | 闭环第 ④ 步缺人为入口 |
| v1.3 | 2026-12-06 | `/ai/search` 增加 `clarify`（缺槽位追问）与 3 个带理由的候选、`suggestedEnd`，补 TC-05b/05c | 对齐课程「AI 五步」：缺就追问、给候选、确认下单走同一套校验 |
| v1.4 | 2026-12-07 | 新增 8A 文件存储组：`POST /uploads`、`GET /files/:scene/:y/:m/:name`、`PATCH /venues/:id/photo`，路由 35 → 38 | 作业三任务 6「照片进对象存储、不把二进制存库」 |

> 接口一旦被小程序与后台同时使用，就视为契约：改字段必须同步改两处调用方 + 本文档，并在 PR 描述里贴出「旧 → 新」对照。这条约定来自作业一分工表里的「接口契约三方确认后才改字段」。


# 在别人的电脑上跑起来（组员版）

这份文档写给**拿到仓库链接的组员**：从零到能打开后台、能连上小程序，大约 10 分钟。

> 仓库里已经带了三个 `.cmd` 脚本，它们会自动检查环境、装依赖、建库、灌演示数据。
> 你不需要懂 Node，只要装对前置软件，然后按顺序双击。

---

## 0. 先装三样东西

| 软件 | 版本 | 下载 | 说明 |
| --- | --- | --- | --- |
| **Git** | 任意较新版本 | <https://git-scm.com/download/win> | 用来 clone 仓库 |
| **Node.js** | **20 或更高**（LTS） | <https://nodejs.org/> | 安装时**保持勾选 "Add to PATH"** |
| **pnpm** | 9 / 10 / 11 都行 | 装完 Node 后执行 `npm install -g pnpm` | 包管理器 |

装完打开一个新的 **cmd / PowerShell**，逐条确认：

```bat
git --version
node -v        :: 应输出 v20.x 或更高
pnpm -v        :: 应输出 9.x / 10.x / 11.x
```

> 三条都出得来再往下走。出不来就重开一个终端窗口（PATH 要重新加载），或者重启一次电脑。

---

## 1. 拉代码

```bat
git clone git@github.com:EF-sketch/shool.git zhijue
cd zhijue
```

没有配 SSH 的话用 HTTPS：

```bat
git clone https://github.com/EF-sketch/shool.git zhijue
```

---

## 2. 双击 `scripts\setup.cmd`（只跑一次）

它会依次做五件事，全程有中文提示：

1. 找 `node` / `pnpm`（找不到会明确告诉你缺哪个、去哪装）
2. 用 `.env.example` 生成 `backend\.env`
3. 装后端依赖 → 建 `backend\dev.db`（SQLite）→ 灌演示数据（5 场地 / 8 账号 / 39 条历史预约）
4. 装后台依赖
5. 打印「下一步」

看到 `[done] setup finished` 就成了。**中途报错就把整段窗口截图发群里**，错误信息里通常已经写了原因（最常见是网络慢，见第 6 节）。

---

## 3. 双击 `scripts\dev-start.cmd`

会弹出两个黑窗口（后端 + 后台），几秒后自动打开浏览器：

- 后台管理端：<http://localhost:5173>
- 后端健康检查：<http://localhost:3000/api/health>

登录（密码统一 `zhijue@123`）：

| 账号 | 角色 | 能看到什么 |
| --- | --- | --- |
| `2024000001` | 学院管理员 | 全部场地、全部预约、全院统计、操作日志 |
| `2024000002` | 场地管理员 | 只有 A301 / A302 / B205（用于演示越权 403） |
| `202425001431` | 学生 李明 | 登后台会被 403（TC-22） |

> **两个窗口都要留着**。关掉「zhijue-backend」窗口，后台页面就会开始报「网络异常」。

---

## 4. 小程序端

1. 打开微信开发者工具 → 导入项目 → 目录选 `frontend\miniprogram`
2. AppID 填你自己的（或点「测试号」）
3. 导入后：**详情 → 本地设置 → 勾选「不校验合法域名、web-view（业务域名）、TLS 版本以及 HTTPS 证书」**
4. 登录 `202425001431 / zhijue@123`

小程序的接口地址在 `frontend\miniprogram\config.js`：

```js
const LOCAL = 'http://127.0.0.1:3000/api';   // 开发者工具里用
const LAN   = 'http://172.20.197.30:3000/api'; // 真机调试时用（要改成你自己电脑的 IP）
```

- **只在模拟器里跑**：不用改，`127.0.0.1` 指的是你的电脑。
- **真机调试**：把 `LAN` 改成你电脑的局域网 IPv4（`ipconfig` 看 WLAN 那一段），
  并且手机和电脑连同一个 WiFi。懒得手改就执行：

```bat
cd frontend\miniprogram
node ..\..\scripts\set-lan-ip.js
```

  它会自动挑 WLAN 网卡、跳过虚拟网卡，把地址写进 `config.js`。

- 还有个**不改代码的临时办法**：登录页底部「接口地址：…」那一行**长按**，可以直接弹框填地址。

---

## 5. 两种协作模式，选一个

### 模式 A：每人在自己电脑上跑一套（默认）

- 优点：互不干扰，想怎么改都行
- 缺点：**数据不互通**——你在自己库里下的单，别人看不到；演示「10 个人抢同一格」时没法一起抢（各自库都只有自己那一下）
- 适合：各自写自己那块代码、跑测试

### 模式 B：大家连「一台机器」的后端（推荐做联调/演示）

一个人（通常是组长）跑后端，其他人只跑前端：

1. 组长那台机器：双击 `scripts\dev-start.cmd`，然后 `ipconfig` 查到 IPv4，例如 `192.168.1.20`
2. 组员那台机器：**只装 Node 与 pnpm**，clone 后跑 `setup.cmd`，但**不要**启动后端
3. 组员在 cmd 里先设一个环境变量再启动后台：

```bat
set VITE_PROXY_TARGET=http://192.168.1.20:3000
scripts\dev-admin.cmd
```

此时你浏览器里的后台读写的是**组长那台机器的数据库**，两边看到的是同一批数据。

小程序的真机调试同理，把 `config.js` 的 `LAN` 改成组长机器的 IP。

> 前提：同一 WiFi、组长电脑防火墙放行 3000 端口、组长的后端窗口一直开着。
> 校园网如果开了「客户端隔离」（宿舍网常见），设备之间ping 不通，这时用手机热点组一个网最省事。

---

## 6. 常见错误对照表

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| `[error] Node.js not found` | 没装 Node，或装完没重开终端 | 重装 Node（勾 Add to PATH），**新开一个窗口**再跑 |
| `[error] pnpm not found` | 只装了 Node | `npm install -g pnpm` |
| `pnpm install` 卡住 / `ETIMEDOUT` | 默认源在国内慢 | `pnpm config set registry https://registry.npmmirror.com` 后重跑 |
| `Port 5173 is in use` | 上次的后台窗口没关 | 关掉旧窗口；或 `netstat -ano \| findstr :5173` 找到 PID 后 `taskkill /PID <pid> /F` |
| 页面能开，但报「网络异常」/ 接口 500 | 后端没起，或 `backend\.env` 里的 `DATABASE_URL` 不对 | 先看 `http://localhost:3000/api/health` 是否返回 `ok:true`；报 `The table 'main.users' does not exist` 说明连到了空库，确认 `.env` 里是 `file:../dev.db` 后重跑 `setup.cmd` |
| 后台登录后表格全空 | 数据库建了但没灌数据 | `cd backend` → `pnpm db:seed`（注意：会清空并重建演示数据） |
| 小程序 `request:fail url not in domain list` | 没关域名校验 | 详情 → 本地设置 → 勾「不校验合法域名…」 |
| 真机「网络异常，请检查后端是否已启动」 | 手机上的 `127.0.0.1` 指手机自己 | 改 `config.js` 的 `LAN` 为你电脑的局域网 IP（见第 4 节） |
| 改了 `vite.config.js` 后 dev server 崩了、报 `EBUSY` | Windows 文件锁 | 关掉窗口，删掉 `frontend\admin\.vite.config.js.*.tmpdir` 残留目录，再启动 |

---

## 7. 想确认「我这一套是好的」

```bat
:: 1) 后端 31 条验收用例全绿
scripts\dev-test.cmd

:: 2) 前后端接口契约 / 小程序页面完整性
node scripts\check-api-contract.js
node scripts\check-miniprogram.js
```

三条都输出 ✔ 就说明环境没问题，可以开始写代码了。

---

## 8. 一句话总结

> **先装 Node 20+ 和 pnpm，跑一次 `setup.cmd`，以后每次双击 `dev-start.cmd`。**
> 数据在各自电脑上；要一起看同一批数据，就用第 5 节的模式 B 指向同一台后端。

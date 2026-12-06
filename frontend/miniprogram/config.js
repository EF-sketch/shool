// 后端地址只在这一个文件里配置，别再散落在页面里。
//
// 两种运行场景的差别只有「请求是谁发出的」：
//   1) 开发者工具里预览 / 自动化调试：请求由电脑发出，用 127.0.0.1 就行
//   2) 真机调试 / 预览二维码 / 体验版：请求由**手机**发出，
//      手机上的 127.0.0.1 指向手机自己，必须换成电脑的局域网 IP
//
// 所以这里按运行环境自动选，不需要每次手改：
//   wx.getSystemInfoSync().platform === 'devtools' → 本地回环
//   其它（ios / android）                        → 局域网 IP
//
// 注意：局域网 IP 是 DHCP 分配的，换 WiFi 或重连路由器后可能变。
// 变了就把下面 lan 那一行改掉，并在电脑上重跑 scripts\dev-backend.cmd。
// 真机要连得通，还需要：
//   ① 手机与电脑连同一个 WiFi；
//   ② 电脑防火墙允许 node 监听 3000（第一次启动时 Windows 弹窗选「专用网络」）；
//   ③ 开发者工具「详情 → 本地设置」勾上「不校验合法域名…」（开发版/体验版才允许 http）。

const LOCAL = 'http://127.0.0.1:3000/api';
const LAN = 'http://172.20.197.30:3000/api';

// 上线后（作业三）：把下面这一行填成 https 域名，真机与体验版就直接走生产，
// 不再依赖电脑开着的后端。填了它之后 LAN 只在「本机调试」时才用得到。
//   const PROD = 'https://zhijue.example.com/api';
// 留空 = 还没上云。
const PROD = '';

// 运行时可覆盖（存在本地缓存里）：小组共用一台后端、或临时起了内网穿透时，
// 不用改代码重新编译，直接在登录页长按「接口地址」那行改成隧道地址即可，
// 四个人各自填一次，谁的手机都能连上同一套后端。
const OVERRIDE_KEY = 'zhijue_api_base';

function detectPlatform() {
  try {
    return wx.getSystemInfoSync().platform || 'devtools';
  } catch (e) {
    return 'devtools';
  }
}

function getOverride() {
  try {
    return (wx.getStorageSync(OVERRIDE_KEY) || '').trim();
  } catch (e) {
    return '';
  }
}

function setOverride(url) {
  try {
    const v = (url || '').trim().replace(/\/+$/, '');
    if (v) wx.setStorageSync(OVERRIDE_KEY, v);
    else wx.removeStorageSync(OVERRIDE_KEY);
    return v;
  } catch (e) {
    return '';
  }
}

function resolveBase() {
  const override = getOverride();
  if (override) return override;
  if (detectPlatform() === 'devtools') return LOCAL;
  return PROD || LAN;   // 真机：配了生产域名就用它，否则退回局域网
}

const platform = detectPlatform();

module.exports = {
  platform,
  isDevtools: platform === 'devtools',
  baseUrl: resolveBase(),
  localBase: LOCAL,
  lanBase: LAN,
  prodBase: PROD,
  isProd: !!PROD,
  resolveBase,
  getOverride,
  setOverride,
  OVERRIDE_KEY,
};


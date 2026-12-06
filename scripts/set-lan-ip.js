/* 把当前电脑的局域网 IPv4 写进小程序 config.js 的 LAN 常量。
   用法：node scripts/set-lan-ip.js
   背景：DHCP 会换 IP，换完真机就连不上，手工找 IP 再改文件容易忘。 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const file = path.resolve(__dirname, '..', 'frontend', 'miniprogram', 'config.js');

const VIRTUAL = /\*|vEthernet|VirtualBox|VMware|Hyper-V|Loopback|Bluetooth|TAP|WSL|Docker/i;

function candidates() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const item of list || []) {
      if (item.family !== 'IPv4' || item.internal) continue;
      if (/^169\.254\./.test(item.address)) continue;
      let score = 0;
      if (/WLAN|Wi-?Fi|无线/i.test(name)) score += 6;
      else if (/以太网|Ethernet/i.test(name)) score += 4;
      // 名字带 * 的多半是 Windows「移动热点」/虚拟网卡（192.168.137.1），真机连 WiFi 时用不到
      if (VIRTUAL.test(name)) score -= 5;
      if (/^192\.168\.137\./.test(item.address)) score -= 4;
      if (/^192\.168\./.test(item.address)) score += 2;
      else if (/^10\./.test(item.address)) score += 1;
      else if (/^172\.(1[6-9]|2\d|3[01])\./.test(item.address)) score += 1;
      out.push({ name, address: item.address, score });
    }
  }
  return out.sort((a, b) => b.score - a.score);
}

const list = candidates();
if (!list.length) {
  console.error('找不到局域网 IPv4，先连 WiFi / 网线');
  process.exit(1);
}
const chosen = list[0];
const url = `http://${chosen.address}:3000/api`;

const src = fs.readFileSync(file, 'utf8');
const next = src.replace(/const LAN = '[^']*';/, `const LAN = '${url}';`);
if (next === src) {
  console.error('没匹配到 const LAN = ... 那一行，请手动改');
  process.exit(1);
}
fs.writeFileSync(file, next, 'utf8');

console.log(`网卡 ${chosen.name} → ${url}`);
if (list.length > 1) {
  console.log('其它候选：' + list.slice(1).map((x) => `${x.address}(${x.name})`).join(', '));
}
console.log('已写入 frontend/miniprogram/config.js，小程序里点一下「编译」生效');

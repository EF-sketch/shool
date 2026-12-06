#!/usr/bin/env node
/**
 * 对象存储连通性验证（腾讯云 COS / 阿里云 OSS 都走 ali-oss SDK）。
 *
 * 为什么需要这个脚本：`STORAGE_DRIVER=oss` 的那条代码路径在本机跑不到（没有 AK），
 * 而「上线当天才发现桶是私有读 / AK 没授 PutObject」是最典型的翻车方式。
 * 拿到 AK 后先跑这一个脚本，三个动作全过再谈部署：
 *   1) put         —— 能不能写（AK 有 PutObject）
 *   2) public GET  —— 匿名能不能读（桶必须是「公有读」，因为小程序 <image> 不带鉴权）
 *   3) delete      —— 能不能清理（避免测试图长期留在桶里）
 *
 * 用法（在仓库根目录）：
 *   OSS_REGION=oss-cn-shenzhen \
 *   OSS_BUCKET=zhijue-1250000000 \
 *   OSS_ACCESS_KEY_ID=xxx \
 *   OSS_ACCESS_KEY_SECRET=yyy \
 *   OSS_PUBLIC_BASE=https://zhijue-1250000000.cos.ap-shenzhen.myqcloud.com \
 *   node deploy/scripts/verify-oss.js
 *
 * Windows PowerShell:
 *   $env:OSS_REGION='oss-cn-shenzhen'; $env:OSS_BUCKET='...'; node deploy/scripts/verify-oss.js
 *
 * 全部变量与 backend/.env 里的 `OSS_*` 同名，部署时可以直接复用同一份值。
 */

const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');

const REQUIRED = ['OSS_REGION', 'OSS_BUCKET', 'OSS_ACCESS_KEY_ID', 'OSS_ACCESS_KEY_SECRET'];

function fail(msg, hint) {
  console.error('\n[FAIL] ' + msg);
  if (hint) console.error('       ' + hint);
  process.exitCode = 1;
}

function loadOSS() {
  // ali-oss 是可选依赖：没装时给一句能照做的话，而不是抛 MODULE_NOT_FOUND 堆栈
  try {
    return require(path.join(ROOT, 'backend', 'node_modules', 'ali-oss'));
  } catch (e) {
    try {
      return require('ali-oss');
    } catch (e2) {
      fail('没找到 ali-oss 依赖', '先执行：cd backend && pnpm add ali-oss（故意不默认装，避免没用 OSS 的人多下 2MB）');
      return null;
    }
  }
}

async function main() {
  const missing = REQUIRED.filter((k) => !process.env[k]);
  if (missing.length) {
    fail('缺少环境变量：' + missing.join(', '), '照脚本头部的用法示例设置；这些变量与 backend/.env 里的 OSS_* 同名');
    return;
  }

  const OSS = loadOSS();
  if (!OSS) return;

  const region = process.env.OSS_REGION;
  const bucket = process.env.OSS_BUCKET;
  const publicBase = (process.env.OSS_PUBLIC_BASE || `https://${bucket}.${region}.aliyuncs.com`).replace(/\/+$/, '');

  console.log('region =', region);
  console.log('bucket =', bucket);
  console.log('publicBase =', publicBase);

  const client = new OSS({
    region,
    bucket,
    accessKeyId: process.env.OSS_ACCESS_KEY_ID,
    accessKeySecret: process.env.OSS_ACCESS_KEY_SECRET,
    // 关键：新版 SDK 必须显式指定 secure，否则默认 http，小程序合法域名只认 https
    secure: true,
  });

  const key = `misc/verify/${Date.now()}-verify.png`;
  // 1×1 透明 PNG，66 字节，不依赖任何图形库
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64',
  );

  let ok = true;

  // 1) 写入
  try {
    const res = await client.put(key, png, { mime: 'image/png' });
    console.log('[1/3] put ok    ->', res.name, res.res && res.res.status);
  } catch (e) {
    ok = false;
    fail('put 失败：' + e.message, 'AK 是否有 PutObject 权限？bucket 名与 region 是否对得上？');
  }

  // 2) 匿名读（这一条最容易被忽略：桶是私有读时，小程序图片全部 403）
  if (ok) {
    const url = `${publicBase}/${key}`;
    try {
      const r = await fetch(url);
      const type = r.headers.get('content-type') || '';
      if (r.status === 200 && type.indexOf('image') >= 0) {
        console.log('[2/3] public read ok ->', r.status, type, url);
      } else {
        ok = false;
        fail(`匿名读失败：HTTP ${r.status} ${type}`, '存储桶访问权限要设「公有读私有写」；若用 CDN 域名，检查 CDN 是否回源正确');
      }
    } catch (e) {
      ok = false;
      fail('匿名读异常：' + e.message, 'OSS_PUBLIC_BASE 是否写错？域名能否公网访问？');
    }
  }

  // 3) 清理
  if (ok) {
    try {
      await client.delete(key);
      console.log('[3/3] delete ok ->', key);
    } catch (e) {
      // 删不掉不影响线上功能，只提示，不判失败
      console.warn('[warn] delete 失败（不影响使用，测试图可手动删）：' + e.message);
    }
  }

  if (ok) {
    console.log('\n全部通过：把这三项值原样填进服务器 backend/.env，并把 STORAGE_DRIVER 改成 oss。');
  } else {
    console.log('\n有失败项，先修好再部署 —— 否则线上的签到照片/场地图片/申诉凭证会全部 500。');
  }
}

main().catch((e) => {
  console.error('[ERROR]', e && e.message ? e.message : e);
  process.exitCode = 1;
});

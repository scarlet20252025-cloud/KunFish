'use strict';
/**
 * 统一并刷新控制台静态资源缓存版本（CSS 改动后必须跑，否则浏览器吃旧缓存）。
 *
 * 用法：node tools/bump-console-cache.js [版本号]
 *   不传版本号则按 Asia/Shanghai 当前时间生成 YYYYMMDD-HHmm。
 *
 * 行为：备份 9 个页面 -> 把 whale.css / whale-auth.js / whale-nav.js / app.js
 *       的 ?v= 全部统一到新版本（JS 内容有改动却漏 bump，浏览器就会吃旧缓存）
 *       -> 校验每页恰好一个 CSS link、一个 auth script、一个 nav script
 *       -> 校验没把脚本误当样式表链接（首页曾经踩过这个坑）-> 写回。
 */

const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const webDir = path.join(root, 'web');
const pages = [
  'index.html', 'chat.html', 'logs.html', 'slang.html', 'sticker.html',
  'agent.html', 'persona.html', 'advanced.html', 'debug.html',
];
const ver = process.argv[2] || (() => {
  const s = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 16).replace(/[-:T]/g, '');
  return s.slice(0, 8) + '-' + s.slice(8);
})();

function assert(ok, msg) { if (!ok) throw new Error('校验失败: ' + msg); }
assert(/^\d{8}-\d{4}$/.test(ver), '版本号格式应为 YYYYMMDD-HHmm');

const backupDir = path.join(__dirname, 'cache-bump-backups', ver);
fs.mkdirSync(backupDir, { recursive: true });

const changes = [];
for (const page of pages) {
  const file = path.join(webDir, page);
  const src = fs.readFileSync(file, 'utf8');
  fs.writeFileSync(path.join(backupDir, page), src, 'utf8');

  const cssHits = (src.match(/\/assets\/whale\.css\?v=[\d-]+/g) || []);
  const authHits = (src.match(/\/assets\/whale-auth\.js\?v=[\d-]+/g) || []);
  assert(cssHits.length === 1, page + ' 应恰好引用一次 whale.css（实际 ' + cssHits.length + '）');
  assert(authHits.length === 1, page + ' 应恰好引用一次 whale-auth.js（实际 ' + authHits.length + '）');

  let out = src
    .replace(/(\/assets\/whale\.css\?v=)[\d-]+/g, '$1' + ver)
    .replace(/(\/assets\/whale-auth\.js\?v=)[\d-]+/g, '$1' + ver)
    .replace(/(\/assets\/whale-nav\.js\?v=)[\d-]+/g, '$1' + ver)
    .replace(/(\/assets\/app\.js\?v=)[\d-]+/g, '$1' + ver);

  assert(out.includes('<link rel="stylesheet" href="/assets/whale.css?v=' + ver), page + ' 的公共 CSS 必须是 stylesheet link');
  assert(out.includes('<script src="/assets/whale-auth.js?v=' + ver), page + ' 的认证脚本必须是 script 标签');
  assert(!/<link[^>]+whale-auth\.js/.test(out), page + ' 不可把认证脚本当样式表链接');
  assert(out.includes('/assets/whale-nav.js?v=' + ver), page + ' 的导航脚本必须跟到新版本');
  const staleVers = (out.match(/\?v=[\d-]+/g) || []).map((s) => s.slice(3)).filter((v) => v !== ver);
  assert(staleVers.length === 0, page + ' 仍残留旧缓存版本: ' + staleVers.join(','));

  if (out !== src) {
    fs.writeFileSync(file, out, 'utf8');
    changes.push(page + ': ' + cssHits[0].split('v=')[1] + '/' + authHits[0].split('v=')[1] + ' -> ' + ver);
  }
}

console.log('新缓存版本:', ver);
console.log('备份目录:', backupDir);
console.log('已更新页面:', changes.length);
changes.forEach((c) => console.log('  ' + c));
console.log('校验通过：9 个页面各 1 个 CSS link / 1 个认证脚本 / 1 个导航脚本，认证脚本未被误当样式表');

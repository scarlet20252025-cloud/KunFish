'use strict';
/**
 * 收敛 whale.css 的现行布局层（一次性的原子化脚本，可重复运行做校验）
 *
 * 背景：文件是多轮 UI 迭代叠加出来的，后半段同时留着
 *   - 已废弃的顶部导航 .wg-topbar（把 padding-left 清零、给聊天页塞 94px 顶部留白）
 *   - 两份重复的 "Final layout overrides"（聊天 / Agent 规则各写两遍）
 *   - 若干指向已不存在 DOM 的 .wg-side 覆盖
 * 导航 DOM 现在只由 whale-nav.js 注入 .wg-sidebar。
 *
 * 用法：node tools/consolidate-layout-css.js
 * 行为：备份 -> 精确删除死规则 -> 用唯一标记切掉旧布局层 -> 写入合并后的唯一一套
 *       -> 大括号/选择器/断点校验 -> 打印统计。任何校验不通过都不写文件。
 */

const fs = require('fs');
const path = require('path');

const cssPath = path.join(__dirname, '..', 'web', 'assets', 'whale.css');
const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 12);
const bakPath = cssPath + '.bak-' + stamp;
const START = '/* 唯一左侧导航：清理旧页面自带的第二套导航，恢复一致的内容起点 */';

// 合并后的现行布局层：桌面一套 + 移动端一个断点
const LAYER = `/* ================================================================
   现行布局层 · 2026-11-14 收敛（唯一真源）
   导航 DOM 仅由 whale-nav.js 注入 .wg-sidebar；旧侧栏与顶部导航选择器
   已无对应 DOM，全部移除。桌面规则只保留一套，移动端只保留一个
   max-width:760px 断点。调试页间距、全局视频背景、图库网格均在此层内。
   ================================================================ */

/* --- 骨架：给左侧边栏留位，隐藏页面自带的旧页头 --- */
body.wg-page, body.wg-chat { padding-left:244px !important; isolation:isolate; }
body.wg-page > header:not(.debug-header):not(.agent-hero), body.wg-chat > header { display:none !important; }
body.wg-page > header,
body.wg-page > main,
body.wg-page > .debug-header,
body.wg-page > .debug-main,
body.wg-page > .agent-main { top:0 !important; transform:none !important; }
body.wg-page > main { display:block !important; height:auto !important; min-height:0 !important; margin-top:0 !important; padding-top:24px !important; }
body.wg-page > main > .card,
body.wg-page > main > section,
body.wg-page > main > details { margin-top:0 !important; }
body.wg-page .debug-header { margin-left:0 !important; margin-top:18px !important; }

/* --- 全局视频层：固定在 viewport，永远位于业务内容下方 --- */
body .wg-global-bg { position:fixed !important; inset:0 !important; width:100vw !important; height:100vh !important; z-index:-1 !important; }
body .wg-global-video { display:block !important; position:absolute !important; inset:0 !important; width:100% !important; height:100% !important; }
body.wg-page:has(#catPane) > main {
  position:relative !important; top:0 !important; left:0 !important; transform:none !important; display:block !important;
  width:min(1120px,calc(100% - 40px)) !important; height:auto !important; min-height:0 !important;
  margin:0 auto !important; padding:18px 0 80px !important; overflow:visible !important;
}
body.wg-page:has(#catPane) > main > .card,
body.wg-page:has(#catPane) #catPane,
body.wg-page:has(#catPane) #imgPane,
body.wg-page:has(#catPane) #importPane,
body.wg-page:has(#catPane) .cat-grid,
body.wg-page:has(#catPane) .img-grid { position:relative !important; visibility:visible !important; opacity:1 !important; }
body.wg-page:has(#catPane) #catPane.active, body.wg-page:has(#catPane) #imgPane.active { display:block !important; }
@media (max-width:720px) { body.wg-page:has(#catPane) > main { width:calc(100% - 24px) !important; padding-top:12px !important; } }
body.wg-page .cat-grid { display:grid !important; grid-template-columns:repeat(auto-fill,minmax(160px,1fr)) !important; }
body.wg-page .img-grid { display:grid !important; grid-template-columns:repeat(auto-fill,minmax(120px,1fr)) !important; }
body.wg-page #catPane, body.wg-page #imgPane { margin-top:16px !important; }

/* --- 唯一左侧边栏 --- */
.wg-sidebar {
  position:fixed !important; inset:18px auto 18px 18px !important; z-index:10000 !important;
  width:208px !important; display:flex !important; flex-direction:column !important; padding:16px 10px !important;
  border:1px solid rgba(255,255,255,.14) !important; border-radius:28px !important;
  background:rgba(10,11,13,.86) !important; box-shadow:0 24px 80px rgba(0,0,0,.35) !important;
  backdrop-filter:blur(24px) !important;
}
.wg-sidebar-brand { display:flex !important; align-items:center !important; gap:10px !important; padding:4px 9px 18px !important; color:#fff !important; text-decoration:none !important; border-bottom:1px solid rgba(255,255,255,.1) !important; }
.wg-sidebar-brand strong { display:block !important; font-size:14px !important; font-weight:600 !important; }
.wg-sidebar-brand small { display:block !important; margin-top:2px !important; color:#777 !important; font-size:10px !important; }
.wg-sidebar-nav { display:flex !important; flex-direction:column !important; gap:4px !important; padding-top:16px !important; }
.wg-sidebar-nav a { display:flex !important; align-items:center !important; gap:11px !important; min-height:39px !important; margin:0 !important; padding:0 12px !important; border:0 !important; border-radius:13px !important; color:#888 !important; text-decoration:none !important; font-size:12px !important; transition:.18s ease !important; }
.wg-sidebar-nav a:hover { color:#fff !important; background:rgba(255,255,255,.08) !important; transform:none !important; }
.wg-sidebar-nav a.on { color:#111 !important; background:#fff !important; font-weight:600 !important; }
.wg-sidebar-nav .wg-nav-ico { width:18px !important; text-align:center !important; font-size:15px !important; }
.wg-sidebar-foot { margin-top:auto !important; padding-top:12px !important; border-top:1px solid rgba(255,255,255,.1) !important; }
.wg-sidebar-token { width:100% !important; justify-content:center !important; color:#aaa !important; background:rgba(255,255,255,.05) !important; border-color:rgba(255,255,255,.12) !important; }
.wg-sidebar-avatar { display:block !important; width:40px !important; height:40px !important; flex:0 0 40px !important; object-fit:cover !important; border-radius:50% !important; border:1px solid rgba(255,255,255,.28) !important; background:#fff !important; }

/* --- 聊天页：画布、气泡、头像、输入区各归其位 --- */
body.wg-chat { width:100%; min-height:100dvh; overflow:hidden; }
body.wg-chat > .app { display:flex !important; flex-direction:column !important; width:100% !important; max-width:none !important; height:100dvh !important; min-height:0 !important; margin:0 !important; padding:22px clamp(20px,3vw,48px) 18px !important; gap:14px !important; position:relative !important; inset:auto !important; left:0 !important; transform:none !important; overflow:hidden !important; }
body.wg-chat .topbar { position:relative !important; inset:auto !important; left:auto !important; top:auto !important; transform:none !important; width:100% !important; max-width:none !important; height:auto !important; min-height:62px !important; flex:0 0 auto !important; margin:0 !important; padding:8px 12px !important; display:flex !important; align-items:center !important; justify-content:space-between !important; gap:14px !important; border:1px solid rgba(255,255,255,.14) !important; border-radius:20px !important; background:rgba(12,14,17,.82) !important; box-shadow:none !important; backdrop-filter:blur(18px) !important; }
body.wg-chat .topbar .avatar-wrap { width:44px !important; height:44px !important; flex:0 0 44px !important; }
body.wg-chat .topbar .avatar { width:44px !important; height:44px !important; border-radius:50% !important; object-fit:cover !important; }
body.wg-chat .topbar .tools { display:flex !important; flex:0 1 auto !important; flex-wrap:wrap !important; justify-content:flex-end !important; gap:6px !important; align-items:center !important; }
body.wg-chat .topbar .tools a { display:none !important; }
body.wg-chat .topbar .tools button { min-height:36px !important; padding:7px 12px !important; border-radius:999px !important; }
body.wg-chat .chat { width:100% !important; max-width:none !important; flex:1 1 auto !important; min-height:0 !important; margin:0 !important; padding:20px clamp(10px,3vw,40px) !important; align-self:stretch !important; overflow-y:auto !important; border:1px solid rgba(255,255,255,.1) !important; border-radius:24px !important; background:rgba(5,7,9,.28) !important; box-shadow:none !important; scrollbar-color:rgba(255,255,255,.28) transparent; }
body.wg-chat .msg { width:100% !important; max-width:900px !important; margin:0 auto 18px !important; gap:11px !important; align-items:flex-end !important; }
body.wg-chat .msg .mini-avatar { width:40px !important; height:40px !important; flex:0 0 40px !important; border-radius:50% !important; overflow:hidden !important; border:1px solid rgba(255,255,255,.2) !important; background:rgba(255,255,255,.08) !important; }
body.wg-chat .msg .mini-avatar img { display:block !important; width:100% !important; height:100% !important; object-fit:cover !important; border-radius:50% !important; }
body.wg-chat .msg .body { min-width:0 !important; max-width:min(78%,720px) !important; }
body.wg-chat .msg .bubble { padding:13px 17px !important; line-height:1.65 !important; border:1px solid rgba(255,255,255,.12) !important; border-radius:20px 20px 20px 6px !important; background:rgba(20,23,27,.92) !important; color:#f3f3f3 !important; box-shadow:0 8px 24px rgba(0,0,0,.16) !important; }
body.wg-chat .msg.bot .bubble { border-radius:20px 20px 20px 6px !important; }
body.wg-chat .msg.user .bubble { border-color:rgba(255,255,255,.2) !important; border-radius:20px 20px 6px 20px !important; background:#f0f0f0 !important; color:#171717 !important; }
body.wg-chat .composer { width:100% !important; max-width:none !important; flex:0 0 auto !important; margin:0 !important; align-self:stretch !important; border:1px solid rgba(255,255,255,.15) !important; border-radius:22px !important; background:rgba(15,17,20,.9) !important; backdrop-filter:blur(18px) !important; }
body.wg-chat .composer-inner { width:100% !important; max-width:none !important; }

/* --- Agent 页：hero 是内容而非导航，栅格列不重叠 --- */
body.wg-page .agent-main { display:block !important; width:calc(100% - 48px) !important; max-width:1120px !important; margin:0 auto !important; padding:clamp(30px,5vh,64px) 0 56px !important; }
body.wg-page header.agent-hero { position:relative !important; inset:auto !important; transform:none !important; display:grid !important; grid-template-columns:minmax(0,1fr) minmax(190px,260px) !important; align-items:end !important; gap:28px !important; width:100% !important; height:auto !important; min-height:0 !important; margin:0 0 26px !important; padding:0 !important; border:0 !important; border-radius:0 !important; background:transparent !important; box-shadow:none !important; backdrop-filter:none !important; }
body.wg-page .agent-hero > div, body.wg-page .agent-grid > * { min-width:0 !important; margin:0 !important; position:relative !important; }
body.wg-page .agent-hero h1 { max-width:760px !important; margin:0 !important; font-size:clamp(38px,5vw,64px) !important; line-height:1.05 !important; overflow-wrap:anywhere !important; }
body.wg-page .agent-availability { position:relative !important; inset:auto !important; width:100% !important; min-width:0 !important; margin:0 !important; }
body.wg-page .agent-grid { display:grid !important; grid-template-columns:minmax(0,1.5fr) repeat(2,minmax(180px,1fr)) !important; align-items:stretch !important; gap:14px !important; }
body.wg-page .agent-card-wide { grid-row:span 2 !important; min-height:320px !important; }
body.wg-page .agent-facts { display:grid !important; grid-template-columns:repeat(3,minmax(0,1fr)) !important; gap:10px !important; }
body.wg-page .agent-facts > div { min-width:0 !important; overflow-wrap:anywhere !important; }
body.wg-page .agent-list-card { margin-top:14px !important; }
@media (max-width:1000px) { body.wg-page .agent-grid { grid-template-columns:repeat(2,minmax(0,1fr)) !important; } body.wg-page .agent-card-wide { grid-row:auto !important; grid-column:1/-1 !important; } }

/* --- 唯一移动端断点 --- */
@media (max-width:760px) {
  body.wg-page, body.wg-chat { padding-left:0 !important; }
  .wg-sidebar { inset:10px 10px auto !important; width:auto !important; height:58px !important; flex-direction:row !important; align-items:center !important; padding:8px !important; border-radius:22px !important; overflow:hidden !important; }
  .wg-sidebar-brand { flex:0 0 auto !important; border:0 !important; padding:0 7px !important; }
  .wg-sidebar-brand small { display:none !important; }
  .wg-sidebar-nav { flex:1 !important; min-width:0 !important; flex-direction:row !important; overflow-x:auto !important; padding:0 !important; gap:2px !important; }
  .wg-sidebar-nav a { flex:0 0 auto !important; min-height:40px !important; padding:0 9px !important; }
  .wg-sidebar-nav a span:last-child { display:none !important; }
  .wg-sidebar-foot { margin:0 !important; padding:0 !important; border:0 !important; }
  .wg-sidebar-token { width:40px !important; min-width:40px !important; padding:8px !important; font-size:0 !important; }
  .wg-sidebar-token:first-letter { font-size:15px !important; }
  body.wg-page > main, body.wg-chat > main { padding-top:82px !important; }
  body.wg-chat { overflow:auto !important; }
  body.wg-chat > .app { height:100dvh !important; padding:78px 12px 12px !important; }
  body.wg-chat .topbar { min-height:58px !important; padding:6px 8px !important; gap:8px !important; }
  body.wg-chat .topbar .tools { gap:4px !important; }
  body.wg-chat .topbar .tools button { min-height:32px !important; padding:6px 9px !important; font-size:11px !important; }
  body.wg-chat .chat { padding:14px 8px !important; border-radius:18px !important; }
  body.wg-chat .msg .body { max-width:84% !important; }
  body.wg-chat .msg .mini-avatar { width:32px !important; height:32px !important; flex-basis:32px !important; }
  body.wg-page .agent-main { width:calc(100% - 28px) !important; padding-top:78px !important; }
  body.wg-page header.agent-hero { grid-template-columns:1fr !important; gap:16px !important; }
  body.wg-page .agent-hero h1 { font-size:38px !important; }
  body.wg-page .agent-grid { grid-template-columns:1fr !important; }
  body.wg-page .agent-card-wide { grid-column:auto !important; }
  body.wg-page .agent-facts { grid-template-columns:1fr !important; }
}
`;

// 已无对应 DOM 的叠加层死规则（逐条精确匹配，必须恰好出现一次）
const DEAD = [
  'body.wg-page .wg-side { background: rgba(17,17,19,.88) !important; border-right-color: rgba(255,255,255,.1) !important; box-shadow: 4px 0 24px rgba(0,0,0,.16); backdrop-filter: blur(18px); }\n' +
  'body.wg-page .wg-brand-dot { background: #fff !important; color: #111 !important; }\n' +
  'body.wg-page .wg-nav a { border-radius: 999px !important; }\n' +
  'body.wg-page .wg-nav a.on { background: #fff !important; color: #111 !important; }\n' +
  'body.wg-page .wg-nav a:hover { background: rgba(255,255,255,.12) !important; }\n',
  'body.wg-page > .wg-side { z-index: 4; }\n',
  'body.wg-page .wg-side { background: rgba(10,10,12,.84) !important; }\n',
  'body.wg-page .wg-side {\n' +
  '  background:rgba(8,8,10,.86) !important; border-right:1px solid var(--border-soft) !important; backdrop-filter:blur(22px) !important;\n' +
  '}\n' +
  'body.wg-page .wg-side a { color:#858589 !important; border-radius:999px !important; margin:3px 10px !important; }\n' +
  'body.wg-page .wg-side a:hover { color:#fff !important; background:rgba(255,255,255,.08) !important; }\n' +
  'body.wg-page .wg-side a.active, body.wg-page .wg-side a[aria-current="page"] { color:#111 !important; background:#fff !important; }\n',
];

function count(hay, needle) {
  return hay.split(needle).length - 1;
}

function assert(ok, msg) {
  if (!ok) throw new Error('校验失败: ' + msg);
}

function braceDepth(css) {
  let depth = 0, quote = '', comment = false;
  for (let i = 0; i < css.length; i++) {
    if (comment) { if (css.slice(i, i + 2) === '*/') { comment = false; i++; } continue; }
    if (quote) { if (css[i] === '\\') i++; else if (css[i] === quote) quote = ''; continue; }
    if (css.slice(i, i + 2) === '/*') { comment = true; i++; continue; }
    if (css[i] === '"' || css[i] === "'") { quote = css[i]; continue; }
    if (css[i] === '{') depth++;
    if (css[i] === '}') depth--;
    assert(depth >= 0, '出现多余的右大括号 @' + i);
  }
  assert(depth === 0, '大括号未闭合，剩余 ' + depth);
}

const original = fs.readFileSync(cssPath, 'utf8');

// 已收敛过：只做校验，不重复写文件（可随时重跑做回归检查）
if (original.includes('现行布局层') && count(original, START) === 0) {
  braceDepth(original);
  const done = original.slice(original.lastIndexOf('/*', original.indexOf('现行布局层')));
  const doneCode = done.replace(/\/\*[\s\S]*?\*\//g, '');
  assert(!/\.wg-topbar/.test(doneCode), '现行层仍残留 .wg-topbar');
  assert(!/\.wg-side(?!bar)/.test(doneCode), '现行层仍残留 .wg-side');
  assert(!/padding-top:94px/.test(doneCode), '现行层仍残留聊天页 94px 顶部留白');
  assert(count(doneCode, 'padding-left:244px') === 1, '桌面侧栏留位规则必须只有一条');
  assert(count(doneCode, '@media (max-width:760px)') === 1, '移动端 760px 断点必须只有一个');
  console.log('已是收敛版本，仅校验：', original.split('\n').length, '行 /', Buffer.byteLength(original), 'bytes');
  console.log('校验通过：大括号平衡 / 无旧导航选择器 / 无 94px / 单一 760px 断点');
  return;
}

assert(count(original, START) === 1, '起始标记必须唯一（当前 ' + count(original, START) + ' 个）');

let head = original;
for (const rule of DEAD) {
  assert(count(head, rule) === 1, '待删死规则未唯一命中: ' + rule.slice(0, 70));
  head = head.replace(rule, '');
}

const cutAt = head.indexOf(START);
assert(cutAt > 0, '找不到布局层起点');
const result = head.slice(0, cutAt) + LAYER;

// 写入前的全套校验
braceDepth(result);
const layer = result.slice(result.indexOf('/* ================================================================\n   现行布局层'));
const layerCode = layer.replace(/\/\*[\s\S]*?\*\//g, ''); // 注释里的类名说明不算残留
assert(layer.length > 1000, '现行层过短，疑似替换失败');
assert(!/\.wg-topbar/.test(layerCode), '现行层仍残留 .wg-topbar');
assert(!/\.wg-side(?!bar)/.test(layerCode), '现行层仍残留 .wg-side');
assert(!/padding-top:94px/.test(layerCode), '现行层仍残留聊天页 94px 顶部留白');
assert(count(layerCode, 'padding-left:244px') === 1, '桌面侧栏留位规则必须只有一条');
assert(count(layerCode, 'position:fixed !important; inset:18px auto 18px 18px') === 1, '.wg-sidebar 桌面定位规则必须只有一条');
assert(count(layerCode, '@media (max-width:760px)') === 1, '移动端 760px 断点必须只有一个');
assert(/minmax\(0,1\.5fr\) repeat\(2,minmax\(180px,1fr\)\)/.test(layer), 'Agent 栅格最终值应为 180px');

fs.writeFileSync(bakPath, original, 'utf8');
fs.writeFileSync(cssPath, result, 'utf8');
console.log('备份:', bakPath);
console.log('原文件:', original.split('\n').length, '行 /', Buffer.byteLength(original), 'bytes');
console.log('新文件:', result.split('\n').length, '行 /', Buffer.byteLength(result), 'bytes');
console.log('删除死规则:', DEAD.length, '组；合并后的现行层:', LAYER.split('\n').length, '行');
console.log('校验通过：大括号平衡 / 无 .wg-topbar / 无 .wg-side / 无 94px / 单一 760px 断点');

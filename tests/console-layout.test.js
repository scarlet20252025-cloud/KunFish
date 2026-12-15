'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

test('根路由是总览，独立聊天页面仍由 /chat 映射', () => {
  const server = read('server.js');
  const index = read('web/index.html');
  const chat = read('web/chat.html');
  assert.match(server, /urlPath === '\/' \? 'index\.html' : urlPath === '\/chat' \? 'chat\.html'/);
  assert.match(index, /Runtime identity/);
  assert.doesNotMatch(index, /id="input"|id="sendBtn"/);
  assert.match(chat, /id="input"/);
  assert.match(chat, /id="send"/);
});


test('shared sidebar uses the supplied avatar image and exposes one navigation shell', () => {
  const nav = read('web/assets/whale-nav.js');
  assert.match(nav, /wg-sidebar-avatar[^>]+src="\/assets\/kun-avatar\.jpg"/);
  assert.match(nav, /var isChat = path === '\/chat'/);
  assert.ok(fs.existsSync(path.join(root, 'web/assets/kun-avatar.jpg')));
});

test('chat route uses the same identity image and keeps the chat app inside the sidebar content area', () => {
  const html = read('web/chat.html');
  const css = read('web/assets/whale.css');
  const app = read('web/assets/app.js');
  assert.match(html, /class="avatar" src="\/assets\/kun-avatar\.jpg"/);
  assert.match(app, /img\.src = '\/assets\/kun-avatar\.jpg'/);
  assert.match(css, /body\.wg-chat > \.app\s*\{[^}]*max-width:none[^}]*height:100dvh/s);
  assert.match(css, /body\.wg-chat \.chat\s*\{[^}]*width:100%[^}]*max-width:none/s);
  assert.match(css, /body\.wg-chat \.msg \.mini-avatar img\s*\{[^}]*object-fit:cover/s);
  assert.match(css, /body\.wg-chat \.topbar \.tools a\s*\{\s*display:none/s);
});

test('Agent hero is excluded from legacy header rules and its grid has non-overlapping responsive columns', () => {
  const css = read('web/assets/whale.css');
  assert.match(css, /header:not\(\.debug-header\):not\(\.agent-hero\)/);
  const hero = css.match(/body\.wg-page header\.agent-hero\s*\{([^}]*)\}/);
  assert.ok(hero, 'Agent hero override exists');
  assert.match(hero[1], /height:auto/);
  assert.match(hero[1], /grid-template-columns:minmax\(0,1fr\) minmax\(190px,260px\)/);
  const grid = css.match(/body\.wg-page \.agent-grid\s*\{([^}]*)\}/);
  assert.ok(grid, 'Agent grid override exists');
  assert.match(grid[1], /display:grid/);
  assert.match(grid[1], /minmax\(0,1\.5fr\) repeat\(2,minmax\(180px,1fr\)\)/);
  assert.match(css, /agent-card-wide\s*\{\s*grid-row:span 2/s);
  let depth = 0, quote = '', comment = false;
  for (let i = 0; i < css.length; i++) {
    if (comment) { if (css.slice(i, i + 2) === '*/') { comment = false; i++; } continue; }
    if (quote) { if (css[i] === '\\') i++; else if (css[i] === quote) quote = ''; continue; }
    if (css.slice(i, i + 2) === '/*') { comment = true; i++; continue; }
    if (css[i] === '"' || css[i] === "'") { quote = css[i]; continue; }
    if (css[i] === '{') depth++;
    if (css[i] === '}') depth--;
    assert.ok(depth >= 0, 'CSS closing brace must have a matching opening brace');
  }
  assert.equal(depth, 0, 'CSS blocks must be balanced');
  assert.match(css, /@media \(max-width:760px\)[\s\S]*?body\.wg-page \.agent-grid \{ grid-template-columns:1fr/s);
});

test('现行布局层是唯一真源：桌面一套、移动端一个断点，旧导航不再回潮', () => {
  const css = read('web/assets/whale.css');
  const markerAt = css.indexOf('现行布局层');
  assert.ok(markerAt > 0, '存在收敛后的现行布局层');
  const layer = css.slice(css.lastIndexOf('/*', markerAt));
  const code = layer.replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(code, /\.wg-topbar/, '废弃顶部导航不应回来');
  assert.doesNotMatch(code, /\.wg-side(?!bar)/, '废弃侧栏选择器不应回来');
  assert.doesNotMatch(code, /padding-top:94px/, '聊天页 94px 顶部留白不应回来');
  assert.equal((code.match(/padding-left:244px/g) || []).length, 1, '桌面侧栏留位只应有一条');
  assert.equal((code.match(/position:fixed !important; inset:18px auto 18px 18px/g) || []).length, 1, '.wg-sidebar 桌面定位只应有一条');
  assert.equal((code.match(/@media \(max-width:760px\)/g) || []).length, 1, '移动端断点只应有一个');
  assert.match(code, /wg-global-bg/, '全局视频背景必须保留');
  assert.match(code, /\.cat-grid/, '表情包分类网格必须保留');
  assert.match(code, /\.debug-header/, '调试页间距必须保留');
});

test('9 个控制台页面共用同一版公共静态资源缓存版本', () => {
  const pages = ['index.html', 'chat.html', 'logs.html', 'slang.html', 'sticker.html', 'agent.html', 'persona.html', 'advanced.html', 'debug.html'];
  const cssVers = new Set();
  const authVers = new Set();
  const navVers = new Set();
  const appVers = new Set();
  for (const p of pages) {
    const html = read('web/' + p);
    const css = html.match(/\/assets\/whale\.css\?v=([\d-]+)/);
    const auth = html.match(/\/assets\/whale-auth\.js\?v=([\d-]+)/);
    const nav = html.match(/\/assets\/whale-nav\.js\?v=([\d-]+)/);
    const app = html.match(/\/assets\/app\.js\?v=([\d-]+)/);
    assert.ok(css, p + ' 缺少带版本号的公共 CSS');
    assert.ok(auth, p + ' 缺少带版本号的认证脚本');
    assert.ok(nav, p + ' 缺少带版本号的导航脚本');
    assert.match(html, /<link[^>]+stylesheet[^>]+whale\.css/, p + ' 公共 CSS 必须是样式表链接');
    assert.doesNotMatch(html, /<link[^>]+whale-auth\.js/, p + ' 认证脚本不可当样式表链接');
    cssVers.add(css[1]);
    authVers.add(auth[1]);
    navVers.add(nav[1]);
    if (app) appVers.add(app[1]);
  }
  assert.equal(cssVers.size, 1, '公共 CSS 版本必须全局一致，否则浏览器吃旧缓存');
  assert.equal(authVers.size, 1, '认证脚本版本必须全局一致');
  assert.equal(navVers.size, 1, '导航脚本版本必须全局一致，否则新 CSS 配旧导航');
  const all = new Set([...cssVers, ...authVers, ...navVers, ...appVers]);
  assert.equal(all.size, 1, 'CSS / 认证 / 导航 / 应用脚本必须同为一份缓存版本');
});

test('布局选择器依赖导航脚本给 body 加 wg-chat / wg-page', () => {
  // HTML 源码里 body 没有这两个类，是 whale-nav.js 在 DOM 就绪后注入的；
  // 一旦这段逻辑被删，whale.css 现行层所有聊天/Agent 规则都不会命中。
  const nav = read('web/assets/whale-nav.js');
  assert.match(nav, /isChat\s*=\s*path\s*===\s*'\/chat'/, '必须区分聊天页与其它管理页');
  assert.match(nav, /classList\.add\(isChat\s*\?\s*'wg-chat'\s*:\s*'wg-page'\)/, '必须给 body 加布局类');
  assert.match(nav, /DOMContentLoaded/, '脚本在 head 中加载时必须等 DOM 就绪');
  assert.match(nav, /class="wg-sidebar"/, '必须注入侧栏 DOM');
  const css = read('web/assets/whale.css');
  assert.match(css, /body\.wg-chat\s*>\s*\.app\s*\{[^}]*width:100%\s*!important/, '聊天页容器必须铺满让位后的内容区');
  assert.match(css, /body\.wg-page\s+header\.agent-hero\s*\{[^}]*position:relative\s*!important/, 'Agent 标题必须回到流式布局');
});

test('外部字体/图标样式表不得阻塞首绘（切页黑屏）', () => {
  for (const p of ['chat.html', 'agent.html']) {
    const html = read('web/' + p);
    const links = html.match(/<link[^>]+rel="stylesheet"[^>]*>/g) || [];
    const external = links.filter((l) => /href="https?:\/\//.test(l));
    assert.ok(external.length >= 3, p + ' 应保留外部字体/图标资源');
    for (const l of external) {
      assert.match(l, /media="print"/, p + ' 外部样式表必须非阻塞加载: ' + l.slice(0, 90));
      assert.match(l, /onload=/, p + ' 外部样式表加载完需切回 media=all: ' + l.slice(0, 90));
    }
  }
});


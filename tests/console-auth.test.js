'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const pages = ['index.html', 'chat.html', 'advanced.html', 'debug.html', 'logs.html', 'persona.html', 'slang.html', 'sticker.html', 'agent.html'];
const auth = fs.readFileSync(path.join(root, 'web/assets/whale-auth.js'), 'utf8');
const nav = fs.readFileSync(path.join(root, 'web/assets/whale-nav.js'), 'utf8');

test('所有控制台页面先加载统一令牌闸，再构建导航和管理界面', () => {
  for (const name of pages) {
    const html = fs.readFileSync(path.join(root, 'web', name), 'utf8');
    const authAt = html.indexOf('/assets/whale-auth.js');
    const navAt = html.indexOf('/assets/whale-nav.js');
    assert.ok(authAt >= 0, `${name} 缺少统一令牌闸`);
    assert.ok(navAt > authAt, `${name} 必须在认证闸之后加载导航`);
    assert.doesNotMatch(html, /sessionStorage\.setItem\(['"]wgToken/ , `${name} 不得保留短期令牌写入脚本`);
  }
});

test('缺少令牌时显示阻断层并说明数据不会被误判为空', () => {
  assert.match(auth, /wg-auth-pending/);
  assert.match(auth, /需要访问令牌才能加载控制台/);
  assert.match(auth, /不代表人格、记忆或配置被清空/);
  assert.match(auth, /验证令牌并加载控制台/);
  assert.match(auth, /远程访问请粘贴当前令牌/);
});

test('所有管理 API 等待认证 promise，令牌不通过时不发起页面请求', () => {
  assert.match(auth, /function isProtectedApi\(input\)/);
  assert.match(auth, /url\.origin === location\.origin/);
  assert.match(auth, /return ready\.then\(function \(ok\)/);
  assert.match(auth, /控制台尚未通过令牌验证/);
  assert.match(auth, /fetchWithTimeout\('\/api\/config'/);
  assert.match(auth, /validate\(candidates\[i\]\)/);
  assert.match(nav, /function isManagedApi\(input\)/);
  assert.match(nav, /url\.origin === location\.origin/);
  assert.match(nav, /window\.__wgAuthReady\.then/);
});

test('令牌写入持久 localStorage 与十年期同源 Cookie，并支持清除', () => {
  assert.match(auth, /localStorage\.setItem\(KEY, value\)/);
  assert.match(auth, /Max-Age=' \+ COOKIE_MAX_AGE/);
  assert.match(auth, /COOKIE_MAX_AGE = 10 \* 365 \* 24 \* 60 \* 60/);
  assert.match(auth, /localStorage\.removeItem\(KEY\)/);
  assert.match(nav, /var store = window\.localStorage/);
  assert.match(nav, /Max-Age=315360000/);
});

test('认证会兼容读取旧版同源 Cookie 令牌', () => {
  assert.match(auth, /document\.cookie\.match/);
  assert.match(auth, /wgToken=\(\[\^;\]\+\)/);
  assert.match(auth, /decodeURIComponent\(cookie\[1\]\)/);
});

test('query token 在验证前保存并从地址栏移除，API 不接受 URL token 续传', () => {
  assert.match(auth, /url\.searchParams\.delete\('token'\)/);
  assert.match(auth, /history\.replaceState/);
  const queryBootstrap = auth.slice(auth.indexOf("initialQueryToken ="), auth.indexOf('window.__wgGetToken'));
  assert.doesNotMatch(queryBootstrap, /setToken\(initialQueryToken\)/);
  assert.match(nav, /query token 的清理和验证由 whale-auth\.js/);
  assert.doesNotMatch(nav, /searchParams\.get\('token'\)/);
  assert.doesNotMatch(auth, /searchParams\.set\(['"]token/);
});

test('自动取令牌失败后仍会显示明确认证界面，而非放行空白管理页', () => {
  assert.match(auth, /未读取到有效令牌，管理页面数据尚未加载/);
  assert.match(auth, /无法自动验证令牌/);
  assert.match(auth, /document\.documentElement\.classList\.add\('wg-auth-pending'\)/);
});

test('认证期间不隐藏页面骨架，避免整页导航时切页黑屏', () => {
  // 旧实现注入 html.wg-auth-pending body > :not(#wgAuthGate){visibility:hidden}，
  // 必须等 /api/auth/token + /api/config 串行返回才显示内容 → 每次切页先黑一片。
  assert.doesNotMatch(auth, /wg-auth-pending[^\n]*visibility\s*:\s*hidden/, '不得再用认证状态隐藏 body 内容');
  assert.match(auth, /#wgAuthGate\{position:fixed/, '验证失败时的阻断卡片仍保留');
  assert.match(auth, /return ready\.then\(function \(ok\)/, '/api/ 数据请求仍由认证 promise 门控');
});

test('认证请求有超时兜底，网络挂起时不会永久停在待认证状态', () => {
  assert.match(auth, /REQUEST_TIMEOUT_MS\s*=\s*\d+/, '必须有可配置的请求超时');
  assert.match(auth, /function fetchWithTimeout\(url, options\)/, '必须有超时包装');
  assert.match(auth, /controller\.abort\(\)/, '超时必须真的中断请求');
  assert.match(auth, /fetchWithTimeout\('\/api\/config'/, '令牌验证要走超时包装');
  assert.match(auth, /fetchWithTimeout\('\/api\/auth\/token'/, '自动取令牌要走超时包装');
});

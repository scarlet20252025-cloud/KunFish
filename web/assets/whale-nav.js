(function () {
  // 有效令牌跨浏览器重启保存；服务端更换令牌后，页面会重新要求验证。
  var DEFAULT_TOKEN = ''; // 不把真实令牌提交到仓库
  var store = window.localStorage;
  function getToken() {
    try {
      var current = store.getItem('wgToken') || '';
      if (current) return current;
      var legacy = window.sessionStorage && window.sessionStorage.getItem('wgToken');
      if (legacy) { store.setItem('wgToken', legacy); return legacy; }
    } catch (e) {}
    return '';
  }
  function setToken(value) {
    value = String(value || '').trim();
    try { if (value) store.setItem('wgToken', value); else store.removeItem('wgToken'); } catch (e) {}
    try { if (value) window.sessionStorage.setItem('wgToken', value); else window.sessionStorage.removeItem('wgToken'); } catch (e) {}
    var secure = location.protocol === 'https:' ? '; Secure' : '';
    if (value) document.cookie = 'wgToken=' + encodeURIComponent(value) + '; Path=/; Max-Age=315360000; SameSite=Strict' + secure;
    else document.cookie = 'wgToken=; Path=/; Max-Age=0; SameSite=Strict' + secure;
  }
  function normalizeToken(value) {
    var token = String(value || '').trim();
    if (token.charAt(0) === '{') { try { var parsed = JSON.parse(token); if (parsed && parsed.token) token = String(parsed.token).trim(); } catch (e) {} }
    if (/^token=/i.test(token)) token = token.slice(token.indexOf('=') + 1).trim();
    if ((token.charAt(0) === '"' && token.charAt(token.length - 1) === '"') || (token.charAt(0) === "'" && token.charAt(token.length - 1) === "'")) token = token.slice(1, -1).trim();
    return token;
  }
  function isManagedApi(input) {
    try {
      var url = new URL(input && input.url || input || '', location.href);
      return url.origin === location.origin && url.pathname.indexOf('/api/') === 0 && url.pathname !== '/api/auth/token';
    } catch (e) { return false; }
  }
  // persona/slang/sticker 页面也直接调用 fetch；统一在导航层补管理 API 令牌。
  // 图片等原生资源仍依赖 setToken 写入的同源 Cookie。
  try {
    var rawFetch = window.fetch.bind(window);
    window.fetch = function (url, opts) {
      opts = opts || {};
      var target = String(url || '');
      if (target.indexOf('/api/') >= 0 && target.indexOf('/api/auth/token') < 0) {
        var token = getToken();
        if (window.__wgAuthReady) {
          return window.__wgAuthReady.then(function (ok) {
            if (!ok) throw new Error('控制台尚未通过令牌验证');
            var headers = new Headers(opts.headers || {});
            if (token && !headers.has('x-bot-token')) headers.set('x-bot-token', token);
            opts.headers = headers;
            return rawFetch(url, opts);
          });
        }
        if (token) {
          var headers = new Headers(opts.headers || {});
          if (!headers.has('x-bot-token')) headers.set('x-bot-token', token);
          opts.headers = headers;
        }
      }
      return rawFetch(url, opts);
    };
  } catch (e) {}
  // query token 的清理和验证由 whale-auth.js 在本脚本之前完成。
  try { if (!getToken() && DEFAULT_TOKEN) setToken(DEFAULT_TOKEN); } catch (e) {}

  var items = [
    ['/', '\u2302', '\u603B\u89C8'],
    ['/chat', '\uD83D\uDCAC', '\u804A\u5929'],
    ['/logs', '\uD83D\uDCDC', '\u65E5\u5FD7'],
    ['/slang', '\uD83D\uDCDA', '\u6897\u5E93'],
    ['/sticker', '\uD83C\uDFA8', '\u8868\u60C5'],
    ['/agent', '\u2726', 'Agent'],
    ['/persona', '\uD83C\uDFAD', '\u4EBA\u683C'],
    ['/advanced', '\u2699\uFE0F', '\u9AD8\u7EA7'],
    ['/debug', '\uD83D\uDEE0', '\u8C03\u8BD5']
  ];
  var path = location.pathname.replace(/\/+$/, '') || '/';
  if (path === '/index.html') path = '/';
  var isChat = path === '/chat';
  function injectGlobalBackground() {
    if (document.querySelector('.wg-global-bg') || document.querySelector('.bg-video')) return;
    var wrap = document.createElement('div');
    wrap.className = 'wg-global-bg';
    wrap.setAttribute('aria-hidden', 'true');
    wrap.innerHTML = '<video class="wg-global-video" autoplay muted loop playsinline><source src="https://motionsites.org/assets/prompt-media/f1862a9c64d125907d30.mp4" type="video/mp4"></video>';
    document.body.insertBefore(wrap, document.body.firstChild);
  }
  function build() {
    injectGlobalBackground();
    var nav = items.map(function (it) {
      var on = it[0] === path ? ' class="on"' : '';
      return '<a href="' + it[0] + '"' + on + '><span class="wg-nav-ico">' + it[1] + '</span><span>' + it[2] + '</span></a>';
    }).join('');
    var html = '<aside class="wg-sidebar" aria-label="控制台导航">' +
        '<a class="wg-sidebar-brand" href="/"><img class="wg-sidebar-avatar" src="/assets/kun-avatar.jpg" alt="鲲鲲头像"><span><strong>鲲鲲</strong><small>KunFish v3.9</small></span></a>' +
        '<nav class="wg-sidebar-nav">' + nav + '</nav>' +
        '<div class="wg-sidebar-foot"><button class="wg-sidebar-token" id="wgTok" type="button">🔑 令牌</button></div>' +
      '</aside>';
    document.body.insertAdjacentHTML('afterbegin', html);
    document.body.classList.add(isChat ? 'wg-chat' : 'wg-page');
    var b = document.getElementById('wgTok');
    if (b) b.onclick = async function () {
      var cur = getToken() || '';
      var raw = prompt('\u8BBF\u95EE\u4EE4\u724C\uFF08\u8BF7\u7C98\u8D34\u4EE4\u724C\u672C\u8EAB\u6216 /api/auth/token \u7684 JSON\uFF09', cur);
      if (raw === null) return;
      var candidate = normalizeToken(raw);
      if (!candidate) { setToken(''); alert('\u4EE4\u724C\u5DF2\u6E05\u9664'); return; }
      setToken(candidate);
      b.disabled = true;
      try {
        var response = await fetch('/api/status', { cache: 'no-store', headers: { 'x-bot-token': candidate } });
        if (!response.ok) throw new Error(response.status === 403 ? '\u4EE4\u724C\u65E0\u6548\u6216\u670D\u52A1\u5668\u62D2\u7EDD\u4E86\u8BBF\u95EE' : 'HTTP ' + response.status);
        var data = await response.json();
        if (!data || !data.ok) throw new Error(data && data.error || '\u670D\u52A1\u5668\u672A\u786E\u8BA4\u4EE4\u724C');
        alert('\u4EE4\u724C\u5DF2\u9A8C\u8BC1\u5E76\u4FDD\u5B58\uFF0C\u9875\u9762\u5C06\u5237\u65B0');
        location.reload();
      } catch (error) {
        setToken(cur);
        alert('\u4EE4\u724C\u9A8C\u8BC1\u5931\u8D25\uFF1A' + (error && error.message ? error.message : '\u8BF7\u68C0\u67E5\u4EE4\u724C\u548C\u670D\u52A1\u5730\u5740'));
      } finally { b.disabled = false; }
    };
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', build);
  else build();
})();

(function () {
  'use strict';

  var KEY = 'wgToken';
  var COOKIE_MAX_AGE = 10 * 365 * 24 * 60 * 60;
  var initialQueryToken = '';
  var resolving;
  var ready = new Promise(function (resolve) { resolving = resolve; });
  var rawFetch = window.fetch.bind(window);

  function token() {
    try {
      var stored = localStorage.getItem(KEY) || sessionStorage.getItem(KEY) || '';
      if (stored) return stored;
    } catch (e) { try { var session = sessionStorage.getItem(KEY); if (session) return session; } catch (_) {} }
    try {
      var cookie = document.cookie.match(/(?:^|;\s*)wgToken=([^;]+)/);
      return cookie ? decodeURIComponent(cookie[1]) : '';
    } catch (e) { return ''; }
  }

  function setToken(value) {
    value = String(value || '').trim();
    try { if (value) localStorage.setItem(KEY, value); else localStorage.removeItem(KEY); } catch (e) {}
    try { if (value) sessionStorage.setItem(KEY, value); else sessionStorage.removeItem(KEY); } catch (e) {}
    var secure = location.protocol === 'https:' ? '; Secure' : '';
    if (value) document.cookie = 'wgToken=' + encodeURIComponent(value) + '; Path=/; Max-Age=' + COOKIE_MAX_AGE + '; SameSite=Strict' + secure;
    else document.cookie = 'wgToken=; Path=/; Max-Age=0; SameSite=Strict' + secure;
    return value;
  }

  function isProtectedApi(input) {
    try {
      var url = new URL(input && input.url || input || '', location.href);
      return url.origin === location.origin && url.pathname.indexOf('/api/') === 0 && url.pathname !== '/api/auth/token';
    } catch (e) { return false; }
  }

  try {
    var url = new URL(location.href);
    initialQueryToken = url.searchParams.get('token') || '';
    if (initialQueryToken) {
      url.searchParams.delete('token');
      history.replaceState(null, document.title, url.pathname + url.search + url.hash);
    }
  } catch (e) {}

  window.__wgGetToken = token;
  window.__wgSetToken = setToken;
  window.__wgAuthReady = ready;

  // 认证只在后台门控 /api/ 请求，不再隐藏页面骨架。
  // 旧实现把 body 的全部直接子元素设成 visibility:hidden，必须等
  // /api/auth/token + /api/config 两个串行请求返回才显示；整页导航时
  // 每次切页都先出现一片纯黑底（用户反馈的「切页黑屏」）。
  // 静态骨架本身不含敏感数据，真正的数据请求仍由下面的 fetch 门控守住；
  // 令牌失效时 showGate() 仍会盖出明确的验证卡片。
  var REQUEST_TIMEOUT_MS = 3500;
  function fetchWithTimeout(url, options) {
    var controller = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = 0;
    var opts = options || {};
    if (controller) {
      opts = Object.assign({}, opts, { signal: controller.signal });
      timer = setTimeout(function () { controller.abort(); }, REQUEST_TIMEOUT_MS);
    }
    return rawFetch(url, opts).then(function (response) {
      if (timer) clearTimeout(timer);
      return response;
    }, function (error) {
      if (timer) clearTimeout(timer);
      throw error;
    });
  }

  document.documentElement.classList.add('wg-auth-pending');
  var style = document.createElement('style');
  style.textContent = [
    '#wgAuthGate{position:fixed;inset:0;z-index:2147483000;display:grid;place-items:center;padding:20px;background:rgba(3,10,18,.96);color:#e8f5ff;font:15px/1.6 system-ui,"Microsoft YaHei",sans-serif}',
    '#wgAuthGate *{box-sizing:border-box}',
    '#wgAuthGate .wg-auth-card{width:min(520px,100%);padding:24px;border:1px solid #31516a;border-radius:16px;background:#101c29;box-shadow:0 20px 80px #0009}',
    '#wgAuthGate h1{margin:0 0 8px;font-size:21px}',
    '#wgAuthGate p{color:#b7c9d9;margin:8px 0 14px}',
    '#wgAuthGate textarea{display:block;width:100%;min-height:76px;padding:10px;border-radius:8px;border:1px solid #476078;background:#07111c;color:#fff;font:14px monospace;resize:vertical}',
    '#wgAuthGate button{margin-top:12px;padding:9px 16px;border:0;border-radius:8px;background:#51dfcf;color:#06211f;font-weight:700;cursor:pointer}',
    '#wgAuthGate .wg-auth-error{min-height:24px;color:#ffadad}',
    '#wgAuthGate .wg-auth-help{font-size:12px;color:#91a7ba}'
  ].join('');
  (document.head || document.documentElement).appendChild(style);

  function validate(candidate) {
    var headers = {};
    if (candidate) headers['x-bot-token'] = candidate;
    return fetchWithTimeout('/api/config', { method: 'GET', cache: 'no-store', headers: headers })
      .then(function (response) {
        if (!response.ok) return { ok: false, status: response.status };
        return response.json().then(function (data) { return { ok: Boolean(data && data.ok), status: response.status }; });
      });
  }

  function showGate(message) {
    return new Promise(function (resolve) {
      function render() {
        if (document.getElementById('wgAuthGate')) return;
        var gate = document.createElement('div');
        gate.id = 'wgAuthGate';
        gate.innerHTML = '<section class="wg-auth-card" role="dialog" aria-modal="true" aria-labelledby="wgAuthTitle">' +
          '<h1 id="wgAuthTitle">需要访问令牌才能加载控制台</h1>' +
          '<p>尚未验证令牌，因此控制台数据还没有读取。这不代表人格、记忆或配置被清空。请先粘贴访问令牌再继续。</p>' +
          '<form id="wgAuthForm"><label for="wgAuthInput">访问令牌</label><textarea id="wgAuthInput" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="粘贴令牌本身，或 /api/auth/token 返回的 JSON"></textarea>' +
          '<div class="wg-auth-error" id="wgAuthError" role="alert"></div><button id="wgAuthSubmit" type="submit">验证令牌并加载控制台</button></form>' +
          '<div class="wg-auth-help">本机地址会尝试自动读取；远程访问请从本机安全渠道复制令牌。令牌只保存在此浏览器。</div></section>';
        document.body.insertBefore(gate, document.body.firstChild);
        var input = document.getElementById('wgAuthInput');
        var error = document.getElementById('wgAuthError');
        var submit = document.getElementById('wgAuthSubmit');
        if (token()) input.value = token();
        error.textContent = message || '';
        input.focus();
        document.getElementById('wgAuthForm').addEventListener('submit', function (event) {
          event.preventDefault();
          var candidate = input.value.trim();
          if (candidate.charAt(0) === '{') {
            try { var parsed = JSON.parse(candidate); if (parsed && parsed.token) candidate = String(parsed.token).trim(); } catch (e) {}
          }
          if (/^token=/i.test(candidate)) candidate = candidate.slice(candidate.indexOf('=') + 1).trim();
          candidate = candidate.replace(/^(["'])(.*)\1$/, '$2').trim();
          if (!candidate) { error.textContent = '请粘贴访问令牌。'; return; }
          submit.disabled = true;
          error.textContent = '正在验证…';
          validate(candidate).then(function (result) {
            if (!result.ok) throw new Error(result.status === 403 ? '令牌无效或已被服务器更换，请确认复制的是当前令牌。' : '服务端暂时无法验证（HTTP ' + result.status + '）。');
            setToken(candidate);
            gate.remove();
            document.documentElement.classList.remove('wg-auth-pending');
            resolve(true);
          }).catch(function (err) {
            error.textContent = err && err.message ? err.message : '验证失败，请检查服务连接后重试。';
            submit.disabled = false;
          });
        });
      }
      if (document.body) render();
      else document.addEventListener('DOMContentLoaded', render, { once: true });
    });
  }

  function finish(ok) {
    if (ok) document.documentElement.classList.remove('wg-auth-pending');
    resolving(Boolean(ok));
  }

  async function initialize() {
    var saved = token();
    var auto = '';
    try {
      var response = await fetchWithTimeout('/api/auth/token', { method: 'GET', cache: 'no-store' });
      if (response.ok) {
        var data = await response.json();
        auto = data && data.ok ? String(data.token || '').trim() : '';
        if (auto === 'change-me-wechat') auto = '';
      }
    } catch (e) {}
    var candidates = [];
    if (initialQueryToken) candidates.push(initialQueryToken);
    if (saved && candidates.indexOf(saved) < 0) candidates.push(saved);
    if (auto && candidates.indexOf(auto) < 0) candidates.push(auto);
    if (!candidates.length) candidates.push('');
    for (var i = 0; i < candidates.length; i += 1) {
      try {
        var result = await validate(candidates[i]);
        if (result.ok) {
          if (candidates[i]) setToken(candidates[i]);
          finish(true);
          return;
        }
      } catch (e) {}
    }
    showGate(saved ? '已保存的令牌无法通过验证，请重新粘贴当前令牌。' : '未读取到有效令牌，管理页面数据尚未加载。')
      .then(function () { finish(true); });
  }

  var previousFetch = window.fetch.bind(window);
  window.fetch = function (input, init) {
    var target = String(input && input.url || input || '');
    if (isProtectedApi(input)) {
      return ready.then(function (ok) {
        if (!ok) throw new Error('控制台尚未通过令牌验证');
        var options = init || {};
        var headers = new Headers(options.headers || (input && input.headers) || {});
        var current = token();
        if (current && !headers.has('x-bot-token')) headers.set('x-bot-token', current);
        options = Object.assign({}, options, { headers: headers });
        return previousFetch(input, options);
      });
    }
    return previousFetch(input, init);
  };

  // Older pages had a second token link. Keep it functional, but validate and persist it consistently.
  document.addEventListener('click', function (event) {
    var button = event.target && event.target.closest && event.target.closest('#tokBtn');
    if (!button) return;
    event.preventDefault();
    var candidate = window.prompt('访问令牌（本机页面会自动获取；远程访问请粘贴当前令牌）', token());
    if (candidate === null) return;
    candidate = String(candidate).trim();
    if (!candidate) { setToken(''); window.alert('令牌已清除'); return; }
    validate(candidate).then(function (result) {
      if (!result.ok) throw new Error('令牌无效或服务器暂时无法验证');
      setToken(candidate);
      window.alert('令牌已验证并长期保存在此浏览器');
      window.location.reload();
    }).catch(function (err) { window.alert('令牌验证失败：' + (err && err.message || '请稍后重试')); });
  });

  initialize().catch(function () {
    showGate('无法自动验证令牌。请粘贴访问令牌；若服务未启动，请先确认服务地址可访问。')
      .then(function () { finish(true); });
  });
})();

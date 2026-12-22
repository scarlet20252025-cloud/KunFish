'use strict';

/**
 * DeepSeek 客户端（兼容 OpenAI 的 /chat/completions 协议）。
 * 只用 Node 内置模块，支持流式与非流式，失败时抛带「鲸鱼娘口吻」提示的 LlmError。
 */
const http = require('node:http');
const https = require('node:https');
const crypto = require('node:crypto');
const net = require('node:net');
const tls = require('node:tls');
const { execFileSync } = require('node:child_process');
const { URL } = require('node:url');
const fs = require('node:fs');
const path = require('node:path');
const { resolveRuntime, maskKey } = require('./config');

/* ── 空回复取证 ─────────────────────────────────────────────────────────
 * 上游 200 但 content 为空时，光看日志只知道「empty」，不知道是推理吃光预算、
 * 内容审核、还是中转站抖动。这里把请求形状和原始响应落一行 JSON，便于事后定位。
 * 只在空回复时写，正常路径零开销；写盘失败绝不影响主流程。
 */
const EMPTY_DEBUG_PATH = path.join(__dirname, '..', 'data', 'llm-empty-debug.jsonl');

function dumpEmptyResponse(payload, raw, where) {
  try {
    const p = payload || {};
    const msgs = Array.isArray(p.messages) ? p.messages : [];
    let chars = 0;
    let parts = 0;
    for (const m of msgs) {
      if (typeof m.content === 'string') chars += m.content.length;
      else if (Array.isArray(m.content)) parts += m.content.length;
    }
    const rec = {
      at: new Date().toISOString(),
      where,
      model: p.model,
      stream: Boolean(p.stream),
      max_tokens: p.max_tokens,
      temperature: p.temperature,
      msgCount: msgs.length,
      promptChars: chars,
      contentParts: parts,
      rawHead: String(raw || '').slice(0, 2000),
    };
    fs.appendFileSync(EMPTY_DEBUG_PATH, JSON.stringify(rec) + '\n');
  } catch { /* ignore */ }
}

/* ── 代理支持 ────────────────────────────────────────────────────────────
 * 这台机器的 DNS 走 mihomo 的 fake-ip（198.18.x.x），直连 TLS 会被中断：
 *   ECONNRESET ... before secure TLS connection was established
 * 而系统代理（127.0.0.1:7897）是通的。node 原生 https 不读系统代理，
 * 所以这里自己实现 CONNECT 隧道。
 * 取代理的顺序：env(HTTPS_PROXY/ALL_PROXY) → 系统注册表 → 无。
 */
let _proxyCache = { at: 0, value: null };

function resolveProxy() {
  const now = Date.now();
  if (now - _proxyCache.at < 60000) return _proxyCache.value;
  const fromEnv = process.env.HTTPS_PROXY || process.env.https_proxy
    || process.env.ALL_PROXY || process.env.all_proxy || '';
  if (fromEnv) {
    _proxyCache = { at: now, value: fromEnv };
    return fromEnv;
  }
  try {
    const out = execFileSync('reg', [
      'query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings',
    ], { encoding: 'utf8', windowsHide: true, timeout: 3000 });
    const enabled = /ProxyEnable\s+REG_DWORD\s+0x1/i.test(out);
    const m = out.match(/ProxyServer\s+REG_SZ\s+([^\r\n]+)/i);
    if (enabled && m) {
      let v = m[1].trim();
      // "http=..;https=.." 这种取 https 段
      if (v.includes('=')) {
        const parts = Object.fromEntries(v.split(';').map((x) => x.split('=')).filter((x) => x.length === 2));
        v = parts.https || parts.http || '';
      }
      if (!/^https?:\/\//i.test(v)) v = 'http://' + v;
      _proxyCache = { at: now, value: v };
      return v;
    }
  } catch { /* ignore */ }
  // 兜底：本机 mihomo 默认端口。注册表读不到时（计划任务环境 PATH 精简）仍能走通
  for (const fallback of ['http://127.0.0.1:7897', 'http://127.0.0.1:7890']) {
    try {
      const [h, prt] = fallback.replace(/^http:\/\//, '').split(':');
      const ok = require('node:child_process').execFileSync('powershell', [
        '-NoProfile', '-Command',
        '(Test-NetConnection -ComputerName ' + h + ' -Port ' + prt + ' -InformationLevel Quiet -WarningAction SilentlyContinue) -eq $true',
      ], { encoding: 'utf8', windowsHide: true, timeout: 4000 }).trim() === 'True';
      if (ok) {
        _proxyCache = { at: now, value: fallback };
        return fallback;
      }
    } catch { /* ignore */ }
  }
  _proxyCache = { at: now, value: null };
  return null;
}

/**
 * 通过本地代理建立到 host:port 的 CONNECT 隧道 + TLS，返回已握手的 socket。
 * 走这条路的原因见文件顶部 resolveProxy 的注释。实测（proxy-test2.js A 组）：
 *   http.request(CONNECT) + tls.connect({socket, servername}) -> TLSv1.3 OK
 * 而包成 https.Agent 子类会在 Agent 内部被重握手，必须这样手动做。
 */
function openTunnel(host, port, proxy, log) {
  return new Promise((resolve, reject) => {
    const headers = { Host: host + ':' + port };
    if (proxy.auth) headers['Proxy-Authorization'] = proxy.auth;
    const connReq = http.request({
      host: proxy.host,
      port: proxy.port,
      method: 'CONNECT',
      path: host + ':' + port,
      headers,
      timeout: 15000,
      // 必须 agent:false：默认 globalAgent 是 keepAlive，会复用上一次的坏连接
      agent: false,
    });
    connReq.once('connect', (res, socket) => {
      if (res.statusCode !== 200) {
        socket.destroy();
        reject(new Error('代理 CONNECT 失败 HTTP ' + res.statusCode));
        return;
      }
      if (log) log('CONNECT OK ' + res.statusCode + ' -> ' + host + ':' + port);
      const secure = tls.connect({
        socket,
        servername: host,
        rejectUnauthorized: false,
      }, () => {
        if (log) log('TLS OK ' + secure.getProtocol() + ' -> ' + host);
        resolve(secure);
      });
      secure.once('error', (e) => {
        if (log) log('TLS FAIL ' + (e.code || '') + ' ' + e.message);
        reject(e);
      });
    });
    connReq.once('timeout', () => connReq.destroy(new Error('代理 CONNECT 超时')));
    connReq.once('error', reject);
    connReq.end();
  });
}

function parseProxy(raw) {
  if (!raw) return null;
  try {
    const u = new URL(/^[a-z]+:\/\//i.test(raw) ? raw : 'http://' + raw);
    const auth = u.username
      ? 'Basic ' + Buffer.from(u.username + ':' + (u.password || '')).toString('base64')
      : '';
    return { host: u.hostname, port: Number(u.port) || 7890, auth };
  } catch {
    return null;
  }
}

const FRIENDLY = {
  nokey: '等下 我这边还没配好',
  401: '等下 我这边出问题了',
  402: '额度没了 晚点再说',
  403: '这边进不去 你等我一下',
  429: '被催太急了 等会儿再说',
  404: '这个我这边用不了',
  // 兜底文案一律不怪对方：不说「没听清」「再说一遍」，
  // 那等于把线路问题推给对方，连着刷几次很容易把人惹毛。
  network: '网抖了一下 等我',
  timeout: '卡了一下 等我会儿',
  empty: '我这边卡住了 稍等',
  default: '卡了一下 等会儿',
};

/* ── 不稳定中转站的连接韧性 ────────────────────────────────────────────
 * 第三方中转站（gpt / opencode 等）不稳时，最常见的故障不是 HTTP 5xx，而是：
 * 连接被重置、请求超时、HTTP 200 但 content 为空、JSON 被截断、流提前 [DONE]。
 * 旧实现只把 network/timeout/429/5xx 判成可重试，上面这些真实形态全部
 * retryable=false，第一次失败就把「刚走神了 再说一遍」发给用户 —— 这就是
 * 用户看到的「重试不到十秒就输出超时回复」。这里统一判成瞬时错误，交给
 * 带总时间预算的退避循环，只有在预算/次数用尽后才允许输出兜底文案。
 */
const TRANSIENT_CODES = new Set([
  'network', 'timeout', 'empty', 'bad_json', 'bad_response', 'degenerate',
  'upstream_unavailable', 'stream_empty',
]);
/* 空回复（200 但 message 没正文）是「立刻就知道结果」的失败：
 * 一次请求 3~6 秒，退避再等 16/30 秒纯属让人干等。
 * 11-15 01:07 那次 95 秒里，有 64 秒花在退避上。这里给空回复单独用短阶梯，
 * 总退避压到 ~7.5 秒，仍然把 6 次机会跑满（不破坏「别几秒就放弃」的契约）。
 */
const EMPTY_RETRY_DELAYS = [500, 800, 1200, 2000, 3000];
const EMPTY_RETRY_BUDGET_MS = 30000;

const TRANSIENT_DETAIL_RE = /ECONNRESET|ECONNREFUSED|EPIPE|ETIMEDOUT|EAI_AGAIN|ENOTFOUND|socket hang up|TLS|reset|premature close|network|timeout|timed out|upstream|Bad Gateway|Service Unavailable|service temporarily|invalid json/i;

/** 判断这个错误值不值得再等一次；配置/密钥/模型名错误不重试，重试也没用。 */
function isTransientError(err) {
  if (!err) return false;
  if (!(err instanceof LlmError)) return true; // 未分类的原生异常按网络抖动处理
  if (['aborted', 'nokey', 'bad_url', 'bad_payload', 'too_large'].includes(err.code)) return false;
  if (err.retryable) return true;
  const status = Number(err.status || 0);
  // 400/401/402/403/404/422 等是配置、密钥、额度或模型名问题，重试只会白等。
  if (status >= 400 && status < 500 && status !== 408 && status !== 425 && status !== 429) return false;
  if (status === 408 || status === 425 || status === 429 || status >= 500) return true;
  if (TRANSIENT_CODES.has(err.code)) return true;
  return TRANSIENT_DETAIL_RE.test(String(err.detail || err.message || ''));
}

class LlmError extends Error {
  constructor(userMessage, { code = 'unknown', status = 0, retryable = false, detail = '' } = {}) {
    super(detail || userMessage);
    this.name = 'LlmError';
    this.userMessage = userMessage || FRIENDLY.default;
    this.code = code;
    this.status = status;
    this.retryable = retryable;
  }
}

function friendlyForStatus(status, detail = '') {
  if (status === 401) return /(api\s*key|unauthorized|认证|钥匙|密钥)/i.test(String(detail || '')) ? '钥匙好像不对 等下我这边没配上' : FRIENDLY[401];
  if (status === 402) return FRIENDLY[402];
  if (status === 403) return FRIENDLY[403];
  if (status === 429) return FRIENDLY[429];
  // 404 多半是模型名不在这个账号的可用列表里（千问的 qwen-max-latest / qwen3-max 就是这种）
  if (status === 404 && /model/i.test(String(detail || ''))) return FRIENDLY[404];
  if (status >= 500) return FRIENDLY.default;
  return FRIENDLY.default;
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    const done = (err) => {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', abort);
      if (err) reject(err); else resolve();
    };
    const abort = () => done(new LlmError('aborted', { code: 'aborted' }));
    const timer = setTimeout(() => done(), ms);
    if (signal) {
      if (signal.aborted) abort();
      else signal.addEventListener('abort', abort, { once: true });
    }
  });
}

/**
 * 判断这段回复是不是「跑飞」了 —— 也就是用户看到的「聊久了乱说话」。
 *
 * 根因是采样参数（frequency/presence penalty + 高温度）逼模型避开常用词，
 * 它就开始硬凑生僻搭配：语法还是中文，语义却散了，而且越说越长、几乎不带标点。
 * 这里只做「事后识别」，命中就用保守参数重试一次，别把坏文本发出去。
 */
const SENTENCE_PUNCT = /[，。！？!?；;、…~～\n]/;

function looksDegenerate(text) {
  const s = String(text || '').trim();
  if (s.length < 80) return false;
  const punct = (s.match(new RegExp(SENTENCE_PUNCT, 'g')) || []).length;
  // 正常中文大概每 10~25 个字一个标点；90 字以上一个标点都没有，基本是凑字
  if (s.length >= 90 && punct === 0) return true;
  if (s.length > 140 && punct / s.length < 0.008) return true;
  // 同一段 6 字片段反复出现（复读）
  const seen = new Map();
  for (let i = 0; i + 6 <= s.length; i += 1) {
    const g = s.slice(i, i + 6);
    const n = (seen.get(g) || 0) + 1;
    if (n >= 4) return true;
    seen.set(g, n);
  }
  return false;
}

/** 撞上 max_tokens 被截断时，退到最后一个完整句子，别把半句话发出去 */
function cutToSentence(text) {
  const s = String(text || '').trim();
  if (s.length <= 40) return s;
  const marks = [...s.matchAll(/[。！？!?…~～]/g)];
  const limit = Math.floor(s.length * 0.6);
  const last = marks.filter((m) => m.index >= limit).pop();
  return last ? s.slice(0, last.index + 1) : s;
}

function parseSseLines(bufferText) {
  const events = [];
  const chunks = bufferText.split(/\r?\n\r?\n/);
  for (const chunk of chunks) {
    if (!chunk.trim()) continue;
    const dataLines = [];
    for (const line of chunk.split(/\r?\n/)) {
      if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
    }
    if (!dataLines.length) continue;
    events.push(dataLines.join('\n'));
  }
  return events;
}

class DeepSeekClient {
  constructor({ config, logger }) {
    this.config = config;
    this.logger = logger;
    // OpenCode Go 要求客户端自报身份 + 一个稳定的会话号（用于路由和 prompt 缓存）。
    // 同一进程内保持不变，等于「这一个对话」的 session。
    this.sessionId = 'whale-girl-' + crypto.randomBytes(12).toString('hex');
    this.reload();
  }

  /** 设置面板保存后调用，立即生效，无需重启 */
  reload() {
    const rt = resolveRuntime(this.config);
    this.runtime = rt;
    this.provider = rt.provider;
    this.providerLabel = rt.providerLabel;
    this.apiKey = rt.apiKey;
    this.model = rt.model;
    this.baseUrl = rt.baseUrl;
    this.temperature = rt.temperature;
    this.mock = rt.mock;
    this.needsKey = rt.needsKey;
    const ds = this.config.deepseek || {};
    this.frequencyPenalty = Number(ds.frequencyPenalty) || 0;
    this.presencePenalty = Number(ds.presencePenalty) || 0;
    this.maxTokens = ds.maxTokens || 700;
    this.timeoutMs = ds.timeoutMs || 45000;
    const configuredRetryDelays = Array.isArray(ds.retryDelaysMs) ? ds.retryDelaysMs : null;
    // 不再 slice(0,3)：以前只留 3 段退避，第 4 次失败就直接放弃，总时长被悄悄砍短。
    this.retryDelaysMs = configuredRetryDelays && configuredRetryDelays.length
      ? configuredRetryDelays.map((n) => Math.max(0, Number(n) || 0))
      : [2000, 4000, 8000, 16000, 30000];
    // 微信桥接 /api/chat 的 HTTP timeout=120s：预算必须留出余量，否则后端还在退避，
    // 桥接已经先超时并把超时文案发出去了。默认 90s / 最多 6 次尝试。
    this.retryBudgetMs = Math.max(1000, Math.min(110000, Number(ds.retryBudgetMs) || 90000));
    this.retryMaxAttempts = Math.max(1, Math.min(12, Math.floor(Number(ds.retryMaxAttempts) || 6)));
    this.retryJitter = Math.max(0, Math.min(0.5, Number(ds.retryJitter ?? 0.2) || 0));
    return this;
  }

  /** 按「已耗时 + 剩余预算」算下一次退避；返回 0 表示预算已用尽，不再重试。 */
  nextRetryDelay(attempt, startedAt) {
    // 现场可能有实例没走 reload()（测试、探针、半初始化），这里统一兜底，
    // 不能因为 retryDelaysMs 是 undefined 就抛 TypeError 把重试链炸掉。
    const budget = Math.max(1000, Number(this.retryBudgetMs) || 90000);
    const remaining = budget - (Date.now() - startedAt);
    if (remaining <= 0) return 0;
    const delays = (Array.isArray(this.retryDelaysMs) && this.retryDelaysMs.length)
      ? this.retryDelaysMs
      : [2000, 4000, 8000, 16000, 30000];
    const base = delays[Math.min(attempt, delays.length - 1)] ?? 30000;
    const jitterRatio = Number.isFinite(this.retryJitter) ? this.retryJitter : 0;
    const jitter = Math.round(base * jitterRatio * (Math.random() * 2 - 1));
    return Math.max(0, Math.min(base + jitter, remaining));
  }

  /**
   * 统一的「再试一次」闸门：不可重试的错误立刻抛；预算或次数用尽才允许把
   * 兜底文案交出去。signal 仍然贯穿退避等待，用户断开连接时立即停止。
   */
  async _retryOrThrow(llmErr, { attempt, startedAt, label, signal }) {
    if (!isTransientError(llmErr)) throw llmErr;
    const elapsed = Date.now() - startedAt;
    const maxAttempts = Math.max(1, Math.floor(Number(this.retryMaxAttempts) || 6));
    const baseBudget = Math.max(1000, Number(this.retryBudgetMs) || 90000);
    if (attempt + 1 >= maxAttempts) {
      this.logger && this.logger.warn(`[retry] ${label} 已尝试 ${attempt + 1}/${maxAttempts} 次（${elapsed}ms），停止重试：${llmErr.code}`);
      throw llmErr;
    }
    const isEmpty = llmErr.code === 'empty';
    const budgetMs = isEmpty ? Math.min(baseBudget, EMPTY_RETRY_BUDGET_MS) : baseBudget;
    const delay = isEmpty
      ? (elapsed >= budgetMs ? 0 : EMPTY_RETRY_DELAYS[Math.min(attempt, EMPTY_RETRY_DELAYS.length - 1)])
      : this.nextRetryDelay(attempt, startedAt);
    if (delay <= 0) {
      // 把「已经试了几次」写清楚：只写「预算用尽」会让人以为一次都没重试。
      const need = isEmpty ? 0 : Math.max(1000, Number(this.timeoutMs) || 35000);
      const extra = (!isEmpty && need && Date.now() - startedAt + need > budgetMs)
        ? `；剩余预算不够再等一次完整请求（约 ${need}ms）`
        : '';
      this.logger && this.logger.warn(
        `[retry] ${label} 已尝试 ${attempt + 1}/${maxAttempts} 次，预算 ${budgetMs}ms 用尽（${elapsed}ms）${extra}，停止重试：${llmErr.code}`
      );
      throw llmErr;
    }
    this.logger && this.logger.warn(
      `[retry] ${label} 第 ${attempt + 1} 次失败（${llmErr.code}），已用 ${elapsed}ms / 预算 ${budgetMs}ms，${delay}ms 后重试：${String(llmErr.detail || llmErr.message || '').slice(0, 160)}`
    );
    await sleep(delay, signal);
  }

  get isMock() {
    // 本地模型（Ollama 等）不需要 Key；需要 Key 的服务没填 Key 就走演示模式
    return this.mock || (this.needsKey && !this.apiKey);
  }

  /**
   * Key 失效时自动切到另一个存过 Key 的服务商（比如智谱免费档），
   * 免得主人正在聊天时，她只会重复「钥匙不对」。
   */
  switchFallback() {
    try {
      const { loadSettings, saveSettings, PROVIDERS } = require('./config');
      const saved = loadSettings(this.config).keys || {};
      const current = String(this.provider || '');
      const order = ['zhipu', 'deepseek', 'qwen', 'siliconflow'];
      for (const name of order) {
        if (name === current) continue;
        const key = saved[name];
        if (!key) continue;
        const preset = PROVIDERS[name];
        if (!preset) continue;
        saveSettings(this.config, { provider: name, baseUrl: preset.baseUrl, model: preset.model, mock: false, apiKey: key });
        this.reload();
        this.logger && this.logger.warn(`[llm] ${current} 的 Key 失效，自动切到备用：${this.providerLabel}`);
        return { from: current, to: this.provider, label: this.providerLabel };
      }
    } catch (err) {
      this.logger && this.logger.warn('[llm] 切换备用服务商失败：' + err.message);
    }
    return null;
  }

  endpoint() {
    const base = String(this.baseUrl || '').trim().replace(/\/+$/, '');
    if (/\/chat\/completions$/.test(base)) return base;
    return base + '/chat/completions';
  }

  /**
   * 备用路径：本地服务（Ollama / LM Studio / vLLM / llama.cpp）的 OpenAI 兼容接口一般挂在
   * `/v1/chat/completions`。用户照着文档只填 `http://127.0.0.1:11434`（没有 /v1）时，
   * 主路径会打到不存在的 `/chat/completions` 上拿到 404 —— 这里给出另一条路，404 时再试一次。
   * 只在本地 / 内网地址上这么做：云端 404 一般是模型名不对，换路径没有意义。
   */
  altEndpoint() {
    if (!this.runtime || !this.runtime.isLocal) return '';
    const ep = this.endpoint();
    if (/\/v1\/chat\/completions$/.test(ep)) return ep.replace(/\/v1\/chat\/completions$/, '/chat/completions');
    if (/\/chat\/completions$/.test(ep)) return ep.replace(/\/chat\/completions$/, '/v1/chat/completions');
    return '';
  }

  describe() {
    return {
      mock: this.isMock,
      provider: this.provider,
      providerLabel: this.providerLabel,
      needsKey: this.needsKey,
      model: this.model,
      baseUrl: this.baseUrl,
      keyMasked: maskKey(this.apiKey),
      temperature: this.temperature,
    };
  }

  buildPayload({ system, turns = [], stream = false, maxTokens, safe = false, disableThinking = false }) {
    const messages = [];
    if (system) messages.push({ role: 'system', content: system });
    for (const t of turns) {
      if (!t || !t.content) continue;
      const role = t.role === 'assistant' ? 'assistant' : t.role === 'system' ? 'system' : 'user';
      messages.push({ role, content: t.content });
    }
    const payload = {
      model: this.model,
      messages,
      stream,
      temperature: (() => {
        // safe = 刚才那条跑飞了，这次用更稳的参数再要一遍
        let t = safe ? Math.min(0.7, Number(this.temperature) || 0.7) : Math.max(0, Math.min(2, Number(this.temperature) || 0.95));
        // 智谱 GLM 的 temperature 只接受 0~1
        if (this.provider === 'zhipu') t = Math.min(t, 0.99);
        return t;
      })(),
      max_tokens: (() => {
        const configured = Number(this.maxTokens) || 700;
        const explicit = Number(maxTokens) || 0;
        const detailed = /【回答长度按任务决定】/.test(String(system || ''));
        const ceiling = detailed ? 6000 : configured;
        if (!safe) {
          // 普通闲聊沿用配置；明确的长答请求给足生成预算，但小探针仍按调用方要求。
          const want = explicit || configured;
          return Math.min(Math.max(want, detailed ? 4096 : 0), ceiling);
        }
        // 跑飞重试也别把认真长答压回 2000 token。
        // 唯一例外是调用方明确要更大预算（推理模型把 token 全花在思考上、正文空着回来时，
        // complete() 会把预算翻倍再试），那种请求照给。
        const floor = detailed ? 4096 : 2000;
        const cap = detailed ? 6000 : 8000;
        return Math.min(Math.max(explicit || 0, floor), cap);
      })(),
    };
    // 惩罚项会逼模型避开常用词，是「乱说话」的元凶之一；跑飞重试时一律不带
    if (!safe && this.frequencyPenalty) payload.frequency_penalty = this.frequencyPenalty;
    if (!safe && this.presencePenalty) payload.presence_penalty = this.presencePenalty;
    // 2026-12-22：deepseek-v4.1-flash-1214 默认先输出 reasoning_content。辅助小调用
    // （搜索路由 160 token、发送前自检、连接测试 32 token）不关思考时预算全被思考吃光，
    // 正文空着回来（实测 160/160 → 路由判 failed →「@鲲鲲 上网搜」都不搜）。只在调用方
    // 明确要求且模型/端点支持时关闭，正常回复保持默认思考行为。
    if (disableThinking && (/deepseek/i.test(String(this.model || '')) || /aliyuncs|token-plan/i.test(String(this.baseUrl || '')))) {
      payload.enable_thinking = false;
    }
    return payload;
  }

  /** 真发一次 POST；调用方决定要不要换路径重来 */
  async _post(url, { body, headers, signal }) {
    const isHttps = url.protocol === 'https:';
    const isLocalHost = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)/.test(url.hostname);
    const dbg = (msg) => {
      try {
        require('node:fs').appendFileSync('D:/whale-girl/data/proxy-debug.log',
          new Date().toISOString() + ' ' + msg + '\n');
      } catch { /* ignore */ }
    };

    // 2026-11-03 改：hosts 已把域名钉到真实 IP，直连可通，默认不再走代理。
    // 之前的版本无条件走 127.0.0.1:7897 隧道，一旦代理节点挂掉，
    // 所有 LLM 请求都会 502 → 回复变成「信号被洋流卷走了」。
    // 只有 config.proxy.enabled === true 时才启用代理隧道。
    let tunnel = null;
    let pxInfo = 'direct';
    const _proxyOn = Boolean(this.config && this.config.proxy && this.config.proxy.enabled);
    if (isHttps && !isLocalHost && _proxyOn) {
      const px = parseProxy(resolveProxy());
      if (px) {
        pxInfo = 'proxy ' + px.host + ':' + px.port;
        try {
          tunnel = await openTunnel(url.hostname, Number(url.port) || 443, px, dbg);
        } catch (e) {
          dbg('openTunnel FAIL ' + (e.code || '') + ' ' + e.message + ' via ' + pxInfo);
        }
      }
    }
    dbg('POST ' + url.hostname + ' via ' + pxInfo + (tunnel ? ' [tunnel]' : ''));

    const mod = url.protocol === 'http:' ? http : https;
    return new Promise((resolve, reject) => {
      const reqOpts = {
        protocol: url.protocol,
        hostname: url.hostname,
        port: url.port || (url.protocol === 'http:' ? 80 : 443),
        path: url.pathname + url.search,
        method: 'POST',
        headers,
        agent: false,
      };
      if (tunnel) reqOpts.createConnection = () => tunnel;
      const req = mod.request(reqOpts, (res) => resolve({ req, res }));
      req.setTimeout(this.timeoutMs, () => {
        req.destroy(new LlmError(FRIENDLY.timeout, { code: 'timeout', retryable: true, detail: 'request timeout' }));
      });
      req.on('error', (err) => {
        if (err instanceof LlmError) return reject(err);
        const localHint =
          this.runtime && this.runtime.isLocal
            ? '连不上本地模型…Ollama 启动了吗？（命令行运行 ollama serve）'
            : FRIENDLY.network;
        reject(
          new LlmError(localHint, {
            code: 'network',
            retryable: true,
            detail: `${err.code || ''} ${err.message}`.trim(),
          })
        );
      });
      if (signal) {
        const abort = () => req.destroy(new LlmError('aborted', { code: 'aborted' }));
        if (signal.aborted) abort();
        else signal.addEventListener('abort', abort, { once: true });
        req.once('close', () => signal.removeEventListener('abort', abort));
      }
      req.end(body);
    });
  }

  async _open(payload, { signal, stream } = {}) {
    if (this.isMock) throw new LlmError(FRIENDLY.nokey, { code: 'nokey' });
    let url;
    try {
      url = new URL(this.endpoint());
    } catch {
      throw new LlmError(FRIENDLY.default, { code: 'bad_url', detail: 'invalid baseUrl: ' + this.baseUrl });
    }
    const body = JSON.stringify(payload);
    const headers = {
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(body),
      Accept: stream ? 'text/event-stream' : 'application/json',
    };
    // 本地模型（Ollama / LM Studio 等）通常不需要 Key，别带空的 Authorization
    if (this.apiKey) headers.Authorization = `Bearer ${this.apiKey}`;
    // OpenCode Go（opencode.ai）拒收不带会话头的请求：
    //   HTTP 400 "Request is missing x-opencode-session and cannot be routed efficiently"
    // 文档也要求客户端用自家 User-Agent 而不是通用 SDK 名。
    if (/(^|\.)opencode\.ai$/i.test(url.hostname)) {
      headers['x-opencode-session'] = this.sessionId;
      headers['User-Agent'] = 'whale-girl/3.54';
    }
    const first = await this._post(url, { body, headers, signal });
    if (first.res.statusCode !== 404) return first;
    // 404 且是本地服务：多半是 /v1 少了或多了（Ollama 根地址），换另一条路径再试一次
    const alt = this.altEndpoint();
    if (!alt) return first;
    let altUrl;
    try {
      altUrl = new URL(alt);
    } catch {
      return first;
    }
    try { first.res.resume(); } catch { /* ignore */ }
    this.logger && this.logger.debug(`本地服务 404（${url.pathname}），换 ${altUrl.pathname} 再试一次`);
    return this._post(altUrl, { body, headers, signal });
  }

  async _readAll(res, { signal } = {}) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      const finish = (err, value) => {
        if (signal) signal.removeEventListener('abort', abort);
        if (err) reject(err); else resolve(value);
      };
      const abort = () => {
        finish(new LlmError('aborted', { code: 'aborted' }));
        res.destroy();
      };
      res.on('data', (c) => {
        chunks.push(c);
        if (chunks.reduce((n, b) => n + b.length, 0) > 1024 * 1024) {
          finish(new LlmError(FRIENDLY.default, { code: 'too_large', detail: 'response too large' }));
          res.destroy();
        }
      });
      res.on('end', () => finish(null, Buffer.concat(chunks).toString('utf8')));
      res.on('error', (err) =>
        finish(new LlmError(FRIENDLY.network, { code: 'network', detail: 'response error: ' + err.message, retryable: true }))
      );
      res.on('aborted', () => finish(new LlmError(FRIENDLY.network, { code: 'network', retryable: true })));
      if (signal) {
        if (signal.aborted) abort();
        else signal.addEventListener('abort', abort, { once: true });
      }
    });
  }

  async _errorFrom(res, opts = {}) {
    let text = '';
    try {
      text = await this._readAll(res, opts);
    } catch {
      /* ignore */
    }
    let detail = text;
    try {
      const j = JSON.parse(text);
      detail = j.error?.message || j.message || text;
    } catch {
      /* ignore */
    }
    return new LlmError(friendlyForStatus(res.statusCode, detail), {
      code: 'http_' + res.statusCode,
      status: res.statusCode,
      detail: `HTTP ${res.statusCode}: ${String(detail).slice(0, 300)}`,
      retryable: res.statusCode === 429 || res.statusCode >= 500,
    });
  }

  /** 非流式多模态请求：复用聊天客户端的同一配置、代理和连接处理。 */
  async completeMessages(messages, { maxTokens = 1600, temperature = 0.1, signal } = {}) {
    if (!Array.isArray(messages) || !messages.length) throw new LlmError('没有要发送的模型消息', { code: 'bad_payload' });
    const payload = {
      model: this.model,
      messages,
      stream: false,
      temperature: Math.max(0, Math.min(2, Number(temperature) || 0.1)),
      max_tokens: Math.max(1, Math.min(8192, Number(maxTokens) || 1600)),
    };
    let lastErr = null;
    const startedAt = Date.now();
    // 显式兜底：有些调用方（测试/探针）直接构造实例或绕过 reload()，
    // 以前 this.retryMaxAttempts 是 undefined 时循环一次都不跑，直接抛 empty。
    const maxAttempts = Math.max(1, Math.floor(Number(this.retryMaxAttempts) || 6));
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        if (signal && signal.aborted) throw new LlmError('aborted', { code: 'aborted' });
        const { res } = await this._open(payload, { stream: false, signal });
        if (res.statusCode !== 200) throw await this._errorFrom(res, { signal });
        const raw = await this._readAll(res, { signal });
        let data;
        try { data = JSON.parse(raw); } catch { throw new LlmError(FRIENDLY.default, { code: 'bad_response', detail: 'invalid JSON response' }); }
        const text = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
        const result = String(text || '').trim();
        // 中转站 200 空内容是典型抖动，交给 _retryOrThrow 判定，不再一次就放弃。
        if (!result) {
          dumpEmptyResponse(payload, raw, 'completeMessages');
          throw new LlmError(FRIENDLY.empty, { code: 'empty', retryable: true });
        }
        return result;
      } catch (err) {
        if (signal && signal.aborted) throw new LlmError('aborted', { code: 'aborted' });
        const llmErr = err instanceof LlmError
          ? err
          : new LlmError(FRIENDLY.network, { code: 'network', retryable: true, detail: String(err && err.message || err) });
        lastErr = llmErr;
        await this._retryOrThrow(llmErr, { attempt, startedAt, label: '多模态请求', signal });
      }
    }
    throw lastErr || new LlmError(FRIENDLY.default, { code: 'vision_failed' });
  }

  /** 非流式，返回完整文本 */
  async complete({ system, turns, maxTokens, signal, disableThinking = false }) {
    let lastErr = null;
    let budgetBump = 0; // 推理把 token 吃光导致空回复时，下一次把预算翻倍
    const startedAt = Date.now();
    // 显式兜底：有些调用方（测试/探针）直接构造实例或绕过 reload()，
    // 以前 this.retryMaxAttempts 是 undefined 时循环一次都不跑，直接抛 empty。
    const maxAttempts = Math.max(1, Math.floor(Number(this.retryMaxAttempts) || 6));
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      // 第一次用用户配的参数；发现跑飞或撞长度上限后，用更稳的参数再要一遍。
      // 所有瞬时故障（连接抖动 + 200 空内容/坏 JSON）共用同一份重试预算，
      // 预算或次数用尽之后才允许把兜底文案交给上层。
      const safe = attempt > 0;
      try {
        if (signal && signal.aborted) throw new LlmError('aborted', { code: 'aborted' });
        const payload = this.buildPayload({
          system, turns, stream: false,
          maxTokens: budgetBump || maxTokens,
          safe,
          disableThinking,
        });
        const { res } = await this._open(payload, { stream: false, signal });
        if (res.statusCode !== 200) throw await this._errorFrom(res, { signal });
        const raw = await this._readAll(res, { signal });
        let json;
        try {
          json = JSON.parse(raw);
        } catch {
          throw new LlmError(FRIENDLY.empty, { code: 'bad_json', detail: 'invalid json: ' + raw.slice(0, 200) });
        }
        const choice = (json && json.choices && json.choices[0]) || {};
        const text = String((choice.message && choice.message.content) || '').trim();
        // 中转站 200 空内容 / JSON 截断都是连接不稳的表现，交给统一重试闸门。
        if (!text) {
          dumpEmptyResponse(payload, raw, 'complete');
          // 推理模型可能把整份 max_tokens 花在思考上，正文一个字不剩。
          // 这种空回复不是抖动，翻倍预算再试才有意义。
          const used = Number(json && json.usage && json.usage.completion_tokens) || 0;
          const budget = Number(payload.max_tokens) || 0;
          if (choice.finish_reason === 'length' && budget && used >= budget * 0.9) {
            budgetBump = Math.min(8000, budget * 2);
            this.logger && this.logger.warn(
              `空回复疑似思考吃光预算（${used}/${budget} token），下次重试放宽到 ${budgetBump}`
            );
          }
          throw new LlmError(FRIENDLY.empty, { code: 'empty', retryable: true });
        }
        const truncated = choice.finish_reason === 'length';
        const degenerate = looksDegenerate(text);
        if (degenerate && !safe) {
          this.logger && this.logger.warn(`回复疑似跑飞（凑字/没标点）（${text.length} 字），换保守参数重试一次`);
          throw new LlmError(FRIENDLY.default, { code: 'degenerate', retryable: true, detail: 'degenerate output' });
        }
        if (truncated && this.logger) {
          this.logger.warn(`回复达到单次生成预算（${text.length} 字）；保留已生成内容，不按短回复截断`);
        }
        this.logger &&
          this.logger.debug(
            `DeepSeek 完成：${payload.messages.length} 条消息，输出 ${text.length} 字${safe ? '（保守参数）' : ''}`
          );
        return text;
      } catch (err) {
        if (signal && signal.aborted) throw new LlmError('aborted', { code: 'aborted' });
        lastErr = err;
        const llmErr = err instanceof LlmError
          ? err
          : new LlmError(FRIENDLY.network, { code: 'network', retryable: true, detail: String(err && err.message || err) });
        await this._retryOrThrow(llmErr, { attempt, startedAt, label: '回复生成', signal });
      }
    }
    if (lastErr) throw lastErr;
    throw new LlmError(FRIENDLY.empty, { code: 'empty' });
  }

  /** Probe this client instance only; settings UI constructs a temporary instance so production stays untouched. */
  async probe() {
    const started = Date.now();
    const base = {
      provider: this.provider,
      providerLabel: this.providerLabel,
      model: this.model,
      baseUrl: this.baseUrl,
      ms: 0,
    };
    if (this.isMock) {
      return { ...base, ok: false, ms: Date.now() - started, message: FRIENDLY.nokey };
    }
    // 连接测试是设置页上的即时反馈，不该跟着生产重试预算等满 90 秒。
    // 设置页用的是临时实例（生产客户端不受影响），这里临时收窄并在结束时恢复。
    // 关键：单次超时必须小于总预算，否则一次请求就把预算吃光，
    // 页面上看起来就是「点一次测试、等半分钟、然后直接超时」。
    const savedBudget = this.retryBudgetMs;
    const savedAttempts = this.retryMaxAttempts;
    const savedTimeout = this.timeoutMs;
    this.timeoutMs = Math.min(savedTimeout, 6000);
    this.retryBudgetMs = Math.min(savedBudget, 15000);
    this.retryMaxAttempts = Math.min(savedAttempts, 2);
    try {
      const sample = await this.complete({
        system: '你是连接测试助手。',
        turns: [{ role: 'user', content: '只回复两个字：咕噜' }],
        maxTokens: 32,
        disableThinking: true,
      });
      return { ...base, ok: true, ms: Date.now() - started, sample: String(sample).slice(0, 60) };
    } catch (err) {
      const message =
        err instanceof LlmError ? err.userMessage : '呜…连接测试失败：' + (err && err.message ? err.message : String(err));
      // 把原始错误也带出来，方便判断是额度、Key 还是网络
      const detail = (err && (err.detail || err.message)) || '';
      return { ...base, ok: false, ms: Date.now() - started, message, detail: String(detail).slice(0, 300) };
    } finally {
      this.retryBudgetMs = savedBudget;
      this.retryMaxAttempts = savedAttempts;
      this.timeoutMs = savedTimeout;
    }
  }

  /**
   * 流式，异步生成器，每次 yield 一段新增文本。
   */
  async *stream({ system, turns, signal }) {
    const payload = this.buildPayload({ system, turns, stream: true });
    const { req, res } = await this._open(payload, { signal, stream: true });
    if (res.statusCode !== 200) throw await this._errorFrom(res);
    res.setEncoding('utf8');
    let buffer = '';
    let sent = 0;
    try {
      for await (const chunk of res) {
        buffer += chunk;
        const events = parseSseLines(buffer);
        if (!events.length) continue;
        // 保留最后一个不完整片段
        const lastBreak = Math.max(buffer.lastIndexOf('\n\n'), buffer.lastIndexOf('\r\n\r\n'));
        buffer = lastBreak >= 0 ? buffer.slice(lastBreak).replace(/^\r?\n\r?\n/, '') : buffer;
        for (const data of events) {
          if (data === '[DONE]') {
            this.logger && this.logger.debug(`DeepSeek 流式结束：${sent} 字`);
            return;
          }
          let json;
          try {
            json = JSON.parse(data);
          } catch {
            continue;
          }
          if (json?.error) {
            throw new LlmError(FRIENDLY.default, { code: 'stream_error', detail: String(json.error.message || '') });
          }
          const delta = json?.choices?.[0]?.delta;
          const piece = delta?.content;
          if (piece) {
            sent += piece.length;
            yield piece;
          }
        }
      }
    } catch (err) {
      if (err instanceof LlmError) throw err;
      if (signal && signal.aborted) return;
      throw new LlmError(FRIENDLY.network, { code: 'network', detail: 'stream error: ' + (err && err.message) });
    } finally {
      try { req.destroy(); } catch { /* ignore */ }
      try { res.destroy(); } catch { /* ignore */ }
    }
    if (!sent) throw new LlmError(FRIENDLY.empty, { code: 'empty' });
  }
}

module.exports = { DeepSeekClient, LlmError, FRIENDLY, parseSseLines, friendlyForStatus, looksDegenerate, cutToSentence, isTransientError };

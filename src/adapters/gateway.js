'use strict';

/**
 * 通用 HTTP 网关适配器：把微信/抖音中转服务发来的 JSON 变成统一消息，
 * 再把鲸鲸的回复 POST 回中转服务。
 *
 * 收消息：POST /webhook/{platform}  （协议见 docs/GATEWAY.md）
 * 发消息：POST {gateway.outboundUrl}  JSON:
 *   { platform, chat_id, chat_type, text, bubbles, reply_to, bot }
 */
const http = require('node:http');
const https = require('node:https');
const { URL } = require('node:url');

const PLATFORMS = ['wechat', 'douyin'];

function firstDefined(obj, keys) {
  for (const k of keys) {
    const v = obj?.[k];
    if (v !== undefined && v !== null && v !== '') return v;
  }
  return undefined;
}

function toBool(v) {
  return v === true || v === 1 || v === '1' || v === 'true' || v === 'yes';
}

const INBOUND_IMAGE_MAX_COUNT = 6;
const INBOUND_IMAGE_MAX_BASE64 = 6 * 1024 * 1024;

const IMAGE_DESC_MARK = '图里是：';
const IMAGE_DESC_KEEP = 40;

/**
 * 收消息日志的折叠：图片转写（OCR）动辄几百上千字，全塞进日志会把日志刷爆，
 * 也让人看不出这轮到底聊了什么。这里只保留「是什么 / 多少字」。
 * 正文本身的处理不受影响，模型仍然拿到完整转写。
 */
function shrinkForLog(text) {
  const s = String(text ?? '');
  const at = s.indexOf(IMAGE_DESC_MARK);
  if (at < 0) return s;
  const head = s.slice(0, at + IMAGE_DESC_MARK.length);
  const rest = s.slice(at + IMAGE_DESC_MARK.length);
  const close = rest.lastIndexOf('）');
  if (close < 0) return s;
  const body = rest.slice(0, close);
  const tail = rest.slice(close);
  if (body.trim().length <= IMAGE_DESC_KEEP) return s;
  return `${head}〔转写 ${body.trim().length} 字，日志已省略〕${tail}`;
}
const INBOUND_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

/**
 * 把上游传来的图片规范成 [{mime, base64}]。
 * 只接受 data URL 或 {mime, base64} 两种写法，非法/超大项直接丢弃，
 * 避免桥接侧一次失误把几 MB 的脏数据带进模型上下文。
 */
function normalizeInboundImages(value) {
  const list = Array.isArray(value) ? value : value ? [value] : [];
  const out = [];
  for (const item of list) {
    if (out.length >= INBOUND_IMAGE_MAX_COUNT) break;
    let mime = '';
    let base64 = '';
    if (typeof item === 'string') {
      const m = /^data:(image\/[a-z0-9.+-]+);base64,([\s\S]+)$/i.exec(item.trim());
      if (!m) continue;
      mime = m[1];
      base64 = m[2];
    } else if (item && typeof item === 'object') {
      mime = String(item.mime || item.type || '').toLowerCase();
      base64 = String(item.base64 || item.data || '');
      if (!mime && /^data:/i.test(base64)) {
        const m = /^data:(image\/[a-z0-9.+-]+);base64,/i.exec(base64);
        if (m) mime = m[1];
      }
    }
    base64 = base64.replace(/^data:[^,]*,/, '').replace(/\s+/g, '');
    if (!base64 || base64.length > INBOUND_IMAGE_MAX_BASE64) continue;
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64.slice(0, 256))) continue;
    if (mime === 'image/jpg') mime = 'image/jpeg';
    if (!INBOUND_IMAGE_MIMES.has(mime)) continue;
    out.push({ mime, base64 });
  }
  return out;
}

/** 从网关发来的任意 JSON 里提取统一消息 */
function normalizeInbound(payload, platform) {
  const root = payload && typeof payload === 'object' ? payload : {};
  const body = root.data && typeof root.data === 'object' && !Array.isArray(root.data) ? { ...root, ...root.data } : root;
  const rawChatId = firstDefined(body, ['chat_id', 'chatId', 'room_id', 'roomId', 'conversation_id', 'group_id', 'from_chat_id', 'session_id']);
  const explicitType = String(firstDefined(body, ['chat_type', 'chatType', 'type']) || '').toLowerCase();
  const hasRoom = Boolean(firstDefined(body, ['room_id', 'roomId', 'group_id', 'groupName', 'group_name']));
  const isGroup = explicitType === 'group' || explicitType === '群' || toBool(firstDefined(body, ['is_group', 'isGroup', 'from_group'])) || hasRoom;
  const text =
    firstDefined(body, ['text', 'content', 'message', 'msg', 'body', 'payload', 'text_content']) ?? '';
  const atMe = toBool(firstDefined(body, ['at_me', 'atMe', 'is_at', 'isAt', 'at', 'mentioned', 'addressed']));
  const replyToBot = toBool(firstDefined(body, ['reply_to_bot', 'replyToBot', 'quote_from_bot', 'is_reply_to_bot']));
  const replyToName = firstDefined(body, ['reply_to_name', 'replyToName', 'quote_sender_name', 'quoted_sender_name']);
  const replyToUserId = firstDefined(body, ['reply_to_user_id', 'replyToUserId', 'quote_sender_id', 'quoted_sender_id']);
  const mentions = firstDefined(body, ['mentioned_names', 'mentionedNames', 'mention_names', 'mentions']);
  const noReply = toBool(firstDefined(body, ['no_reply', 'noReply']));

  return {
    platform,
    chatId: String(rawChatId ?? firstDefined(body, ['sender_id', 'user_id', 'from', 'sender']) ?? 'unknown'),
    chatType: isGroup ? 'group' : 'private',
    senderId: String(firstDefined(body, ['sender_id', 'user_id', 'userId', 'sender', 'from', 'wxid', 'author_id']) ?? 'unknown'),
    senderName: String(firstDefined(body, ['nickname', 'sender_name', 'senderName', 'user_name', 'userName', 'name', 'display_name', 'from_name']) ?? '群友'),
    text: typeof text === 'string' ? text : JSON.stringify(text),
    atMe,
    replyToBot,
    replyToName: String(replyToName || ''),
    replyToUserId: String(replyToUserId || ''),
    mentionedNames: Array.isArray(mentions) ? mentions : [],
    msgId: String(firstDefined(body, ['msg_id', 'msgId', 'message_id', 'messageId', 'id']) ?? ''),
    chatTitle: String(firstDefined(body, ['chat_title', 'chatTitle', 'room_name', 'roomName', 'group_name', 'groupName', 'title']) ?? ''),
    // 图片直传：桥接把原始图片一起带上来，主模型就能自己看，不再先转写成文字。
    images: normalizeInboundImages(firstDefined(body, ['images', 'image_list', 'imageList', 'image'])),
    noReply,
  };
}

function postJson(urlString, payload, headers = {}, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    let url;
    try {
      url = new URL(urlString);
    } catch {
      return reject(new Error('outboundUrl 不是合法地址：' + urlString));
    }
    const mod = url.protocol === 'http:' ? http : https;
    const body = JSON.stringify(payload);
    const req = mod.request(
      {
        hostname: url.hostname,
        port: url.port || (url.protocol === 'http:' ? 80 : 443),
        path: url.pathname + url.search,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body),
          ...headers,
        },
        timeout: timeoutMs,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, body: text.slice(0, 500) });
        });
      }
    );
    req.on('timeout', () => req.destroy(new Error('发送超时')));
    req.on('error', reject);
    req.end(body);
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const FRAGMENT_WINDOW_MS = 380;
const FRAGMENT_MAX_WAIT_MS = 720;
const FRAGMENT_MAX_COUNT = 8;

class Gateway {
  constructor({ platform, options = {}, bot, logger }) {
    this.platform = platform;
    this.options = {
      enabled: true,
      inboundToken: '',
      outboundUrl: '',
      outboundHeaders: {},
      sendBubbles: false,
      ...options,
    };
    this.bot = bot;
    this.logger = logger;
    this.stats = { received: 0, replied: 0, sent: 0, failed: 0, lastMessageAt: 0, lastError: '' };
    this.fragmentBuffers = new Map();
    // 本地桥接的存活信息：桥接每 20 秒来一次心跳，网页据此显示「桥接在线 / 离线」
    this.bridge = {
      lastSeen: 0, lastSeenAt: 0, uia: null, rest: false, listener: null, ffmpeg: null, instanceId: '', heartbeatSeq: 0,
      // 多账号：桥接当前用的是哪个号、窗口认没认出来
      account: '', accountNick: '', accountOk: null, accountWhy: '', accountGuard: true,
    };
  }

  /** 桥接心跳：带 UIA / ffmpeg 状态，方便在网页上一眼看出「能不能发出去」 */
  heartbeat(info = {}) {
    const now = Date.now();
    const suppliedInstance = String(info.instance_id || '');
    const suppliedSeq = Number(info.heartbeat_seq);
    // New bridge sends an instance id plus a monotonic sequence; older bridges stay compatible.
    const strict = Boolean(suppliedInstance) && Number.isSafeInteger(suppliedSeq) && suppliedSeq >= 1;
    const instanceId = strict ? suppliedInstance : (this.bridge.instanceId || '');
    const sequence = strict ? suppliedSeq : Number(this.bridge.heartbeatSeq || 0) + 1;
    const sameInstance = Boolean(instanceId && instanceId === this.bridge.instanceId);
    if (strict && sameInstance && sequence <= Number(this.bridge.heartbeatSeq || 0)) {
      return { ok: true, online: true, stale: true, serverTime: now };
    }
    this.bridge = {
      lastSeen: now,
      lastSeenAt: now,
      uia: typeof info.uia === 'boolean' ? info.uia : (sameInstance ? this.bridge.uia : null),
      rest: typeof info.rest === 'boolean' ? info.rest : (sameInstance ? this.bridge.rest : false),
      listener: typeof info.listener === 'boolean' ? info.listener : (sameInstance ? this.bridge.listener : null),
      ffmpeg: typeof info.ffmpeg === 'boolean' ? info.ffmpeg : (sameInstance ? this.bridge.ffmpeg : null),
      account: String(info.account || (sameInstance ? this.bridge.account : '')),
      accountNick: String(info.account_nick || (sameInstance ? this.bridge.accountNick : '')),
      accountOk: typeof info.account_ok === 'boolean' ? info.account_ok : null,
      accountWhy: String(info.account_why || ''),
      accountGuard: typeof info.account_guard === 'boolean' ? info.account_guard : (sameInstance ? this.bridge.accountGuard : false),
      instanceId,
      heartbeatSeq: sequence,
    };
    return { ok: true, online: true, serverTime: now };
  }

  verifyToken(req, body) {
    const expected = String(this.options.inboundToken || '');
    if (!expected) return true; // 没设置 token 就不校验（只建议本机测试时这样）
    const header = req.headers['x-bot-token'] || req.headers['x-bot-signature'];
    const query = req.url && req.url.includes('token=')
      ? new URL(req.url, 'http://localhost').searchParams.get('token')
      : null;
    const fromBody = body && (body.token || body.verify_token || body.signature);
    return [header, query, fromBody].some((v) => String(v || '') === expected);
  }

  async handleInbound(payload, { local = false } = {}) {
    const msg = normalizeInbound(payload, this.platform);
    if (local) {
      // Local inbound proves HTTP reachability, not bridge/UIA health; never refresh heartbeat age here.
      this.bridge.localInboundAt = Date.now();
    }
    this.stats.received += 1;
    this.stats.lastMessageAt = Date.now();
    if (msg.noReply) return { ok: true, skipped: 'no_reply_flag' };
    if (this._shouldCoalesceFragment(msg)) return this._coalesceFragment(msg, { local });
    return this._handleInboundNow(msg, { local });
  }

  _shouldCoalesceFragment(msg) {
    if (this.platform !== 'wechat' || !msg || msg.noReply || msg.atMe || msg.replyToBot) return false;
    if (msg.mentionedNames && msg.mentionedNames.length) return false;
    const text = String(msg.text || '').trim();
    if (!text || text.length > 3 || /[\s\r\n]/.test(text)) return false;
    if (/^[\/@#!#]|[，。！？!?：:,.，、；;]/.test(text)) return false;
    // 图片、文件、引用等通常会被桥接转成占位文本，不能和普通逐字消息拼接。
    if (/^\[[^\]]{1,20}\]$/.test(text) || /^(图片|图像|文件|语音|视频|表情包)/.test(text)) return false;
    return true;
  }

  _fragmentKey(msg) {
    return [this.platform, msg.chatType, msg.chatId, msg.senderId].map((v) => String(v || '')).join('|');
  }

  _coalesceFragment(msg, { local }) {
    const key = this._fragmentKey(msg);
    let pending = this.fragmentBuffers.get(key);
    if (!pending) {
      pending = { key, local, firstAt: Date.now(), messages: [], waiters: [], timer: null };
      this.fragmentBuffers.set(key, pending);
    }
    pending.messages.push(msg);
    const promise = new Promise((resolve) => pending.waiters.push(resolve));
    const flush = () => this._flushFragment(key).catch((err) => {
      this.fragmentBuffers.delete(key);
      for (const resolve of pending.waiters.splice(0)) resolve({ ok: false, action: 'ignore', reason: 'fragment_error', error: err.message });
    });
    if (pending.messages.length >= FRAGMENT_MAX_COUNT || Date.now() - pending.firstAt >= FRAGMENT_MAX_WAIT_MS) {
      clearTimeout(pending.timer);
      pending.timer = setTimeout(flush, 0);
    } else {
      clearTimeout(pending.timer);
      pending.timer = setTimeout(flush, FRAGMENT_WINDOW_MS);
    }
    return promise;
  }

  async _flushFragment(key) {
    const pending = this.fragmentBuffers.get(key);
    if (!pending) return;
    this.fragmentBuffers.delete(key);
    clearTimeout(pending.timer);
    const messages = pending.messages.slice();
    const first = messages[0];
    const last = messages[messages.length - 1];
    const combined = {
      ...first,
      text: messages.map((item) => String(item.text || '')).join(''),
      images: messages.flatMap((item) => item.images || []).slice(0, 6),
      msgId: last.msgId || first.msgId,
      coalescedMsgIds: messages.map((item) => item.msgId).filter(Boolean),
      coalescedCount: messages.length,
    };
    if (messages.length > 1 && this.logger) {
      this.logger.info(`[${this.platform}] 合并连续短消息 ${messages.length} 条：${combined.text}`);
    }
    let result;
    try {
      result = await this._handleInboundNow(combined, { local: pending.local });
    } catch (err) {
      result = { ok: false, action: 'ignore', reason: 'fragment_error', error: err.message };
    }
    const waiters = pending.waiters.splice(0);
    // 只有第一条 webhook 得到回复；其余已合并消息必须明确跳过，避免桥接重复发送。
    if (waiters.length) waiters[0](result);
    for (const resolve of waiters.slice(1)) resolve({ ok: true, action: 'ignore', reason: 'coalesced_into_previous', coalescedCount: messages.length });
  }

  async _handleInboundNow(msg, { local = false } = {}) {
    this.logger && this.logger.info(
      `[${this.platform}] 收到 ${msg.chatType === 'group' ? '群' : '私聊'}消息 ${msg.senderName}：${shrinkForLog(msg.text)}`
    );
    const result = await this.bot.handle(msg);
    if (result.action !== 'reply' || !result.reply) {
      return { ok: true, action: 'ignore', reason: result.reason || 'ignored' };
    }
    const out = await this.send({
      chatId: msg.chatId,
      chatType: msg.chatType,
      text: result.reply,
      bubbles: result.bubbles || [result.reply],
      replyTo: msg.msgId,
      senderName: msg.senderName,
      local,
    });
    // 控制台要能直接看到鲲鲲回了什么，而不是只有「已交给桥接」。
    this.logger && this.logger.info(`[reply] 鲲鲲 → ${msg.senderName}：${result.reply}`);
    // 表情包（实验性）：总闸关着返回 null，桥接就看不到这个字段
    let sticker = null;
    try {
      if (local && this.platform === 'wechat' && this.bot && typeof this.bot.stickerFor === 'function') {
        sticker = this.bot.stickerFor({ msg }, result.reply, msg.text);
      }
    } catch (err) {
      this.logger && this.logger.warn && this.logger.warn('挑表情包失败：' + (err && err.message ? err.message : err));
    }
    return {
      ok: true,
      action: 'reply',
      reply: result.reply,
      bubbles: result.bubbles || [result.reply],
      ...(sticker ? { sticker } : {}),
      // 群里要真的 @ 某人时，桥接据此调 at_member
      mention: result.mention || '',
      // 演示模式（没配 Key，说的是内置台词）：桥接据此在日志里提醒一次，
      // 不然用户会以为「没填 Key 居然也能真聊」。
      mock: Boolean(this.bot && this.bot.llm && this.bot.llm.isMock),
      outbound: out,
    };
  }

  async send({ chatId, chatType, text, bubbles = [text], replyTo = '', senderName = '', local = false }) {
    const payload = {
      platform: this.platform,
      chat_id: chatId,
      chat_type: chatType,
      text,
      bubbles,
      reply_to: replyTo,
      reply_to_name: senderName,
      bot: '鲸鲸',
      ts: Date.now(),
    };
    // [B+C] 每个 bubble 再强制分段（硬上限 1800 字）+ 日志增强
    const rawBubbles = Array.isArray(bubbles) && bubbles.length > 1 ? bubbles : [text];
    const segments = [];
    for (const bubble of rawBubbles) {
      const b = String(bubble || '');
      if (b.length <= 1800) {
        segments.push(b);
        continue;
      }
      // 超长：按句号/感叹号/问号分段
      const parts = [];
      let start = 0;
      while (start < b.length) {
        let end = Math.min(start + 1800, b.length);
        if (end < b.length) {
          const tail = b.slice(start, end);
          let bestIdx = -1;
          for (const ch of ['。', '！', '？', '!', '?']) {
            const idx = tail.lastIndexOf(ch);
            if (idx >= 0 && idx > bestIdx) bestIdx = idx;
          }
          if (bestIdx >= 0) end = start + bestIdx + 1;
        }
        parts.push(b.slice(start, end));
        start = end;
      }
      if (parts.length > 1) {
        this.logger && this.logger.info(`[${this.platform}] 长气泡强制分段：${b.length} 字 → ${parts.length} 段（前 80 字：${b.slice(0, 80)}）`);
      }
      segments.push(...parts);
    }
    const lines = segments;
    if (!this.options.outboundUrl) {
      // 本地桥接（examples/wechatauto_bridge.py）模式下，回复是通过这个 HTTP 响应交还给桥接、
      // 由桥接用 UIA 发出去的 —— 没配 outboundUrl 属于正常。以前这里一律打 WARN「只打印在控制台」，
      // 害得用户以为没发出去（实际发了，或者根本没开桥接）。
      if (local) {
      this.logger && this.logger.info(`[bridge] 回复已交给本地桥接发送（${lines.length} 条）`);
      } else {
        this.logger &&
          this.logger.warn(
            `[${this.platform}] 这条回复不会到微信：既没有 gateway.outboundUrl，也不是本地桥接请求。` +
            `本地用法请另开「启动微信桥接.bat」；自建中转才需要 outboundUrl。内容：${String(text).slice(0, 40)}`
          );
      }
      return { ok: true, dryRun: true, local };
    }
    const results = [];
    for (let i = 0; i < lines.length; i++) {
      let lastErr = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const r = await postJson(
            this.options.outboundUrl,
            i === 0 ? payload : { ...payload, text: lines[i], bubbles: [lines[i]] },
            this.options.outboundHeaders || {}
          );
          results.push(r);
          if (r.ok) {
            this.stats.sent += 1;
            this.stats.lastError = '';
            lastErr = null;
            break;
          }
          lastErr = new Error(`HTTP ${r.status} ${r.body}`);
        } catch (err) {
          lastErr = err;
        }
        if (attempt === 0) await sleep(500);
      }
      if (lastErr) {
        this.stats.failed += 1;
        this.stats.lastError = lastErr.message;
        this.logger && this.logger.error(`[${this.platform}] 发送失败：${lastErr.message}`);
      }
      if (lines.length > 1 && i < lines.length - 1) await sleep(400);
    }
    return { ok: results.some((r) => r.ok), results };
  }

  status() {
    const ageSec = this.bridge.lastSeen ? Math.round((Date.now() - this.bridge.lastSeen) / 1000) : null;
    // 20 秒一次心跳，45 秒没动静就算掉线（给一点网络抖动余量）
    const online = ageSec !== null && ageSec <= 45;
    return {
      platform: this.platform,
      enabled: Boolean(this.options.enabled),
      outboundConfigured: Boolean(this.options.outboundUrl),
      inboundPath: `/webhook/${this.platform}`,
      // 网页据此显示「桥接在线 · UIA 正常 / 桥接离线」，以及「当前用的是哪个号」
      bridge: {
        state: online ? (this.bridge.uia === false ? 'degraded' : 'running') : (this.bridge.lastSeen ? 'stale' : 'offline'),
        online,
        lastSeenSec: ageSec,
        heartbeatAgeSec: ageSec,
        localInboundAgeSec: this.bridge.localInboundAt ? Math.round((Date.now() - this.bridge.localInboundAt) / 1000) : null,
        lastSeenAt: online ? this.bridge.lastSeenAt : null,
        instanceId: this.bridge.instanceId || '',
        heartbeatSeq: this.bridge.heartbeatSeq || 0,
        uia: online ? this.bridge.uia : null,
        rest: online ? Boolean(this.bridge.rest) : false,
        listener: online ? this.bridge.listener : null,
        ffmpeg: online ? this.bridge.ffmpeg : null,
        account: this.bridge.account,
        accountNick: this.bridge.accountNick,
        accountOk: this.bridge.accountOk,
        accountWhy: this.bridge.accountWhy,
        accountGuard: this.bridge.accountGuard,
      },
      ...this.stats,
    };
  }
}

function createGateways({ config, bot, logger }) {
  const gateways = new Map();
  for (const platform of PLATFORMS) {
    const options = config.gateway?.[platform];
    if (!options) continue;
    const gateway = new Gateway({ platform, options, bot, logger });
    gateways.set(platform, gateway);
  }
  return gateways;
}

module.exports = { Gateway, createGateways, normalizeInbound, postJson, shrinkForLog, PLATFORMS };

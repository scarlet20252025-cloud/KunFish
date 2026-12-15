'use strict';
/**
 * 定点复现：指定会话 / 发送者 / 文案，连续请求 N 次，统计空回复。
 * node D:/whale-girl/replay_target.js <sessionKeyLike> <senderName> <text> [n]
 */
const path = require('node:path');
const ROOT = 'D:/whale-girl';
process.chdir(ROOT);

const { loadConfig } = require(path.join(ROOT, 'src', 'config.js'));
const { Store } = require(path.join(ROOT, 'src', 'memory.js'));
const { Bot } = require(path.join(ROOT, 'src', 'bot.js'));
const { DeepSeekClient } = require(path.join(ROOT, 'src', 'llm.js'));

const [, , keyLike = '50233704054', senderName = 'xuxu', text = '你怎么这么帅', nRaw = '6'] = process.argv;
const N = Math.max(1, Math.min(20, Number(nRaw) || 6));

const config = loadConfig({ root: ROOT, env: process.env });
const logger = { info() {}, warn() {}, error() {}, debug() {} };
const store = new Store({ file: config.paths.storeFile, limits: config.memory, logger });
const llm = new DeepSeekClient({ config, logger });
const bot = new Bot({ config, store, llm, logger, mockChunkDelayMs: 0 });

(async () => {
  let sess = null;
  for (const [key, s] of store.sessions) {
    if (s.chatType === 'group' && key.includes(keyLike)) { sess = s; break; }
  }
  if (!sess) { console.log('session not found:', keyLike); process.exit(0); }
  console.log('session=%s title=%s msgs=%d', sess.key, sess.title, (sess.messages || []).length);

  // 用历史里真实的 uid，否则会被当成陌生人（engaged_side_chatter）
  const known = (sess.messages || []).filter((m) => m.role === 'user' && m.name === senderName && m.uid);
  const realUid = known.length ? known[known.length - 1].uid : 'wxid_replay_' + senderName;
  const msg = {
    platform: 'wechat',
    chatId: sess.chatId,
    chatType: 'group',
    senderId: realUid,
    senderName,
    text,
    atMe: false,
    chatTitle: sess.title,
  };
  const decision = await bot.decide(msg);
  console.log('decide=%s reason=%s sysLen=%d turns=%d images=%d',
    decision.action, decision.reason, String(decision.system || '').length,
    (decision.turns || []).length, (msg.visionImages || []).length);
  if (decision.action !== 'reply') { store.close(); return; }

  let empty = 0;
  for (let i = 1; i <= N; i++) {
    const t0 = Date.now();
    try {
      const out = await llm.complete({ system: decision.system, turns: decision.turns });
      console.log('#%d OK %dms len=%d %j', i, Date.now() - t0, out.length, out.slice(0, 24));
    } catch (e) {
      empty++;
      console.log('#%d EMPTY %dms code=%s', i, Date.now() - t0, e && e.code);
    }
  }
  console.log('== empty %d/%d ==', empty, N);
  store.close();
})();

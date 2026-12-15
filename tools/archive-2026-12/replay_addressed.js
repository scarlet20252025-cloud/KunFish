'use strict';
/**
 * 设计侧假设验证：同一条消息，被 @ 时 vs 没被 @ 时，
 * 模型会不会因为人格里的「群里没叫到我就不出声」而返回空回复。
 *
 * 用法：node D:/whale-girl/replay_addressed.js
 */
const path = require('node:path');
const ROOT = 'D:/whale-girl';
process.chdir(ROOT);

const { loadConfig } = require(path.join(ROOT, 'src', 'config.js'));
const { Store } = require(path.join(ROOT, 'src', 'memory.js'));
const { Bot } = require(path.join(ROOT, 'src', 'bot.js'));
const { DeepSeekClient } = require(path.join(ROOT, 'src', 'llm.js'));

const config = loadConfig({ root: ROOT, env: process.env });
const logger = { info() {}, warn() {}, error() {}, debug() {} };
const store = new Store({ file: config.paths.storeFile, limits: config.memory, logger });
const llm = new DeepSeekClient({ config, logger });
const bot = new Bot({ config, store, llm, logger, mockChunkDelayMs: 0 });

function pickSession() {
  let best = null;
  for (const [, sess] of store.sessions) {
    if (sess.chatType !== 'group') continue;
    const msgs = sess.messages || [];
    if (!msgs.length) continue;
    const at = Number(msgs[msgs.length - 1].ts || 0);
    if (!best || at > best.at) best = { at, sess };
  }
  return best && best.sess;
}

async function tryCase(sess, text, atMe) {
  const recent = (sess.messages || []).filter((m) => m.role !== 'assistant');
  const who = recent.length ? recent[recent.length - 1] : { uid: 'u-x', name: 'xuxu' };
  const msg = {
    platform: 'wechat',
    chatId: sess.chatId,
    chatType: 'group',
    senderId: who.uid || 'u-x',
    senderName: who.name || 'xuxu',
    text,
    atMe,
    chatTitle: sess.title,
  };
  const decision = await bot.decide(msg);
  const tag = `${atMe ? 'AT_ME' : 'NOT_AT'} ${text}`;
  if (decision.action !== 'reply') {
    console.log('[%s] decide=ignore reason=%s', tag, decision.reason);
    return;
  }
  const sysLen = String(decision.system || '').length;
  const t0 = Date.now();
  try {
    const out = await llm.complete({ system: decision.system, turns: decision.turns });
    console.log('[%s] reply len=%d %dms -> %j', tag, out.length, Date.now() - t0, out.slice(0, 30));
  } catch (e) {
    console.log('[%s] EMPTY/FAIL code=%s %dms sysLen=%d', tag, e && e.code, Date.now() - t0, sysLen);
  }
}

(async () => {
  const sess = pickSession();
  if (!sess) { console.log('no group session'); process.exit(0); }
  console.log('session=%s title=%s msgs=%d', sess.key, sess.title, (sess.messages || []).length);
  for (const text of ['你怎么这么帅', '在吗', '好无聊', '这游戏真好玩']) {
    await tryCase(sess, text, false);
  }
  for (const text of ['你怎么这么帅']) {
    await tryCase(sess, text, true);
  }
  store.close();
})();

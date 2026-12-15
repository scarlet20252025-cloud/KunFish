'use strict';
/**
 * 用生产真实会话上下文复现「200 空回复」，并试不同参数找解法。
 * 只读，不发微信（decide 不发送；llm.complete 只请求上游）。
 *
 * 用法：node D:/whale-girl/replay_empty.js ["你怎么这么帅"]
 */
const fs = require('node:fs');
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
  // 找最近有消息的群会话
  let best = null;
  for (const [key, sess] of store.sessions) {
    if (sess.chatType !== 'group') continue;
    const msgs = (sess.messages || []);
    if (!msgs.length) continue;
    const at = Number(msgs[msgs.length - 1].ts || 0);
    if (!best || at > best.at) best = { at, sess, key };
  }
  return best && best.sess;
}

async function callOnce(label, { system, turns, maxTokens, temperature, nudge }) {
  const t0 = Date.now();
  const finalSystem = nudge ? system + '\n\n' + nudge : system;
  const client = temperature == null ? llm : new DeepSeekClient({
    config: { ...config, deepseek: { ...config.deepseek, temperature } },
    logger,
  });
  try {
    const text = await client.complete({ system: finalSystem, turns, maxTokens });
    console.log('[%s] OK %dms len=%d head=%j', label, Date.now() - t0, text.length, text.slice(0, 40));
    return true;
  } catch (e) {
    console.log('[%s] FAIL %dms code=%s msg=%s', label, Date.now() - t0, e && e.code, e && e.message);
    return false;
  }
}

(async () => {
  const said = process.argv[2] || '你怎么这么帅';
  const sess = pickSession();
  if (!sess) { console.log('no group session'); process.exit(0); }
  console.log('session=%s title=%s lastAt=%s', sess.key, sess.title, sess.lastAt);

  // 用该会话最近一条别人发的消息身份造一条新消息，让 decide 走完全一样的组装路径
  const recent = (store.messages(sess.key || '', 6) || []).filter((m) => m.role !== 'assistant');
  const who = recent.length ? recent[recent.length - 1] : { senderId: 'u-x', senderName: 'xuxu' };
  const msg = {
    platform: 'wechat',
    chatId: sess.chatId,
    chatType: 'group',
    senderId: who.uid || 'u-x',
    senderName: who.name || 'xuxu',
    text: said,
    atMe: true,
    chatTitle: sess.title,
  };
  const decision = await bot.decide(msg);
  console.log('action=%s reason=%s sysLen=%d turns=%d',
    decision.action, decision.reason,
    String(decision.system || '').length, (decision.turns || []).length);
  if (decision.action !== 'reply' || !decision.system) {
    console.log('decide 没给 reply，跳过复现'); process.exit(0);
  }
  // 与线上一致：maxTokens 用配置值
  await callOnce('线上同参', { system: decision.system, turns: decision.turns });
  await callOnce('预算4000', { system: decision.system, turns: decision.turns, maxTokens: 4000 });
  await callOnce('温度0.5', { system: decision.system, turns: decision.turns, temperature: 0.5 });
  await callOnce('末尾催一句', { system: decision.system, turns: decision.turns, nudge: '（现在把你刚想好的那句话说出来，别只想着不吭声）' });
  await callOnce('只留最后一条用户', { system: decision.system, turns: (decision.turns || []).slice(-1) });
  store.close();
})();

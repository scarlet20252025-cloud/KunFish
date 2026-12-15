'use strict';

/**
 * 模型把「不回复」这类旁白当成正文发出去（2026-11-15 17:49 群里真出现过一条
 * 「鲲鲲 → E丽莎白11451世: 不回复」）。那不是对群友说的话，必须按沉默处理。
 *
 * 契约：
 * 1. 整条就是旁白 → 不发送（finalize 返回空，handle 返回 ignore）；
 * 2. 只是句子里含「不说话」的正常回复 → 照发；
 * 3. 「略」这种玩梗短回不算旁白，别误杀。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { Bot, cleanModelReply } = require('../src/bot');
const { Store } = require('../src/memory');
const { DEFAULT_CONFIG } = require('../src/config');

function makeConfig() {
  const cfg = JSON.parse(JSON.stringify(DEFAULT_CONFIG));
  cfg.persona.master = { names: ['Master'], wxids: ['wxid_test_master'] };
  cfg.admin = { spell: '', minutes: 30, allowAll: false };
  return cfg;
}

function makeBot(reply) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-meta-'));
  const config = makeConfig();
  const store = new Store({ file: path.join(dir, 'store.json'), limits: config.memory });
  const llm = {
    isMock: false,
    model: 'fake',
    reload() {},
    describe() { return {}; },
    async complete() { return reply; },
  };
  const bot = new Bot({ config, store, llm, logger: null, mockChunkDelayMs: 0 });
  return {
    bot,
    cleanup() {
      store.close();
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 60 });
    },
  };
}

const priv = (text) => ({
  platform: 'web', chatId: 'c1', chatType: 'private', senderId: 'u1', senderName: '小海', text,
});

test('「不回复」这类旁白整条命中时不发送', () => {
  for (const raw of ['不回复', '（不回复）', '不回复。', '不说话了', '沉默', '(沉默)']) {
    const r = cleanModelReply(raw);
    assert.equal(r.silent, true, '应当按沉默处理：' + raw);
    assert.equal(r.text, '', '不应留下正文：' + raw);
  }
});

test('正常短回复不会被误杀', () => {
  for (const raw of ['行吧', '略', '你怎么不说话', '不回复你就对了', '嗯']) {
    const r = cleanModelReply(raw);
    assert.ok(!r.silent, '不该被当成旁白：' + raw);
    assert.equal(r.text, raw);
  }
});

test('模型整条回「不回复」时 handle 直接静默，不发到群里', async () => {
  const { bot, cleanup } = makeBot('不回复');
  try {
    const r = await bot.handle(priv('在吗'));
    assert.equal(r.action, 'ignore');
    assert.equal(r.reason, 'empty_reply');
  } finally {
    cleanup();
  }
});

test('模型正常回话时不受影响', async () => {
  const { bot, cleanup } = makeBot('在呢 咋了');
  try {
    const r = await bot.handle(priv('在吗'));
    assert.equal(r.action, 'reply');
    assert.equal(r.reply, '在呢 咋了');
  } finally {
    cleanup();
  }
});

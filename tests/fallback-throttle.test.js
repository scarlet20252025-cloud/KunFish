'use strict';

/**
 * 线路烂的时候，同一会话别把兜底文案刷成复读机（2026-11-14 17:32 用户投诉：
 * 群里连着三条「没听清 再说一遍」，把人惹毛了）。
 *
 * 契约：
 * 1. 第一次失败 → 发一句兜底，文案不怪对方（不含「没听清」「再说一遍」）；
 * 2. 同会话 3 分钟内再失败 → 静默（action=ignore），不发任何消息；
 * 3. 换个会话失败 → 仍然会发（冷却按会话隔离）；
 * 4. 同一会话连续失败时，不会连续两次吐同一句。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { Bot } = require('../src/bot');
const { Store } = require('../src/memory');
const { DEFAULT_CONFIG } = require('../src/config');
const { LlmError } = require('../src/llm');

function makeConfig() {
  const cfg = JSON.parse(JSON.stringify(DEFAULT_CONFIG));
  cfg.persona.master = { names: ['Master'], wxids: ['wxid_test_master'] };
  cfg.admin = { spell: '', minutes: 30, allowAll: false };
  cfg.group.requireAt = false;
  return cfg;
}

function makeBot() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-fallback-'));
  const config = makeConfig();
  const store = new Store({ file: path.join(dir, 'store.json'), limits: config.memory });
  const llm = {
    isMock: false,
    model: 'fake',
    reload() {},
    describe() { return {}; },
    // 每次生成都失败，模拟 17:32–17:43 那段时间中转站持续返回空内容
    async complete() {
      throw new LlmError('我这边卡住了 稍等', { code: 'empty', retryable: true });
    },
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

const priv = (text, chatId = 'c1') => ({
  platform: 'web', chatId, chatType: 'private', senderId: 'u1', senderName: '小海', text,
});

test('第一次失败发一句不怪人的兜底，同会话随后静默，换会话仍会说话', async () => {
  const { bot, cleanup } = makeBot();
  try {
    const first = await bot.handle(priv('在吗'));
    assert.equal(first.action, 'reply');
    assert.equal(first.reason, 'llm_error');
    assert.ok(first.reply, '第一次应当有兜底文案');
    assert.ok(!/没听清|再说一遍/.test(first.reply), '兜底文案不能怪对方没说清：' + first.reply);

    const second = await bot.handle(priv('怎么不说话'));
    assert.equal(second.action, 'ignore', '同会话 3 分钟内再失败应静默');
    assert.equal(second.reason, 'llm_error_silent');

    const third = await bot.handle(priv('人呢'));
    assert.equal(third.action, 'ignore', '仍然静默，不刷屏');

    const otherChat = await bot.handle(priv('在吗', 'c2'));
    assert.equal(otherChat.action, 'reply', '别的会话不受影响，仍会给一句兜底');
  } finally {
    cleanup();
  }
});

test('同会话冷却过期后再失败，会换一句，不会重复上一句', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const { bot, cleanup } = makeBot();
  try {
    const a = await bot.handle(priv('在吗', 'x1'));
    assert.equal(a.action, 'reply');
    assert.ok(!/没听清|再说一遍/.test(a.reply), '不许再出现「没听清/再说一遍」：' + a.reply);

    // 冷却期内：静默
    t.mock.timers.tick(60 * 1000);
    const within = await bot.handle(priv('在吗', 'x1'));
    assert.equal(within.action, 'ignore');

    // 过了 3 分钟：允许再发，且必须换一句
    t.mock.timers.tick(121 * 1000);
    const later = await bot.handle(priv('在吗', 'x1'));
    assert.equal(later.action, 'reply');
    assert.notEqual(later.reply, a.reply, '同会话再次兜底应换一句：' + a.reply);
    assert.ok(!/没听清|再说一遍/.test(later.reply));
  } finally {
    cleanup();
  }
});

test('自由搭话（没被叫到）生成失败时沉默，不往群里丢兜底', async () => {
  const { bot, cleanup } = makeBot();
  try {
    // requireAt=false → 唤醒原因是 require_at_off，属于「她自己想插一句」
    const r = await bot.handle({
      platform: 'web',
      chatId: 'g-free',
      chatType: 'group',
      senderId: 'u9',
      senderName: '阿螈',
      text: '今天天气不错',
      chatTitle: '深海鱼塘',
    });
    assert.equal(r.action, 'ignore', '没人问她时失败就别发言');
    assert.equal(r.reason, 'llm_error_silent');
  } finally {
    cleanup();
  }
});

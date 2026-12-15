'use strict';

/**
 * 图片直传链路回归：
 * 桥接把图片带上来的那一刻，主模型必须真的在同一次人格生成里看到它，
 * 而不是先被 /api/vision 转写成一段文字、再让另一个请求去评价那段文字。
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
const { normalizeInbound } = require('../src/adapters/gateway');

const JPEG_B64 = Buffer.from([0xff, 0xd8, 0xff, 0xdb, 0x00, 0x43, 0x00, 0x01]).toString('base64');
const image = (mime = 'image/jpeg') => ({ mime, base64: JPEG_B64 });

function makeConfig() {
  const cfg = JSON.parse(JSON.stringify(DEFAULT_CONFIG));
  cfg.persona.master = { names: ['Master'], wxids: ['wxid_test_master'] };
  cfg.provider = 'deepseek';
  // resolveRuntime 会读 data/settings.json；测试里指向一个不存在的文件即可（读不到就当空）。
  cfg.paths = { settingsFile: path.join(os.tmpdir(), 'whale-mm-settings-absent.json') };
  cfg.deepseek = {
    ...(cfg.deepseek || {}),
    apiKey: 'sk-test-key',
    baseUrl: 'https://api.deepseek.com',
    model: 'deepseek-flash',
  };
  return cfg;
}

function makeBot({ config = makeConfig(), llm } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-mm-'));
  const store = new Store({ file: path.join(dir, 'store.json'), limits: config.memory });
  const bot = new Bot({ config, store, llm, logger: null, mockChunkDelayMs: 0, linkReader: () => '' });
  return {
    bot,
    store,
    config,
    cleanup() {
      store.close();
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 60 });
    },
  };
}

const privateMsg = (text, extra = {}) => ({
  platform: 'web',
  chatId: 's1',
  chatType: 'private',
  senderId: 'u1',
  senderName: '小海',
  text,
  ...extra,
});

const groupMsg = (text, extra = {}) => ({
  platform: 'web',
  chatId: 'g1',
  chatType: 'group',
  senderId: 'u2',
  senderName: '阿螈',
  text,
  chatTitle: '深海鱼塘',
  ...extra,
});

function visionOnlyLlm(calls) {
  return {
    isMock: false,
    model: 'fake-vision',
    providerLabel: 'fake',
    reload() {},
    describe() { return {}; },
    switchFallback() { return null; },
    async complete(opts) {
      calls.push(opts);
      return '这张图的暖色调挺舒服';
    },
    async *stream() {},
  };
}

test('网关只接受白名单图片，非法/超大项直接丢弃', () => {
  const msg = normalizeInbound({
    chat_id: 'g1',
    chat_type: 'group',
    text: '看看',
    images: [
      { mime: 'image/jpeg', base64: JPEG_B64 },
      { mime: 'image/svg+xml', base64: JPEG_B64 },
      { mime: 'image/png', base64: 'not base64!!!' },
      { mime: 'image/png', base64: 'A'.repeat(6 * 1024 * 1024 + 4) },
      `data:image/webp;base64,${JPEG_B64}`,
    ],
  }, 'wechat');
  assert.equal(msg.images.length, 2);
  assert.deepEqual(msg.images.map((i) => i.mime), ['image/jpeg', 'image/webp']);
});

test('图片只挂在当前这一轮 user 消息上，历史保持纯文本', () => {
  const calls = [];
  const { bot, cleanup } = makeBot({ llm: visionOnlyLlm(calls) });
  try {
    const turns = bot.buildTurns(privateMsg('这张好看吗', { visionImages: [image()] }), [
      { role: 'user', name: '小海', text: '昨天那张呢', ts: Date.now() - 60000, uid: 'u1' },
      { role: 'assistant', name: '鲲鲲', text: '昨天那张有点糊', ts: Date.now() - 30000 },
    ]);
    assert.equal(turns.length, 3);
    assert.equal(typeof turns[0].content, 'string');
    assert.equal(typeof turns[1].content, 'string');
    const last = turns[turns.length - 1];
    assert.ok(Array.isArray(last.content), '当前轮必须是多模态数组');
    assert.equal(last.content[0].type, 'text');
    assert.match(last.content[0].text, /这张好看吗/);
    assert.equal(last.content[1].type, 'image_url');
    assert.match(last.content[1].image_url.url, /^data:image\/jpeg;base64,/);
  } finally { cleanup(); }
});

test('私聊带图时，人格模型在同一次生成里收到 image_url 和看图说明', async () => {
  const calls = [];
  const { bot, cleanup } = makeBot({ llm: visionOnlyLlm(calls) });
  try {
    const res = await bot.handle(privateMsg('帮我看看这张图', { images: [image()] }));
    assert.equal(res.action, 'reply');
    // 搜索路由会先用纯文本问一次要不要联网，这里只挑真正带图的那次生成。
    const visionCall = calls.find((c) => Array.isArray(c.turns[c.turns.length - 1].content));
    assert.ok(visionCall, '必须有一次生成是带图的');
    const last = visionCall.turns[visionCall.turns.length - 1];
    assert.equal(last.content[1].type, 'image_url');
    assert.match(visionCall.system, /【图片】/);
    assert.match(visionCall.system, /你确实看得到它/);
  } finally { cleanup(); }
});

test('群里图片被忽略后，下一句追问仍然带着原图', async () => {
  const calls = [];
  const { bot, cleanup } = makeBot({ llm: visionOnlyLlm(calls) });
  try {
    const ignored = await bot.handle(groupMsg('（对方发了一张图片）', { images: [image()] }));
    assert.equal(ignored.action, 'ignore');
    assert.equal(calls.filter((c) => Array.isArray(c.turns[c.turns.length - 1].content)).length, 0);

    const replied = await bot.handle(groupMsg('@鲲鲲 好看吗', { atMe: true }));
    assert.equal(replied.action, 'reply');
    const visionCall = calls.find((c) => Array.isArray(c.turns[c.turns.length - 1].content));
    assert.ok(visionCall, '追问这一轮必须带上原图');
    assert.equal(visionCall.turns[visionCall.turns.length - 1].content[1].type, 'image_url');
  } finally { cleanup(); }
});

test('超过 3 分钟的旧图不会硬塞给无关的新话题', async () => {
  const calls = [];
  const { bot, cleanup } = makeBot({ llm: visionOnlyLlm(calls) });
  try {
    bot.rememberImages('web:u:s1', [image()], Date.now() - 4 * 60 * 1000);
    const res = await bot.handle(privateMsg('今天吃了碗面'));
    assert.equal(res.action, 'reply');
    const last = calls[0].turns[calls[0].turns.length - 1];
    assert.equal(typeof last.content, 'string', '过期图片不该再挂上去');
  } finally { cleanup(); }
});

test('模型不支持图片时，用一句短描述降级重试而不是直接报错', async () => {
  let imageAttempts = 0;
  const descriptions = [];
  const llm = {
    isMock: false,
    model: 'text-only',
    providerLabel: 'fake',
    reload() {},
    describe() { return {}; },
    switchFallback() { return null; },
    async complete(opts) {
      const last = opts.turns[opts.turns.length - 1];
      if (Array.isArray(last && last.content)) {
        imageAttempts += 1;
        throw new LlmError('卡了一下 等会儿', { code: 'bad_request', detail: 'HTTP 400: image_url is not supported by this model' });
      }
      return '暖色调的插画，挺好看的';
    },
    async completeMessages(messages) {
      descriptions.push(messages);
      return '一张暖色调的插画截图';
    },
    async *stream() {},
  };
  const { bot, cleanup } = makeBot({ llm });
  try {
    const res = await bot.handle(privateMsg('帮我看看这张图', { images: [image()] }));
    assert.equal(res.action, 'reply');
    assert.equal(res.reply, '暖色调的插画，挺好看的');
    assert.equal(imageAttempts, 1, '带图请求只该失败一次');
    assert.equal(descriptions.length, 1, '降级时只生成一次短描述');
    assert.match(JSON.stringify(descriptions[0]), /最显眼的东西/);
  } finally { cleanup(); }
});

test('她已经就图回过一次话，追问「这里面的角色」仍然带图', async () => {
  const calls = [];
  const { bot, cleanup } = makeBot({ llm: visionOnlyLlm(calls) });
  try {
    const first = await bot.handle(privateMsg('帮我看看这张图', { images: [image()] }));
    assert.equal(first.action, 'reply');
    calls.length = 0;
    const second = await bot.handle(privateMsg('你认识这里面的角色吗'));
    assert.equal(second.action, 'reply');
    const visionCall = calls.find((c) => Array.isArray(c.turns[c.turns.length - 1].content));
    assert.ok(visionCall, '追问角色时不能把刚发过的图丢掉');
    assert.equal(visionCall.turns[visionCall.turns.length - 1].content[1].type, 'image_url');
  } finally { cleanup(); }
});

function fixedReplyLlm(replyText) {
  return {
    isMock: false,
    model: 'fake-fixed',
    providerLabel: 'fake',
    reload() {},
    describe() { return {}; },
    switchFallback() { return null; },
    async complete() { return replyText; },
    async completeMessages() { return ''; },
    async *stream() {},
  };
}

test('对方发图片时，回复里提到米饭不能被当成跑题删掉', async () => {
  const { bot, cleanup } = makeBot({ llm: fixedReplyLlm('这米饭看着真香，配那个汤刚好') });
  try {
    const res = await bot.handle(privateMsg('（对方发了一张图片）', { images: [image()] }));
    assert.equal(res.action, 'reply', '带图时模型看图说食物是合理的，不能静默不回');
    assert.match(res.reply, /米饭/);
  } finally { cleanup(); }
});

test('纯文字没聊吃的却硬拐到米饭，仍然整条不发（原规则保留）', async () => {
  const { bot, cleanup } = makeBot({ llm: fixedReplyLlm('米饭') });
  try {
    const res = await bot.handle(privateMsg('今天天气不错'));
    assert.equal(res.action, 'ignore');
    assert.equal(res.reason, 'empty_reply');
  } finally { cleanup(); }
});

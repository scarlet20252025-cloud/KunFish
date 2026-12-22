'use strict';

/**
 * 2026-12-22 回归：1214 是推理模型，搜索路由/自检这类小 token 调用必须关思考，
 * 否则 160 token 全花在 reasoning_content，content 为空 → 路由 failed →「上网搜」不搜。
 * 同时覆盖：显式让搜直通、本地梗库前缀检索、无本地词条时联网补查。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Bot } = require('../src/bot');
const { Store } = require('../src/memory');
const { DEFAULT_CONFIG } = require('../src/config');
const { DeepSeekClient } = require('../src/llm');
const searchRouter = require('../src/searchRouter');
const web = require('../src/websearch');

function fixture(t, { answer = '{"need":false}', dataDir = '' } = {}) {
  const config = JSON.parse(JSON.stringify(DEFAULT_CONFIG));
  config.websearch = { ...config.websearch, enabled: true, timeoutMs: 4000, city: '' };
  config.links.enabled = false;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-search-1222-'));
  if (dataDir !== null) {
    config.paths = { ...(config.paths || {}), root: dir, dataDir: dir };
    if (dataDir) fs.writeFileSync(path.join(dir, 'memewiki.txt'), dataDir, 'utf8');
  }
  const store = new Store({ file: path.join(dir, 'store.json'), limits: config.memory });
  t.after(() => { store.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const routed = [];
  const llm = { isMock: true, model: 'test', complete: async (args) => {
    routed.push(args);
    return typeof answer === 'function' ? answer(args) : answer;
  } };
  const bot = new Bot({ config, store, llm, logger: null, mockChunkDelayMs: 0 });
  const calls = [];
  for (const method of ['searchText', 'bilibiliHotText', 'weiboHotText', 'hotNewsText', 'weatherText', 'ipCity']) {
    t.mock.method(web, method, async (...args) => {
      calls.push({ method, args });
      return method === 'ipCity' ? '' : 'TEST EVIDENCE ' + method;
    });
  }
  const msg = (text, extra = {}) => ({ platform: 'web', chatId: 'search-1222', chatType: 'private', senderId: 'user', senderName: '小海', text, ...extra });
  return { bot, store, calls, routed, msg, dir };
}

test('disableThinking：推理模型的辅助调用关思考，普通生成保持默认', () => {
  const client = Object.create(DeepSeekClient.prototype);
  Object.assign(client, {
    model: 'deepseek-v4.1-flash-1214',
    baseUrl: 'https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1',
    provider: 'custom',
    temperature: 0.95,
    maxTokens: 700,
  });
  const args = { system: 'sys', turns: [{ role: 'user', content: 'hi' }] };
  assert.equal(client.buildPayload(args).enable_thinking, undefined);
  assert.equal(client.buildPayload({ ...args, disableThinking: true }).enable_thinking, false);
});

test('searchRouter.route 调用模型时带 disableThinking + 160 token', async () => {
  let seen = null;
  const llm = { complete: async (a) => { seen = a; return '{"need":false}'; } };
  const r = await searchRouter.route(llm, '老吴');
  assert.equal(r.need, false);
  assert.equal(seen.disableThinking, true);
  assert.equal(seen.maxTokens, 160);
});

test('memeQuery 从问梗句里剥出词条，指代词不硬查', () => {
  assert.equal(searchRouter.memeQuery('老吴是什么梗'), '老吴');
  assert.equal(searchRouter.memeQuery('@鲲鲲 叮咚鸡 啥意思'), '叮咚鸡');
  assert.equal(searchRouter.memeQuery('这个是什么梗'), '');
  assert.equal(searchRouter.memeQuery('那梗的出处呢'), '');
});

test('「上网搜」直通搜索，查询词取最近一句', async (t) => {
  const f = fixture(t);
  await f.bot.decide(f.msg('老吴就是那个'));
  const decision = await f.bot.decide(f.msg('上网搜'));
  assert.equal(f.calls.at(-1).method, 'searchText');
  assert.equal(f.calls.at(-1).args[0], '老吴就是那个');
  assert.match(decision.msg.webText, /TEST EVIDENCE/);
  assert.match(decision.system, /TEST EVIDENCE/);
});

test('本地梗库命中前缀词条：注入候选、不联网', async (t) => {
  const f = fixture(t, { dataDir: '老吴头像｜把头像换成老吴头像模仿小猫叫\n老吴撼地掌｜小猫跺脚时调侃\n叮咚鸡｜听通知梗，原句「叮咚鸡～大狗叫」\n' });
  const decision = await f.bot.decide(f.msg('老吴是什么梗'));
  assert.equal(f.calls.length, 0);
  assert.equal(f.routed.length, 0, '本地词条命中时不再空跑语义路由');
  assert.match(decision.system, /老吴头像/);
  // 2~3 字短词条精确命中（旧逻辑 term.length>=4 永远漏掉「叮咚鸡」）
  const d2 = await f.bot.decide(f.msg('叮咚鸡是什么梗'));
  assert.equal(f.calls.length, 0);
  assert.equal(f.routed.length, 0);
  assert.match(d2.system, /叮咚鸡/);
});

test('本地梗库没有词条：联网补查「XX 是什么梗」并注入资料', async (t) => {
  const f = fixture(t);
  const decision = await f.bot.decide(f.msg('阿巴阿巴是什么梗'));
  assert.equal(f.routed.length, 0, '本地未命中时直接联网，不空等语义路由');
  assert.equal(f.calls.at(-1).method, 'searchText');
  assert.equal(f.calls.at(-1).args[0], '阿巴阿巴 是什么梗');
  assert.equal(decision.msg.webSearchStatus, 'ok');
  assert.match(decision.system, /TEST EVIDENCE/);
});

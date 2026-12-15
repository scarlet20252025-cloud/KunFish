'use strict';

/**
 * 不稳定中转站的连接韧性契约。
 *
 * 用户 11-13 20:57 反馈：「错误重试健康保护又做了这种无效设计，仅重试了不到十秒
 * 就输出超时回复，因为 gpt 中转站本来就不稳定」。根因不是退避太短，而是：
 * 旧实现只把 network/timeout/429/5xx 判成可重试，中转站最典型的
 * 「HTTP 200 但 content 为空 / JSON 被截断」被判成 empty / bad_json，
 * 第一次失败就直接把「刚走神了 再说一遍」发给用户。
 *
 * 这里锁住四件事：真实故障形态都要重试、配置类错误绝不重试、
 * 总预算有下限且不超过桥接 120s 超时、预算/次数耗尽才允许兜底。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const { DeepSeekClient, LlmError, FRIENDLY, isTransientError } = require('../src/llm');

function startFake(handler) {
  const server = http.createServer(handler);
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({ url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => server.close(r)) });
    });
  });
}

function makeClient(url, overrides = {}) {
  return new DeepSeekClient({
    logger: null,
    config: {
      deepseek: {
        apiKey: 'sk-test-1234567890',
        baseUrl: url,
        model: 'deepseek-flash',
        temperature: 0.95,
        maxTokens: 200,
        timeoutMs: 5000,
        retryDelaysMs: [1, 1, 1, 1, 1, 1],
        retryJitter: 0,
        ...overrides,
      },
      paths: { settingsFile: path.join(os.tmpdir(), 'whale-resilience-none-' + Math.random() + '.json') },
      env: {},
      persona: { name: '鲸鲸' },
    },
  });
}

const prompt = { system: '你是鲸鲸', turns: [{ role: 'user', content: '在吗' }] };

test('瞬时错误分类：覆盖中转站真实故障，排除配置/密钥/模型名错误', () => {
  const transient = [
    new LlmError(FRIENDLY.empty, { code: 'empty' }),
    new LlmError(FRIENDLY.default, { code: 'bad_json', detail: 'invalid json' }),
    new LlmError(FRIENDLY.default, { code: 'bad_response', detail: 'invalid JSON response' }),
    new LlmError(FRIENDLY.network, { code: 'network', detail: 'ECONNRESET' }),
    new LlmError(FRIENDLY.timeout, { code: 'timeout', detail: 'request timeout' }),
    new LlmError(FRIENDLY.default, { code: 'http_502', status: 502 }),
    new LlmError(FRIENDLY.default, { code: 'http_504', status: 504 }),
    new LlmError(FRIENDLY.default, { code: 'http_408', status: 408 }),
    new LlmError(FRIENDLY.default, { code: 'http_425', status: 425 }),
    new LlmError(FRIENDLY.default, { code: 'http_429', status: 429 }),
    new LlmError(FRIENDLY.default, { code: 'degenerate', retryable: true }),
    new Error('socket hang up'), // 未分类原生异常按网络抖动处理
  ];
  for (const err of transient) assert.equal(isTransientError(err), true, String(err.code || err.message));

  const permanent = [
    new LlmError(FRIENDLY[401], { code: 'http_401', status: 401, detail: 'invalid api key' }),
    new LlmError(FRIENDLY[403], { code: 'http_403', status: 403 }),
    new LlmError(FRIENDLY[404], { code: 'http_404', status: 404, detail: 'model not found' }),
    new LlmError(FRIENDLY.default, { code: 'http_400', status: 400 }),
    new LlmError('aborted', { code: 'aborted' }),
    new LlmError(FRIENDLY.nokey, { code: 'nokey' }),
    new LlmError(FRIENDLY.default, { code: 'bad_url' }),
    new LlmError(FRIENDLY.default, { code: 'too_large' }),
  ];
  for (const err of permanent) assert.equal(isTransientError(err), false, String(err.code));
});

test('默认重试预算足够长，但小于微信桥接 120s 的 HTTP 超时', () => {
  const client = makeClient('http://127.0.0.1:1');
  assert.ok(client.retryBudgetMs >= 30000, '不能又退化成「不到十秒就放弃」');
  assert.ok(client.retryBudgetMs < 120000, '预算超过桥接超时会导致后端还在重试、桥接先发超时文案');
  assert.ok(client.retryMaxAttempts >= 4, '至少给 4 次机会');
  assert.ok(client.retryDelaysMs.length >= client.retryMaxAttempts - 1, '退避数组不能被 slice 截断');
});

test('下一次退避按剩余预算裁剪，预算用尽返回 0', () => {
  const client = makeClient('http://127.0.0.1:1', { retryBudgetMs: 1000 });
  assert.ok(client.nextRetryDelay(0, Date.now() - 900) <= 100);
  assert.equal(client.nextRetryDelay(0, Date.now() - 1200), 0);
});

test('200 空内容不再一次放弃，会重试直到拿到文本', async () => {
  let calls = 0;
  const fake = await startFake((req, res) => {
    req.resume();
    req.on('end', () => {
      calls += 1;
      res.writeHead(200, { 'content-type': 'application/json' });
      const content = calls < 4 ? '' : '咕噜~ 这次真的回来了';
      res.end(JSON.stringify({ choices: [{ message: { content } }] }));
    });
  });
  try {
    const text = await makeClient(fake.url).complete(prompt);
    assert.equal(text, '咕噜~ 这次真的回来了');
    assert.equal(calls, 4, '前三次空内容都应触发重试');
  } finally { await fake.close(); }
});

test('JSON 被截断也会重试，不会立刻输出兜底文案', async () => {
  let calls = 0;
  const fake = await startFake((req, res) => {
    req.resume();
    req.on('end', () => {
      calls += 1;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(calls < 3 ? '{"choices":[{"message":' : JSON.stringify({ choices: [{ message: { content: '好了' } }] }));
    });
  });
  try {
    assert.equal(await makeClient(fake.url).complete(prompt), '好了');
    assert.equal(calls, 3);
  } finally { await fake.close(); }
});

test('401/密钥错误绝不重试，避免白等一整段预算', async () => {
  let calls = 0;
  const fake = await startFake((req, res) => {
    req.resume();
    req.on('end', () => {
      calls += 1;
      res.writeHead(401, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'invalid api key' } }));
    });
  });
  try {
    const client = makeClient(fake.url);
    await assert.rejects(() => client.complete(prompt), (err) => err.status === 401);
    assert.equal(calls, 1);
  } finally { await fake.close(); }
});

test('预算或次数用尽时必须立刻停止，不再空等退避', async () => {
  const client = makeClient('http://127.0.0.1:1', { retryBudgetMs: 90000, retryMaxAttempts: 6 });
  const transient = () => new LlmError(FRIENDLY.default, { code: 'network', retryable: true, detail: 'ECONNRESET' });

  // 预算已耗尽：起跑时间早于预算上限，nextRetryDelay 返回 0，直接抛最后一次错误
  await assert.rejects(
    () => client._retryOrThrow(transient(), { attempt: 0, startedAt: Date.now() - 200000, label: '契约测试' }),
    (err) => err.code === 'network'
  );
  // 次数已用尽：即使预算充足也不再重试
  await assert.rejects(
    () => client._retryOrThrow(transient(), { attempt: 5, startedAt: Date.now(), label: '契约测试' }),
    (err) => err.code === 'network'
  );
});

test('连接探针快速失败，且结束后恢复生产重试预算', async () => {
  const fake = await startFake((req, res) => {
    req.resume();
    req.on('end', () => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content: '' } }] }));
    });
  });
  try {
    const client = makeClient(fake.url, { retryBudgetMs: 90000, retryMaxAttempts: 6 });
    const probe = await client.probe();
    assert.equal(probe.ok, false);
    assert.ok(probe.ms < 5000, '设置页的测试连接不能跟着生产预算等满 90 秒');
    assert.equal(client.retryBudgetMs, 90000, '探针结束后必须恢复预算');
    assert.equal(client.retryMaxAttempts, 6, '探针结束后必须恢复尝试次数');
  } finally { await fake.close(); }
});

test('多模态请求同样享有 200 空内容重试', async () => {
  let calls = 0;
  const fake = await startFake((req, res) => {
    req.resume();
    req.on('end', () => {
      calls += 1;
      res.writeHead(200, { 'content-type': 'application/json' });
      const content = calls < 3 ? '' : '这是一张黑白漫画';
      res.end(JSON.stringify({ choices: [{ message: { content } }] }));
    });
  });
  try {
    const text = await makeClient(fake.url).completeMessages([{ role: 'user', content: [{ type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AAAA' } }] }]);
    assert.equal(text, '这是一张黑白漫画');
    assert.equal(calls, 3);
  } finally { await fake.close(); }
});

// 用户 11-14 02:06 反馈：「仅仅 7 秒就返回生成失败，这简直完全没重试」。
// 当时生产跑的是旧版 llm.js（empty 不可重试），源码修复没部署。这条锁住
// 「连续 200 空内容」时必须真的重试、有耗时、且每次都有可观测日志。
test('连续空内容不会几秒就放弃：重试到上限、耗时可见、逐次打 [retry] 日志', async () => {
  let calls = 0;
  const warns = [];
  const fake = await startFake((req, res) => {
    req.resume();
    req.on('end', () => {
      calls += 1;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content: '' } }] }));
    });
  });
  try {
    const client = makeClient(fake.url, {
      retryBudgetMs: 2000,
      retryMaxAttempts: 4,
      retryDelaysMs: [40, 60, 80, 100],
      retryJitter: 0,
    });
    client.logger = { warn: (m) => warns.push(String(m)), debug() {}, error() {}, info() {} };
    const started = Date.now();
    await assert.rejects(() => client.complete(prompt), (err) => err.code === 'empty');
    const elapsed = Date.now() - started;
    assert.equal(calls, 4, '连续空内容必须真的重试到次数上限，不能第一次就兜底');
    assert.ok(elapsed >= 150, '重试要有真实退避耗时，不能第一次失败就立刻返回');
    assert.ok(
      warns.filter((m) => m.includes('[retry]') && m.includes('回复生成')).length >= 3,
      '每次重试都要留可观测日志，否则用户只会看到「7 秒就失败」'
    );
  } finally { await fake.close(); }
});

// 2026-11-17 用户反馈：「怎么重试一次就超时了」。原因是 45s 单次超时 + 90s 总预算，
// 两次就刚好用光，看起来像「只重试一次」。这里锁住「默认预算至少装得下 3 次完整尝试」。
test('默认配置至少能装下 3 次完整尝试', () => {
  const { DEFAULT_CONFIG } = require('../src/config');
  const ds = DEFAULT_CONFIG.deepseek;
  const backoff = 2000 + 4000; // 前两次退避
  const fits = (ds.timeoutMs * 3) + backoff;
  assert.ok(ds.timeoutMs <= 40000, '单次超时不该高于 40s：' + ds.timeoutMs);
  assert.ok(fits <= ds.retryBudgetMs, `预算 ${ds.retryBudgetMs}ms 装不下 3 次尝试（需要 ${fits}ms）`);
  assert.ok(ds.retryBudgetMs < 150000, '总预算必须小于桥接 150s 的 HTTP 超时');
});

test('上游一直不响应时，确实会试到 3 次以上', async () => {
  const server = http.createServer((req, res) => {
    req.resume(); // 故意不响应，模拟上游挂住
    res.on('close', () => { /* noop */ });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  let hits = 0;
  server.on('request', () => { hits++; });
  try {
    const client = makeClient(`http://127.0.0.1:${server.address().port}`, {
      timeoutMs: 80,
      retryBudgetMs: 300,
      retryMaxAttempts: 6,
      retryDelaysMs: [1, 1, 1, 1],
      retryJitter: 0,
    });
    await assert.rejects(() => client.complete(prompt), (err) => err.code === 'timeout');
    assert.ok(hits >= 3, '应当至少尝试 3 次，实际 ' + hits);
  } finally {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
  }
});

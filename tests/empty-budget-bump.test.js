'use strict';

/**
 * 空回复 + finish_reason=length（思考吃光预算）时，客户端应把 max_tokens 翻倍重试，
 * 而不是用同一份小预算空转到次数用完。
 *
 * 依据 2026-11-14 17:32–17:43 的真实故障：上游连续返回 200 + content 空，
 * 每条消息重试 6 次全空，兜底文案「没听清 再说一遍」在群里刷屏。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const { DeepSeekClient } = require('../src/llm');

function startFake(handler) {
  const server = http.createServer(handler);
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({ url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => server.close(r)) });
    });
  });
}

function makeClient(url) {
  return new DeepSeekClient({
    logger: null,
    config: {
      deepseek: {
        apiKey: 'sk-test-1234567890',
        baseUrl: url,
        model: 'fake-model',
        temperature: 0.85,
        maxTokens: 700,
        timeoutMs: 5000,
        retryDelaysMs: [1, 1, 1, 1],
        retryJitter: 0,
        retryBudgetMs: 20000,
        retryMaxAttempts: 4,
      },
      paths: { settingsFile: path.join(os.tmpdir(), 'whale-bump-none-' + Math.random() + '.json') },
      env: {},
      persona: { name: '鲲鲲' },
    },
  });
}

const prompt = { system: '你是群友', turns: [{ role: 'user', content: '在吗' }] };

test('空回复 + finish=length 时把 max_tokens 翻倍再试，第二次拿到正文', async () => {
  const budgets = [];
  const fake = await startFake((req, res) => {
    let raw = '';
    req.on('data', (d) => { raw += d; });
    req.on('end', () => {
      const body = JSON.parse(raw);
      budgets.push(body.max_tokens);
      if (budgets.length === 1) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          id: 'fake-1',
          choices: [{ index: 0, finish_reason: 'length', message: { role: 'assistant', content: '' } }],
          usage: { prompt_tokens: 5000, completion_tokens: body.max_tokens, total_tokens: 5000 + body.max_tokens },
        }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        id: 'fake-2',
        choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: '哦 在呢' } }],
        usage: { prompt_tokens: 5000, completion_tokens: 12, total_tokens: 5012 },
      }));
    });
  });

  try {
    const text = await makeClient(fake.url).complete(prompt);
    assert.equal(text, '哦 在呢');
    assert.equal(budgets.length, 2);
    assert.equal(budgets[0], 700, '第一次用配置里的 700');
    assert.equal(budgets[1], 2000, '第二次至少放宽到保守档 2000');
  } finally {
    await fake.close();
  }
});

test('空回复但不是 length（纯抖动）时不乱加预算，只按退避重试', async () => {
  const budgets = [];
  const fake = await startFake((req, res) => {
    let raw = '';
    req.on('data', (d) => { raw += d; });
    req.on('end', () => {
      const body = JSON.parse(raw);
      budgets.push(body.max_tokens);
      if (budgets.length === 1) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          id: 'fake-1',
          choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: '' } }],
          usage: { prompt_tokens: 5000, completion_tokens: 0, total_tokens: 5000 },
        }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        id: 'fake-2',
        choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: '嗯' } }],
        usage: { prompt_tokens: 5000, completion_tokens: 2, total_tokens: 5002 },
      }));
    });
  });

  try {
    const text = await makeClient(fake.url).complete(prompt);
    assert.equal(text, '嗯');
    assert.equal(budgets[0], 700);
    assert.equal(budgets[1], 2000, 'safe 档仍是 2000，不会因为空回复无限放大');
  } finally {
    await fake.close();
  }
});

test('空回复照样跑满重试次数，但用短退避（不再空等几十秒）', async () => {
  let calls = 0;
  const fake = await startFake((req, res) => {
    req.resume();
    req.on('end', () => {
      calls++;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        id: 'fake-empty',
        choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant' } }],
        usage: { prompt_tokens: 5000, completion_tokens: 6, total_tokens: 5006 },
      }));
    });
  });

  try {
    const client = makeClient(fake.url);
    const started = Date.now();
    await assert.rejects(() => client.complete(prompt), (err) => err && err.code === 'empty');
    const elapsed = Date.now() - started;
    assert.equal(calls, 4, '仍然要跑满 retryMaxAttempts（不破坏「别几秒就放弃」的契约）');
    assert.ok(elapsed >= 2000, '要有真实退避，不能瞬间返回，实际 ' + elapsed + 'ms');
    assert.ok(elapsed < 9000, '但退避要短，不许再空等几十秒，实际 ' + elapsed + 'ms');
  } finally {
    await fake.close();
  }
});

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const { DeepSeekClient, LlmError, parseSseLines } = require('../src/llm');

function startFake(handler) {
  const server = http.createServer(handler);
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({
        url: `http://127.0.0.1:${server.address().port}`,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

function makeClient(url, { apiKey = 'sk-test-1234567890' } = {}) {
  return new DeepSeekClient({
    logger: null,
    config: {
      deepseek: {
        apiKey,
        baseUrl: url,
        model: 'deepseek-chat',
        temperature: 1.2,
        maxTokens: 200,
        timeoutMs: 5000,
      },
      paths: { settingsFile: path.join(os.tmpdir(), 'whale-settings-none-' + Math.random() + '.json') },
      env: {},
      persona: { name: '鲸鲸' },
    },
  });
}

test('非流式请求能拿到回复文本', async () => {
  let seen = null;
  const fake = await startFake((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      seen = JSON.parse(body);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content: '咕噜~ 收到啦' } }] }));
    });
  });
  const client = makeClient(fake.url);
  const text = await client.complete({
    system: '你是鲸鲸',
    turns: [{ role: 'user', content: '在吗' }],
  });
  assert.equal(text, '咕噜~ 收到啦');
  assert.equal(seen.model, 'deepseek-chat');
  assert.equal(seen.messages[0].role, 'system');
  assert.equal(seen.messages[1].content, '在吗');
  assert.equal(seen.stream, false);
  await fake.close();
});

test('流式请求能拼出完整回复', async () => {
  const fake = await startFake((req, res) => {
    req.resume();
    req.on('end', () => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write('data: {"choices":[{"delta":{"content":"咕"}}]}\n\n');
      res.write('data: {"choices":[{"delta":{"content":"噜"}}]}\n\n');
      res.write('data: {"choices":[{"delta":{"content":"~"}}]}\n\n');
      res.write('data: [DONE]\n\n');
      res.end();
    });
  });
  const client = makeClient(fake.url);
  const parts = [];
  for await (const piece of client.stream({ system: 's', turns: [{ role: 'user', content: 'hi' }] })) {
    parts.push(piece);
  }
  assert.equal(parts.join(''), '咕噜~');
  await fake.close();
});

test('API Key 错误会变成鲸鱼娘口吻的提示', async () => {
  const fake = await startFake((req, res) => {
    req.resume();
    req.on('end', () => {
      res.writeHead(401, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'invalid api key' } }));
    });
  });
  const client = makeClient(fake.url, { apiKey: 'sk-bad' });
  await assert.rejects(
    () => client.complete({ system: 's', turns: [{ role: 'user', content: 'hi' }] }),
    (err) => {
      assert.ok(err instanceof LlmError);
      assert.equal(err.status, 401);
      assert.match(err.userMessage, /钥匙|Key/i);
      return true;
    }
  );
  await fake.close();
});

test('没填 Key 时是演示模式，不会发请求', () => {
  const client = makeClient('https://api.deepseek.com', { apiKey: '' });
  assert.equal(client.isMock, true);
  assert.equal(client.describe().mock, true);
  assert.equal(client.describe().keyMasked, '');
});

test('本地地址不需要 Key，不算演示模式', () => {
  const client = makeClient('http://127.0.0.1:11434/v1', { apiKey: '' });
  assert.equal(client.needsKey, false);
  assert.equal(client.isMock, false);
});

test('临时 5xx 会有限重试并在恢复后返回回复', async () => {
  let calls = 0;
  const fake = await startFake((req, res) => {
    req.resume();
    req.on('end', () => {
      calls += 1;
      if (calls < 4) {
        res.writeHead(502, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'temporary upstream failure' } }));
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content: '第四次接通了' } }] }));
    });
  });
  try {
    const client = makeClient(fake.url);
    client.retryDelaysMs = [1, 1, 1];
    const text = await client.complete({ system: 's', turns: [{ role: 'user', content: 'hi' }] });
    assert.equal(text, '第四次接通了');
    assert.equal(calls, 4);
  } finally {
    await fake.close();
  }
});

test('首次请求 timeout 后会重试，而不是立即落失败回复', async () => {
  let calls = 0;
  const fake = await startFake((req, res) => {
    req.resume();
    req.on('end', () => {
      calls += 1;
      if (calls === 1) {
        setTimeout(() => {
          if (!res.destroyed) res.end(JSON.stringify({ choices: [{ message: { content: '迟到的响应' } }] }));
        }, 90);
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content: '超时后接通了' } }] }));
    });
  });
  try {
    const client = makeClient(fake.url);
    client.timeoutMs = 25;
    client.retryDelaysMs = [1, 1, 1];
    const text = await client.complete({ system: 's', turns: [{ role: 'user', content: 'hi' }] });
    assert.equal(text, '超时后接通了');
    assert.equal(calls, 2);
  } finally {
    await fake.close();
  }
});

test('多模态请求遇到 5xx 会退避重试，成功后返回同一图片请求结果', async () => {
  let calls = 0;
  let receivedImage = false;
  const fake = await startFake((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      calls += 1;
      const payload = JSON.parse(body);
      receivedImage = payload.messages[0].content.some((part) => part.type === 'image_url');
      if (calls === 1) {
        res.writeHead(503, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'temporary vision upstream failure' } }));
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content: '图中有一只猫' } }] }));
    });
  });
  try {
    const client = makeClient(fake.url);
    client.retryDelaysMs = [1, 1, 1];
    const text = await client.completeMessages([{ role: 'user', content: [
      { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AAAA' } },
      { type: 'text', text: '请描述图片' },
    ] }]);
    assert.equal(text, '图中有一只猫');
    assert.equal(calls, 2);
    assert.equal(receivedImage, true);
  } finally { await fake.close(); }
});

test('多模态请求 timeout 会重试，非重试错误不会重复发图', async () => {
  let calls = 0;
  const fake = await startFake((req, res) => {
    req.resume();
    req.on('end', () => {
      calls += 1;
      if (calls === 1) return;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content: '重试成功' } }] }));
    });
  });
  try {
    const client = makeClient(fake.url);
    client.timeoutMs = 25;
    client.retryDelaysMs = [1, 1, 1];
    const result = await client.completeMessages([{ role: 'user', content: [{ type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AAAA' } }] }]);
    assert.equal(result, '重试成功');
    assert.equal(calls, 2);
  } finally { await fake.close(); }

  let rejectedCalls = 0;
  const rejected = await startFake((req, res) => {
    req.resume();
    req.on('end', () => {
      rejectedCalls += 1;
      res.writeHead(401, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'invalid api key' } }));
    });
  });
  try {
    const client = makeClient(rejected.url);
    client.retryDelaysMs = [1, 1, 1];
    await assert.rejects(() => client.completeMessages([{ role: 'user', content: [{ type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AAAA' } }] }]), (err) => err.status === 401);
    assert.equal(rejectedCalls, 1);
  } finally { await rejected.close(); }
});

test('多模态重试达到硬上限后停止，不再重复上传图片', async () => {
  let calls = 0;
  const fake = await startFake((req, res) => {
    req.resume();
    req.on('end', () => {
      calls += 1;
      res.writeHead(502, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'upstream unavailable' } }));
    });
  });
  try {
    const client = makeClient(fake.url);
    client.retryDelaysMs = [1, 1, 1];
    client.retryMaxAttempts = 4; // 显式收窄上限，验证「最多 N 次」的硬闸门仍可配置
    await assert.rejects(() => client.completeMessages([{ role: 'user', content: [{ type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AAAA' } }] }]), (err) => err.status === 502);
    assert.equal(calls, 4);
  } finally { await fake.close(); }
});

test('多模态请求在退避期间被中止后不再重发图片', async () => {
  let calls = 0;
  const fake = await startFake((req, res) => {
    req.resume();
    req.on('end', () => {
      calls += 1;
      res.writeHead(503, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'temporary vision failure' } }));
    });
  });
  try {
    const client = makeClient(fake.url);
    client.retryDelaysMs = [1000, 1000, 1000];
    const controller = new AbortController();
    const pending = client.completeMessages([{ role: 'user', content: [{ type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AAAA' } }] }], { signal: controller.signal });
    setTimeout(() => controller.abort(), 40);
    await assert.rejects(pending, (err) => err.code === 'aborted');
    assert.equal(calls, 1);
  } finally { await fake.close(); }
});

 test('SSE 解析兼容多行 data 和 CRLF', () => {
  const buffer = 'data: {"a":1}\r\n\r\ndata: {"b":2}\r\n\r\n';
  assert.deepEqual(parseSseLines(buffer), ['{"a":1}', '{"b":2}']);
  assert.deepEqual(parseSseLines('data: [DONE]\n\n'), ['[DONE]']);
});

test('payload 会带上温度、max_tokens 和系统提示', () => {
  const client = makeClient('http://127.0.0.1:1');
  const payload = client.buildPayload({ system: 'sys', turns: [{ role: 'user', content: 'hi' }] });
  assert.equal(payload.messages[0].content, 'sys');
  assert.equal(payload.temperature, 1.2);
  assert.equal(payload.max_tokens, 200);
  assert.equal(client.endpoint(), 'http://127.0.0.1:1/chat/completions');
});

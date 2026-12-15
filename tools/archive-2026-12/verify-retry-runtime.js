'use strict';

/**
 * 在目标机器上验证「运行时代码 + 运行时配置」是否真的会重试。
 *
 * 用法：
 *   node tools/verify-retry-runtime.js <llm.js 绝对路径> [config.js 绝对路径]
 *
 * 本机跑：node tools/verify-retry-runtime.js "$(pwd)/src/llm.js" "$(pwd)/src/config.js"
 * 生产跑：node D:/whale-girl/data/verify-retry-runtime.js D:/whale-girl/src/llm.js D:/whale-girl/src/config.js
 *
 * 只起一个 127.0.0.1 的假上游，不改任何配置文件、不发微信、不碰生产模型设置。
 * 模拟中转站最典型的故障：连续 3 次 HTTP 200 但 content 为空，第 4 次才正常。
 */
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const llmPath = process.argv[2] || path.join(__dirname, '..', 'src', 'llm.js');
const configPath = process.argv[3] || '';
const configJsonPath = process.argv[4] || '';

async function main() {
  const { DeepSeekClient } = require(llmPath);

  // 1) 只读地还原 deepMerge(DEFAULT_CONFIG, config.json) 的结果。
  //    不调用 loadConfig()：它会顺手写回 config.json，验收脚本不该有副作用。
  let runtimeDefaults = null;
  if (configPath && configJsonPath) {
    try {
      const { DEFAULT_CONFIG } = require(configPath);
      const raw = JSON.parse(fs.readFileSync(configJsonPath, 'utf8').replace(/^\uFEFF/, ''));
      const override = (raw && raw.deepseek) || {};
      const d = DEFAULT_CONFIG.deepseek;
      runtimeDefaults = {
        retryBudgetMs: override.retryBudgetMs ?? d.retryBudgetMs,
        retryMaxAttempts: override.retryMaxAttempts ?? d.retryMaxAttempts,
        retryDelaysMs: override.retryDelaysMs ?? d.retryDelaysMs,
        retryJitter: override.retryJitter ?? d.retryJitter,
        timeoutMs: override.timeoutMs ?? d.timeoutMs,
        model: override.model ?? d.model,
        source: 'deepMerge(DEFAULT_CONFIG, ' + path.basename(configJsonPath) + ')',
      };
    } catch (err) {
      runtimeDefaults = { error: String(err && err.message || err) };
    }
  }

  // 2) 假上游：前 3 次 200 空内容，第 4 次给正常文本。
  let calls = 0;
  const logs = [];
  const server = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      calls += 1;
      const content = calls < 4 ? '' : '生产环境重试成功';
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content }, finish_reason: 'stop' }] }));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = 'http://127.0.0.1:' + server.address().port;

  const client = new DeepSeekClient({
    logger: { warn: (m) => logs.push(String(m)), debug() {}, error() {}, info() {} },
    config: {
      deepseek: {
        apiKey: 'sk-probe-not-real',
        baseUrl: url,
        model: 'fake-model',
        temperature: 0.9,
        maxTokens: 100,
        timeoutMs: 3000,
        // 故意不传 retryBudgetMs / retryMaxAttempts：验证 DEFAULT_CONFIG 的默认值。
        // 退避数组调短，只是为了这条验收脚本几秒内跑完。
        retryDelaysMs: [60, 90, 120, 150, 180],
        retryJitter: 0,
      },
      paths: { settingsFile: path.join(os.tmpdir(), 'wg-retry-probe-' + process.pid + '.json') },
      env: {},
      persona: { name: '鲸鲸' },
    },
  });

  const started = Date.now();
  let result;
  let errorCode = null;
  try {
    result = await client.complete({ system: '你是鲸鲸', turns: [{ role: 'user', content: '在吗' }] });
  } catch (err) {
    result = null;
    errorCode = (err && err.code) || String(err && err.message || err);
  }
  const elapsedMs = Date.now() - started;
  server.close();

  const retryLogs = logs.filter((m) => m.includes('[retry]'));
  const output = {
    nodeVersion: process.version,
    llmPath,
    runtimeDefaults,
    clientBudgetMs: client.retryBudgetMs,
    clientMaxAttempts: client.retryMaxAttempts,
    calls,
    elapsedMs,
    result,
    errorCode,
    retryLogCount: retryLogs.length,
    retryLogs,
    verdict: calls >= 4 && result === '生产环境重试成功' && retryLogs.length >= 3
      ? 'PASS: 空内容确实触发重试，第 4 次才拿到文本'
      : 'FAIL: 仍在第一次失败后就放弃',
  };
  console.log(JSON.stringify(output, null, 2));
  process.exitCode = output.verdict.startsWith('PASS') ? 0 : 1;
}

main().catch((err) => {
  console.error('FATAL', err && err.stack || err);
  process.exitCode = 2;
});

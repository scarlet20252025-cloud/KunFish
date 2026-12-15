'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { startServer } = require('../server');

test('config watcher preserves the saved persona over legacy config persona fields', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-persona-watch-'));
  fs.mkdirSync(path.join(root, 'data'), { recursive: true });
  fs.writeFileSync(path.join(root, 'config.json'), JSON.stringify({
    server: { port: 0, host: '127.0.0.1', openBrowser: false },
    log: { level: 'error' },
    persona: { personality: '旧配置人格', appearance: '旧配置外貌' },
  }));
  fs.writeFileSync(path.join(root, 'data', 'persona.json'), JSON.stringify({
    personality: '用户保存的人格',
    appearance: '用户保存的外貌',
    customPrompt: '用户保存的自定义提示词',
  }));

  const app = await startServer({ root, env: { WHALE_LOG_FILE: '' }, port: 0, openBrowser: false, watchConfig: true });
  try {
    assert.equal(app.runtime.config.persona.personality, '用户保存的人格');
    fs.writeFileSync(path.join(root, 'config.json'), JSON.stringify({
      server: { port: 0, host: '127.0.0.1', openBrowser: false },
      log: { level: 'warn' },
      persona: { personality: '旧配置人格', appearance: '旧配置外貌' },
    }));

    const deadline = Date.now() + 3000;
    while (Date.now() < deadline && app.runtime.config.log.level !== 'warn') {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    assert.equal(app.runtime.config.log.level, 'warn', 'watcher should load unrelated config changes');
    assert.equal(app.runtime.config.persona.personality, '用户保存的人格');
    assert.equal(app.runtime.config.persona.appearance, '用户保存的外貌');
    assert.equal(app.runtime.config.persona.customPrompt, '用户保存的自定义提示词');
  } finally {
    await app.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

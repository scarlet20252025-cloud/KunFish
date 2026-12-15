'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { agentStatusPayload } = require('../server');
const root = path.resolve(__dirname, '..');

test('Agent status is read-only and never pretends WorkBuddy is executable', () => {
  const config = { persona: { name: '鲲鲲' }, deepseek: { provider: 'custom', model: 'gpt-6.1-terra', apiKey: 'test-key-12345678' }, paths: { settingsFile: path.join(require('node:os').tmpdir(), 'agent-test-settings.json') } };
  const llm = { isMock: false, provider: 'custom', model: 'gpt-6.1-terra', hasKey: true };
  const runtime = {
    config,
    llm,
    bot: {},
    gateways: new Map(),
    startedAt: Date.now() - 1000,
    version: '3.9',
    store: { summary: () => ({ sessions: 0, messages: 0, notes: 0, totalMessages: 0, totalReplies: 0 }) },
  };
  const out = agentStatusPayload(runtime);
  assert.equal(out.ok, true);
  assert.equal(out.workbuddy.state, 'unauthenticated');
  assert.equal(out.workbuddy.available, false);
  assert.equal(out.workbuddy.canExecute, false);
  assert.equal(out.capabilities.execute, false);
  assert.equal(out.capabilities.fileWrite, false);
  assert.equal(out.capabilities.messageSend, false);
  assert.deepEqual(out.jobs, []);
  assert.deepEqual(out.approvals, []);
});

test('Agent page and route exist without replacing business pages', () => {
  const page = fs.readFileSync(path.join(root, 'web', 'agent.html'), 'utf8');
  const css = fs.readFileSync(path.join(root, 'web', 'assets', 'agent.css'), 'utf8');
  const nav = fs.readFileSync(path.join(root, 'web', 'assets', 'whale-nav.js'), 'utf8');
  const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  assert.match(page, /api\/agent\/status/);
  assert.match(page, /未连接|未认证/);
  assert.match(page, /canExecute/);
  assert.match(css, /agent-main/);
  assert.match(nav, /['"]\/agent['"]/);
  assert.match(server, /urlPath === '\/agent' \? 'agent\.html'/);
  assert.match(server, /pathname === '\/api\/agent\/status'/);
});

test('WorkBuddy login entry uses only the fixed official login command', () => {
  const page = fs.readFileSync(path.join(root, 'web', 'agent.html'), 'utf8');
  const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  assert.match(page, /api\/agent\/login/);
  assert.match(server, /pathname === '\/api\/agent\/login' && method === 'POST'/);
  assert.match(server, /\['\/d', '\/c', 'start', '""', 'codebuddy', '\/login'\]/);
  assert.doesNotMatch(server, /body\.command|body\.args|body\.password/);
});


test('Agent execution gate is registered disabled by default', () => {
  const features = require('../src/features');
  const entry = features.REGISTRY.find((x) => x.key === 'agentWorkbench');
  assert.ok(entry);
  assert.equal(entry.default, false);
  assert.equal(entry.path, 'features.agentWorkbench');
});

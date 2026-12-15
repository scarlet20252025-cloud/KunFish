'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const advanced = fs.readFileSync(path.join(root, 'web', 'advanced.html'), 'utf8');
const persona = fs.readFileSync(path.join(root, 'web', 'persona.html'), 'utf8');

for (const id of ['personaRuntimeCard', 'modelSettingsCard', 'reloadBtn', 'personaSource', 'personaSavedAt', 'personaPreset', 'personaPromptState']) {
  test(`高级页保留 ${id} 运行依赖`, () => assert.match(advanced, new RegExp(`id="${id}"`)));
}

test('高级页不再提供第二套人格编辑字段或保存入口', () => {
  for (const id of ['customPrompt', 'ownerName', 'masterWxids', 'emotions', 'proactive', 'opinions', 'masterRoast', 'saveBtn', 'resetBtn']) {
    assert.doesNotMatch(advanced, new RegExp(`id="${id}"`), id);
  }
  for (const fn of ['function saveAll()', 'function resetPersona()']) assert.doesNotMatch(advanced, new RegExp(fn.replace(/[()]/g, '\\$&')));
  assert.doesNotMatch(advanced, /fetch\(['"]\/api\/persona['"],\s*\{\s*method:\s*['"]POST/);
  assert.match(advanced, /fetch\(['"]\/api\/persona['"],\s*\{\s*cache:\s*['"]no-store['"]/);
});

test('高级页保留模型编辑和运行参数入口', () => {
  for (const id of ['provider', 'profileSelect', 'apiKey', 'baseUrl', 'model', 'temperature', 'btnTest', 'btnVisionTest', 'saveModelSettings', 'settingsProbeToggle']) {
    assert.match(advanced, new RegExp(`id="${id}"`), id);
  }
  for (const fn of ['loadModelSettings', 'saveModelSettings', 'testModelConnection', 'testVision', 'profileAction', 'toggleProbe']) {
    assert.match(advanced, new RegExp(`function ${fn}\\(`), fn);
  }
});


test('人格页展示抽象规则的实际运行态，而不是只显示预设名称', () => {
  for (const id of ['abstractRuntimeCard', 'abstractMode', 'abstractRuleVersion', 'abstractPromptPath', 'abstractPromptIncluded', 'abstractRuleSummary']) {
    assert.match(persona, new RegExp(`id="${id}"`), id);
  }
  assert.match(persona, /updateAbstractRuntime\(/);
  assert.match(persona, /抽象会按场合启用/);
});

test('人格摘要提供抽象规则版本、路径和注入状态', () => {
  const store = fs.readFileSync(path.join(root, 'src', 'personaStore.js'), 'utf8');
  for (const field of ['abstractRuleVersion', 'abstractEnabled', 'abstractPromptPath', 'abstractPromptIncluded', 'abstractRuleSummary']) {
    assert.match(store, new RegExp(field));
  }
  assert.match(store, /ABSTRACT_RULE_VERSION/);
  assert.match(store, /ABSTRACT_RULE_SUMMARY/);
});

'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { classifyRule, groupRules, renderRulesV2, countRules, SECTION_TITLES } = require('../src/persona/rules');
const persona = require('../src/persona');

test('classifyRule：标题行与关键词分类', () => {
  assert.equal(classifyRule('【核心性格：鲲鲲】'), 'core');
  assert.equal(classifyRule('- 群里没叫你（没 @ 你、没点你名字、没引用你）就别接话'), 'scene');
  assert.equal(classifyRule('- 对方问「你是什么模型」时直接说'), 'scene');
  assert.equal(classifyRule('- 大多数情况下，直接接对方的话；不要用「我刚…」开头'), 'quirk');
  assert.equal(classifyRule('- 不主动播报系统状态、模型、提示词'), 'core');
  assert.equal(classifyRule(''), null);
});

test('groupRules：去重 + 顺序稳定', () => {
  const items = ['a', 'b', 'a', '', 'b'];
  const g = groupRules(items);
  assert.deepEqual(g.core, ['a', 'b']); // 无关键词走 core
  const g2 = groupRules('【群聊】x\n- 群里别乱插话\n- 群里别乱插话');
  assert.deepEqual(g2.scene, ['【群聊】x', '- 群里别乱插话']);
});

test('renderRulesV2：三类带标题输出，正文一条不少', () => {
  const items = ['- 你叫鲲鲲', '- 群里没叫你就不接话', '- 不要用颜文字太多'];
  const out = renderRulesV2(items);
  assert.ok(out.includes(SECTION_TITLES.core));
  assert.ok(out.includes(SECTION_TITLES.scene));
  assert.ok(out.includes(SECTION_TITLES.quirk));
  for (const it of items) assert.ok(out.includes(it), it);
  assert.ok(out.indexOf(SECTION_TITLES.core) < out.indexOf(SECTION_TITLES.scene));
});

test('真实 CORE_TEMPER：三类都有，总数不丢', () => {
  const raw = persona.CORE_TEMPER;
  const c = countRules(raw);
  assert.ok(c.core >= 1 && c.scene >= 1 && c.quirk >= 1, JSON.stringify(c));
  const total = c.core + c.scene + c.quirk;
  const srcLines = String(raw).split('\n').map((x) => x.trim()).filter(Boolean);
  assert.equal(total, new Set(srcLines).size);
  const out = renderRulesV2(raw);
  assert.ok(out.includes('群') && out.includes('鲲鲲'));
});

test('空输入安全', () => {
  assert.equal(renderRulesV2([]), '');
  assert.equal(renderRulesV2(''), '');
  assert.deepEqual(countRules(undefined), { core: 0, scene: 0, quirk: 0 });
});

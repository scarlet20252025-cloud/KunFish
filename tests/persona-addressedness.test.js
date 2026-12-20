'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { ruleGate, parseJudge, judgeAddressedness, buildMembersHint } = require('../src/persona/addressedness');

const AL = ['鲲鲲', '大肥鱼', '肥鱼'];

test('ruleGate：硬信号（@她/叫她/引用她）直接 speak', () => {
  assert.equal(ruleGate({ text: '在吗', atMe: true }).decided, 'speak');
  assert.equal(ruleGate({ text: '鲲鲲你在干嘛', aliases: AL }).decided, 'speak');
  assert.equal(ruleGate({ text: '这是啥', replyToBot: true }).decided, 'speak');
  assert.equal(ruleGate({ text: '大肥鱼出来', aliases: AL }).reason, 'named_me');
});

test('ruleGate：明确对别人说 → silent', () => {
  assert.equal(ruleGate({ text: '这个给你', mentionedNames: ['xuxu'] }).decided, 'silent');
  assert.equal(ruleGate({ text: '你试试能不能用', replyToName: 'xuxu', aliases: AL }).decided, 'silent');
});

test('ruleGate：模糊（有“你”/问句/普通闲聊）→ unknown 交给 judge', () => {
  assert.equal(ruleGate({ text: '你在干嘛', aliases: AL }).decided, 'unknown');
  assert.equal(ruleGate({ text: '这图是什么', aliases: AL }).decided, 'unknown');
  assert.equal(ruleGate({ text: '今天风挺大的', aliases: AL }).decided, 'unknown');
  // 引用的是她自己 —— 应算 speak（rName 含别名）
  assert.equal(ruleGate({ text: '哈哈', replyToName: '鲲鲲', aliases: AL }).decided, 'speak');
});

test('parseJudge：合法 / 代码块 / 垃圾 → unknown,0', () => {
  assert.deepEqual(parseJudge('{"addressed_to":"me","confidence":0.9}').addressedTo, 'me');
  assert.equal(parseJudge('```json\n{"addressed_to":"other","confidence":1.2}\n```').confidence, 1);
  assert.equal(parseJudge('不是 JSON').addressedTo, 'unknown');
  assert.equal(parseJudge('').confidence, 0);
});

test('judgeAddressedness：阈值、错误 fail-open、无 judge 降级', async () => {
  const mk = (json) => async () => json;
  assert.equal((await judgeAddressedness({ text: '你觉得呢', judge: mk('{"addressed_to":"me","confidence":0.9}') })).speak, true);
  assert.equal((await judgeAddressedness({ text: '你觉得呢', judge: mk('{"addressed_to":"me","confidence":0.5}') })).speak, false);
  assert.equal((await judgeAddressedness({ text: '你觉得呢', judge: mk('{"addressed_to":"other","confidence":0.95}') })).speak, false);
  const err = await judgeAddressedness({ text: 'x', judge: async () => { throw new Error('net'); } });
  assert.equal(err.speak, false); assert.equal(err.reason, 'judge_error');
  const no = await judgeAddressedness({ text: 'x' });
  assert.equal(no.speak, false); assert.equal(no.reason, 'no_judge');
});

test('buildMembersHint 去重且截断', () => {
  const h = buildMembersHint({ speakers: ['xuxu', '哇哦', 'xuxu', ''] });
  assert.ok(h.includes('xuxu') && h.includes('哇哦'));
  assert.equal(h.split('、').length, 2);
});

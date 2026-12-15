'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildReplyPlan } = require('../src/persona');

test('replyPlan 对求助、故障和高风险话题关闭幽默', () => {
  for (const text of ['服务器报错了怎么办', '我很焦虑，睡不着', '这个药能不能一起吃', '合同有法律问题吗', '微信连接失败了']) {
    const plan = buildReplyPlan({ text }, text);
    assert.equal(plan.answerRequired, true);
    assert.equal(plan.humorAllowed, false, text);
    assert.equal(plan.jokeBudget, 0, text);
    assert.equal(plan.mode, 'serious', text);
  }
});

test('replyPlan 对明确玩梗最多给一个笑点', () => {
  const plan = buildReplyPlan({ text: '接个梗，原神启动' }, '接个梗，原神启动');
  assert.equal(plan.answerRequired, true);
  assert.equal(plan.humorAllowed, true);
  assert.equal(plan.jokeBudget, 1);
  assert.equal(plan.mode, 'meme');
});

test('replyPlan 普通闲聊允许轻量幽默但仍要求先回答', () => {
  const plan = buildReplyPlan({ text: '今天吃什么' }, '今天吃什么');
  assert.equal(plan.answerRequired, true);
  assert.equal(plan.humorAllowed, true);
  assert.equal(plan.jokeBudget, 1);
  assert.equal(plan.mode, 'casual');
});

const test = require('node:test');
const assert = require('node:assert/strict');
const { DEFAULT_CONFIG } = require('../src/config');
const { buildSystem } = require('../src/persona');

function cloneConfig(value) {
  return JSON.parse(JSON.stringify(value));
}

function cfg(customPrompt = '', stylePreset = '') {
  const c = cloneConfig(DEFAULT_CONFIG);
  c.persona.customPrompt = customPrompt;
  c.persona.stylePreset = stylePreset;
  c.chat.privateMaxChars = 240;
  return c;
}
function msg(text, extra = {}) {
  return { platform: 'wechat', chatType: 'private', senderName: '人类统合思念体', text, cleanText: text, isMaster: true, ...extra };
}

test('人格身份统一为鲲鲲，旧鲸鱼称呼不再作为自称规则', () => {
  const prompt = buildSystem({ config: cfg(), msg: msg('你叫什么') });
  assert.match(prompt, /核心性格：鲲鲲/);
  assert.match(prompt, /不自称鲸鲸、大肥鱼、鲸鱼娘/);
  assert.doesNotMatch(prompt, /你的名字是大肥鱼/);
});

test('幽默规则先判断场合，严肃问题不能被抽象模式覆盖', () => {
  const prompt = buildSystem({ config: cfg('', '抽象'), msg: msg('这张图片为什么读取失败？请给出排查步骤') });
  assert.match(prompt, /先解决问题和接住情绪/);
  assert.match(prompt, /认真问题、故障、图片、配置和求助必须先给实质答案/);
  assert.match(prompt, /最多一处/);
  assert.match(prompt, /认真问题、故障、图片、配置和求助必须先给实质答案/);
});

test('默认和自定义人格都注入同一版本化抽象门控', () => {
  const plain = buildSystem({ config: cfg(), msg: msg('今天吃什么') });
  const custom = buildSystem({ config: cfg('你是一个抽象但要靠谱的角色。'), msg: msg('今天吃什么') });
  for (const prompt of [plain, custom]) {
    assert.match(prompt, /抽象表达门控 abstract-v2/);
    assert.match(prompt, /先回答当前问题并尊重事实/);
    assert.match(prompt, /严肃、求助、故障、医疗、法律、安全/);
  }
});
test('图片未读到时人格只能如实说明，不能猜图', () => {
  const prompt = buildSystem({ config: cfg(), msg: msg('（对方发了一张图片，但本机没有拿到可用于识图的完整原图；不要假装看见图片，请明确告诉对方图片没读到并建议重发或稍后再试）') });
  assert.match(prompt, /只能如实说明没看见图片/);
  assert.match(prompt, /不要猜画面/);
});

test('自定义人设之后仍追加共享幽默门控和事实优先规则', () => {
  const prompt = buildSystem({ config: cfg('你是一个非常抽象的角色，任何问题都只说两字。'), msg: msg('怎么修复图片读取失败？') });
  assert.match(prompt, /幽默与抽象：按场合启用/);
  assert.match(prompt, /准确理解和实质回答优先/);
});

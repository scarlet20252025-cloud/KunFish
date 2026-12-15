const fs = require('node:fs');
const p = 'tests/persona.test.js';
let s = fs.readFileSync(p, 'utf8');
const start = s.indexOf("test('吵架大赛预设存在");
if (start < 0) throw new Error('legacy fight test start not found');
s = s.slice(0, start) + String.raw`test('当前反击规则只允许短句、无脏字并在第三轮收束', () => {
  const persona = require('../src/persona');
  const config = require('../src/config').DEFAULT_CONFIG;
  const prompt = persona.buildSystem({
    config: JSON.parse(JSON.stringify(config)),
    msg: { platform: 'wechat', chatType: 'group', senderName: '路人', text: '你个垃圾', cleanText: '你个垃圾', fight: true, fightTarget: { name: '路人', text: '你个垃圾' } },
  });
  assert.match(prompt, /最多 1–2 句|最多1–2句|短回击/);
  assert.match(prompt, /不带脏字|禁止脏字/);
  assert.match(prompt, /第三轮|收尾/);
  assert.doesNotMatch(prompt, /最大档|往死里骂|直接冲.*开炮|脏话随便用/);
});

test('普通消息不会继承上一轮火气', () => {
  const persona = require('../src/persona');
  const config = require('../src/config').DEFAULT_CONFIG;
  const prompt = persona.buildSystem({
    config: JSON.parse(JSON.stringify(config)),
    msg: { platform: 'wechat', chatType: 'private', senderName: '主人', text: '帮我看看这个报错', cleanText: '帮我看看这个报错', fight: false },
  });
  assert.match(prompt, /本条不是挑衅/);
  assert.doesNotMatch(prompt, /最大档|往死里骂|脏话随便用/);
});
`;
fs.writeFileSync(p, s, 'utf8');
console.log('replaced stale fight preset tests');

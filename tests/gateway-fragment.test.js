'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { Gateway } = require('../src/adapters/gateway');

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function makeGateway(seen) {
  const bot = {
    llm: { isMock: false },
    async handle(msg) {
      seen.push(msg);
      return { action: 'reply', reply: `收到：${msg.text}`, bubbles: [`收到：${msg.text}`] };
    },
  };
  return new Gateway({
    platform: 'wechat',
    options: {},
    bot,
    logger: { info() {}, warn() {}, error() {} },
  });
}

test('同一微信会话的连续逐字消息合并后只调用一次 bot', async () => {
  const seen = [];
  const gateway = makeGateway(seen);
  const first = gateway.handleInbound({ chat_id: 'room-1', sender_id: 'u-1', sender_name: '甲', text: '你', msg_id: 'm1' }, { local: true });
  await wait(50);
  const second = gateway.handleInbound({ chat_id: 'room-1', sender_id: 'u-1', sender_name: '甲', text: '好', msg_id: 'm2' }, { local: true });
  await wait(50);
  const third = gateway.handleInbound({ chat_id: 'room-1', sender_id: 'u-1', sender_name: '甲', text: '嘛', msg_id: 'm3' }, { local: true });
  const [a, b, c] = await Promise.all([first, second, third]);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].text, '你好嘛');
  assert.deepEqual(seen[0].coalescedMsgIds, ['m1', 'm2', 'm3']);
  assert.equal(a.reply, '收到：你好嘛');
  assert.equal(b.reason, 'coalesced_into_previous');
  assert.equal(c.reason, 'coalesced_into_previous');
});

test('普通短语、@、引用和媒体占位不会进入逐字聚合', async () => {
  const seen = [];
  const gateway = makeGateway(seen);
  const normal = await gateway.handleInbound({ chat_id: 'room-2', sender_id: 'u-2', text: '好啊' }, { local: true });
  const at = await gateway.handleInbound({ chat_id: 'room-2', sender_id: 'u-2', text: '@鲲鲲', at_me: true }, { local: true });
  const quoted = await gateway.handleInbound({ chat_id: 'room-2', sender_id: 'u-2', text: '你', reply_to_bot: true }, { local: true });
  const image = await gateway.handleInbound({ chat_id: 'room-2', sender_id: 'u-2', text: '[图片]' }, { local: true });
  assert.equal(seen.length, 4);
  assert.equal(normal.reply, '收到：好啊');
  assert.equal(at.reply, '收到：@鲲鲲');
  assert.equal(quoted.reply, '收到：你');
  assert.equal(image.reply, '收到：[图片]');
});

'use strict';

/**
 * 控制台日志可读性回归：
 * 不暴露 wxid、不截断用户消息、能看见鲲鲲回复、多行有缩进。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { formatLine, maskWechatIds, indentContinuation } = require('../src/logger');
const { shrinkForLog } = require('../src/adapters/gateway');

const gatewaySrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'adapters', 'gateway.js'), 'utf8');
const serverSrc = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');

test('日志里不出现用户的微信 ID', () => {
  assert.equal(maskWechatIds('wxid_o8kbgl7wfjsy12: 你好'), '你好');
  assert.equal(maskWechatIds('收到 群消息 阿螈：wxid_o8kbgl7wfjsy12: 你好'), '收到 群消息 阿螈：你好');
  assert.equal(maskWechatIds('对方 wxid_o8kbgl7wfjsy12 发来一张图'), '对方 wxid_*** 发来一张图');
});

test('用户消息完整输出，不再截断到 40 字', () => {
  const long = '这是一条很长的消息，'.repeat(12);
  const line = formatLine({ lv: 'info', text: `[wechat] 收到 群消息 阿螈：${long}`, ts: '2026-11-14 03:30:00' });
  assert.ok(line.includes(long), '完整消息必须原样出现');
  assert.ok(!line.includes('wxid_'), '不能出现原始 wxid');
  assert.match(line, /\[wechat\]/);
});

test('鲲鲲的回复会单独打成可读的一行', () => {
  const line = formatLine({ lv: 'info', text: '[reply] 鲲鲲 → 阿螈：这俩脑袋顶着色块，还挺无辜的', ts: '2026-11-14 03:30:00' });
  assert.match(line, /\[reply\] 鲲鲲 → 阿螈：这俩脑袋顶着色块/);
  assert.match(gatewaySrc, /\[reply\] 鲲鲲 → \$\{msg\.senderName\}：\$\{result\.reply\}/);
  assert.match(serverSrc, /\[reply\] 鲲鲲 → \$\{senderName\}：\$\{safeText\}/);
});

test('多行消息有续行缩进，不会看起来像另一条日志', () => {
  const out = indentContinuation('第一行\n第二行');
  assert.equal(out, '第一行\n    第二行');
});

test('收消息不再 slice(0, 40)，日志模块带标签配色与脱敏', () => {
  const received = gatewaySrc.slice(gatewaySrc.indexOf('收到 ${msg.chatType'), gatewaySrc.indexOf('收到 ${msg.chatType') + 220);
  assert.doesNotMatch(received, /slice\(0,\s*40\)/);
  const loggerSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'logger.js'), 'utf8');
  assert.match(loggerSrc, /TAG_COLORS/);
  assert.match(loggerSrc, /maskWechatIds/);
});

test('日志中心逐段高亮，不再是整行一个颜色', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'web', 'logs.html'), 'utf8');
  assert.match(html, /function highlight\(line\)/);
  assert.match(html, /l-level-info/);
  assert.match(html, /l-tag-wechat/);
  assert.match(html, /l-msg/);
  assert.doesNotMatch(html, /classify\(line\)/, '旧的整行分类必须移除');
  assert.doesNotMatch(html, /sp\.textContent = line/, '不能再把整行塞进单一颜色 span');
});

test('图片转写不再整段塞进日志，只留字数', () => {
  const long = '图中没有"对方/本人"的聊天内容，是美团页面，以下按画面从上到下、左到右转写：'.repeat(6);
  const line = `（对方发了一张图片，图里是：${long}）`;
  const out = shrinkForLog(line);
  assert.ok(out.length < 80, '整段转写必须被折叠');
  assert.match(out, /〔转写 \d+ 字，日志已省略〕/);
  assert.match(out, /（对方发了一张图片，图里是：/);
  assert.doesNotMatch(out, /美团页面/);
});

test('引用图片时折叠转写但保留尾部正文', () => {
  const long = '这是一张很长的截图转写内容，'.repeat(20);
  const line = `（回复 人类统合思念体：（一张图片，图里是：${long}））@鲲鲲 这是什么`;
  const out = shrinkForLog(line);
  assert.match(out, /〔转写 \d+ 字，日志已省略〕/);
  assert.match(out, /@鲲鲲 这是什么$/, '尾部用户真正说的话要留下');
  assert.doesNotMatch(out, /很长的截图转写内容这/);
});

test('短转写和普通消息原样保留', () => {
  const short = '（对方发了一张图片，图里是：一只黑猫）';
  assert.equal(shrinkForLog(short), short);
  assert.equal(shrinkForLog('晚上吃什么'), '晚上吃什么');
  assert.equal(shrinkForLog(''), '');
});

test('收消息与网页入口都走同一个折叠函数', () => {
  assert.match(gatewaySrc, /shrinkForLog\(msg\.text\)/);
  assert.match(serverSrc, /shrinkForLog\(text\)/);
});

test('日志文件超过 8MB 时启动轮转一份 .1', () => {
  const os = require('node:os');
  const { createLogger } = require('../src/logger');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-log-'));
  const file = path.join(dir, 'whale.log');
  fs.writeFileSync(file, Buffer.alloc(9 * 1024 * 1024, 0x61));
  const log = createLogger({ level: 'info', file });
  log.info('轮转之后的日志');
  assert.ok(fs.existsSync(file + '.1'), '超过 8MB 应转出 .1');
  assert.ok(fs.statSync(file + '.1').size >= 9 * 1024 * 1024);
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 60 });
});

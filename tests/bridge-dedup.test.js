'use strict';

/**
 * 引用不同图片时正文可能完全相同，去重必须看消息 id，不能只看文字。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const src = fs.readFileSync(path.join(__dirname, '..', 'examples', 'wechatauto_bridge.py'), 'utf8');

test('duplicate_guard 支持消息 id，并按 id 去重', () => {
  assert.match(src, /def duplicate_guard\(chat_username, sender, content, message_id=None\)/);
  assert.match(src, /ident = str\(message_id\)\.strip\(\) if message_id else str\(content or ""\)\.strip\(\)/);
});

test('调用去重时传入分片+local_id，两条不同引用不会被误杀', () => {
  assert.match(src, /_msg_ident = "%s:%s" % \(msg\.get\("shard"\) or "-", msg\.get\("local_id"\)\)/);
  assert.match(src, /duplicate_guard\(username, sender, content, _msg_ident\)/);
});

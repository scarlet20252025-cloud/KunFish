'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { sanitizePowerShellError } = require('../src/bridgeControl');

test('控制脚本的 CLIXML 进度流不能顶掉真正的错误信息', () => {
  const raw = '#< CLIXML\n<Objs Version="1.1.0.1"><Obj S="progress"><MS><AV>正在加载模块</AV></MS></Obj><S S="error">watchdog not disabled_x000D__x000A_</S></Objs>';
  const text = sanitizePowerShellError(raw);
  assert.match(text, /watchdog not disabled/);
  assert.doesNotMatch(text, /CLIXML|正在加载模块/);
});

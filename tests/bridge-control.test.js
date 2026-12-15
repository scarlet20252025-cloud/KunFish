'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
const controller = fs.readFileSync(path.join(root, 'src', 'bridgeControl.js'), 'utf8');
const page = fs.readFileSync(path.join(root, 'web', 'advanced.html'), 'utf8');

test('bridge control uses dedicated API, strict authorization, explicit confirmation and fresh health', () => {
  assert.match(server, /pathname === '\/api\/bridge\/control' && method === 'POST'/);
  assert.match(server, /bridgeControlAuthorized\(req, runtime\)/);
  assert.match(server, /bridgeControlAuthorized/);
  assert.match(server, /timingSafeEqual/);
  assert.match(controller, /Get-ScheduledTask -TaskName 'WhaleGirl-Bridge'/);
  assert.match(controller, /watchdog/i);
  assert.match(controller, /PAUSED/);
  assert.match(controller, /Start-ScheduledTask -TaskName 'WhaleGirl-Bridge'/);
  assert.match(controller, /lastSeenAt/);
  assert.match(controller, /uia === true/);
  assert.match(page, /bridgeStartBtn/);
  assert.match(page, /confirm\('启动微信桥接/);
  assert.match(page, /confirm\('重启微信桥接/);
  assert.match(page, /bridgeRefreshBtn/);
});

test('控制锁有租约且只读状态不被互斥，避免一次挂死永久 409', () => {
  assert.match(server, /bridgeControlBusyUntil/, '锁必须带到期时间，不能用裸布尔');
  assert.doesNotMatch(server, /bridgeControlBusy\s*=\s*true/, '不能再出现裸布尔置锁');
  assert.match(server, /action !== 'status'/, 'status 必须绕开互斥，控制卡住时仍可刷新状态');
  assert.match(server, /Promise\.race/, '控制操作必须有硬超时');
  assert.match(server, /leaseUntil/, '锁释放要按租约身份判断，不能被旧请求误清');
});

test('网页按钮在桥接正常运行时必须可用，失败要自愈并给出可诊断原因', () => {
  assert.doesNotMatch(controller, /不在后台强杀重启/, '不得恢复「只要进程在跑就拒绝重启」的死逻辑');
  assert.match(controller, /recoverAfterFailure/, '失败时必须恢复现场');
  assert.match(controller, /restartTask/, '失败时要重新拉起任务，不能把桥接留在暂停态');
  assert.match(controller, /alreadyRunning/, '已在运行时要给明确回报');
  assert.match(controller, /未达标：/, '等待超时要列出未通过的新实例核验项');
  assert.match(page, /holdUntil/, '报错要留住，不能被 5 秒轮询冲掉');
  assert.match(page, /alreadyRunning/, '前端要识别「已在运行」');
  assert.match(page, /AbortController/, '前端要有请求超时，不能无限转圈');
});

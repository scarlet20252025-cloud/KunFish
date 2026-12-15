'use strict';
/**
 * 桥接控制按钮的行为回归。
 *
 * 用户 2026-11-14 02:20 反馈：「高级页面的桥接这里，我手动启动和重启桥接都会失败，
 * 无法靠我手动开启，总是会报错提示」。两个真因都在控制链路，不在桥接本身：
 *   1) restart() 只要检测到「桥接进程仍在运行」就直接 409，而桥接正常时它当然一直在运行
 *      —— 于是网页上的重启按钮在设计上就永远不可能成功。
 *   2) 控制失败时无条件写 PAUSED 并停看门狗，点一次失败后桥接被永久暂停。
 *
 * 这里用可注入的 PowerShell / snapshot 假实现，验证按钮真正会走完 stop → start，
 * 以及失败时会把现场恢复成桥接能自己活回来的状态。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createWindowsBridgeController } = require(path.resolve(__dirname, '..', 'src', 'bridgeControl.js'));

const HEALTHY_HEARTBEAT = {
  online: true, uia: true, listener: true, accountOk: true,
  instanceId: 'new-instance', heartbeatSeq: 99, lastSeenSec: 1,
};

function healthyHeartbeat() {
  return { ...HEALTHY_HEARTBEAT, lastSeenAt: Date.now() };
}

function runningSnapshot(overrides = {}) {
  return {
    taskValid: true, interactive: true, taskState: 'Running', watchdogState: 'Ready',
    processValid: true, readyPid: 11940, readyAt: new Date().toISOString(),
    readyInstanceId: 'old-instance', readyAgeSec: 4, paused: false, ...overrides,
  };
}

function stoppedSnapshot() {
  return runningSnapshot({
    taskState: 'Ready', watchdogState: 'Disabled', processValid: false, readyPid: 0,
    readyInstanceId: '', readyAgeSec: 999,
  });
}

function newInstanceSnapshot(overrides = {}) {
  return runningSnapshot({
    taskState: 'Running', watchdogState: 'Disabled', readyPid: 22222,
    readyAt: new Date().toISOString(), readyInstanceId: 'new-instance', readyAgeSec: 1,
    ...overrides,
  });
}

/** 造一个控制器：记录所有 PowerShell 脚本，并按序提供 snapshot。 */
function makeController({ snapshots, heartbeat = healthyHeartbeat, readinessTimeoutMs = 3000 } = {}) {
  const scripts = [];
  let cursor = 0;
  const controller = createWindowsBridgeController({
    root: 'D:\\whale-girl',
    heartbeat,
    pollIntervalMs: 1,
    readinessTimeoutMs,
    runPowerShell: async (script) => { scripts.push(String(script)); return ''; },
    getSnapshot: async () => {
      const list = snapshots || [];
      const next = list[Math.min(cursor, list.length - 1)];
      cursor += 1;
      return typeof next === 'function' ? next() : next;
    },
  });
  return { controller, scripts, has: (needle) => scripts.some((s) => s.includes(needle)) };
}

test('桥接正常运行时点「启动」明确回报已在运行，且不会真的再拉起一次', async () => {
  const { controller, scripts } = makeController({ snapshots: [runningSnapshot()] });
  const result = await controller.start();
  assert.equal(result.ok, true);
  assert.equal(result.alreadyRunning, true);
  assert.match(result.message, /已在运行/);
  assert.ok(!scripts.some((s) => s.includes('Start-ScheduledTask')), '已运行时不应重复启动任务');
});

test('桥接健康但心跳异常时，「启动」给出具体原因并引导改用重启', async () => {
  const { controller } = makeController({
    snapshots: [runningSnapshot()],
    heartbeat: () => ({ ...healthyHeartbeat(), online: false, accountOk: false }),
  });
  const result = await controller.start();
  assert.equal(result.ok, false);
  assert.match(result.error, /心跳离线/);
  assert.match(result.error, /账号未确认/);
  assert.match(result.error, /重启桥接/);
});

test('桥接正常运行时点「重启」会走完停旧进程 → 重新拉起 → 新实例核验 → 恢复看门狗', async () => {
  const { controller, scripts, has } = makeController({
    snapshots: [
      runningSnapshot(),     // before：健康运行中
      stoppedSnapshot(),     // stop 之后：旧进程没了、看门狗已停用
      newInstanceSnapshot, newInstanceSnapshot, // startTask 需要连续两次稳定
      newInstanceSnapshot,
    ],
  });
  const result = await controller.restart();
  assert.equal(result.ok, true, '重启不应再被「进程仍运行」硬拒绝：' + String(result.error));
  assert.equal(result.status, 200);
  assert.equal(result.paused, undefined);
  assert.ok(has('Stop-Process'), '必须按 PID 归属校验后结束旧进程');
  assert.ok(has('Start-ScheduledTask -TaskName \'WhaleGirl-Bridge\''), '必须重新拉起桥接任务');
  assert.ok(has('Enable-ScheduledTask'), '成功后必须恢复看门狗');
  assert.equal(result.snapshot.readyPid, 22222);
  assert.ok(!String(result.error || '').includes('不在后台强杀'));
});

test('重启等待新实例核验超时后，清 PAUSED、恢复看门狗并重新拉起任务，不把桥接留在暂停态', async () => {
  const { controller, scripts, has } = makeController({
    snapshots: [runningSnapshot(), stoppedSnapshot, newInstanceSnapshot],
    heartbeat: () => ({ ...healthyHeartbeat(), online: false }),
    readinessTimeoutMs: 25,
  });
  const result = await controller.restart();
  assert.equal(result.ok, false);
  assert.equal(result.paused, false, '失败后不能把 PAUSED 留在磁盘上');
  assert.match(result.error, /心跳离线/, '错误里要带具体未达标项');
  // 恢复动作必须发生在抛错之前，且包含清 PAUSED / 恢复看门狗 / 重新拉起任务
  const recoverScripts = scripts.slice(-3).join('\n');
  assert.match(recoverScripts, /Remove-Item/, '必须清除 PAUSED');
  assert.match(recoverScripts, /Enable-ScheduledTask/, '必须恢复看门狗');
  assert.ok(has('Start-ScheduledTask -TaskName \'WhaleGirl-Bridge\''), '失败后也要让桥接能自己起来');
});

test('ready 文件只在启动时写一次，年龄超过 15 秒仍应被认作本次新实例', async () => {
  // 旧实现要求 readyAgeSec<=15；微信 UIA 稍慢就会让网页重启必然超时。
  const lateReady = () => newInstanceSnapshot({ readyAgeSec: 40 });
  const { controller, has } = makeController({
    snapshots: [runningSnapshot(), stoppedSnapshot(), lateReady, lateReady],
  });
  const result = await controller.restart();
  assert.equal(result.ok, true, 'ready 文件年龄不应成为重启成功的障碍：' + String(result.error));
  assert.ok(has('Start-ScheduledTask -TaskName \'WhaleGirl-Bridge\''));
});

test('任务未绑定交互式 UIA 会话时仍然拒绝重启（安全底线不放宽）', async () => {
  const { controller, scripts } = makeController({
    snapshots: [runningSnapshot({ taskValid: false })],
  });
  const result = await controller.restart();
  assert.equal(result.ok, false);
  assert.match(result.error, /交互式 UIA 会话/);
  assert.ok(!scripts.some((s) => s.includes('Stop-Process')), '校验未通过时不能杀进程');
});

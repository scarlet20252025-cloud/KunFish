'use strict';

const path = require('node:path');
const { spawn } = require('node:child_process');

function encodePowerShell(script) {
  return Buffer.from(String(script), 'utf16le').toString('base64');
}

/** 从 CLIXML 进度噪音里捞出真正的错误；没有结构化错误就清掉 CLIXML 头。 */
function sanitizePowerShellError(raw) {
  const text = String(raw || '');
  const errs = [...text.matchAll(/<S S="error">([\s\S]*?)<\/S>/g)].map((m) => m[1]);
  const picked = errs.length ? errs.join(' ') : text.replace(/#< CLIXML/g, '');
  const cleaned = picked.replace(/_x000D_|_x000A_/g, ' ').replace(/\s+/g, ' ').trim();
  return (cleaned || '桥接控制脚本失败').slice(0, 1600);
}

function createWindowsBridgeController({
  root,
  heartbeat = () => null,
  runPowerShell,
  getSnapshot,
  pollIntervalMs = 1000,
  // 桥接要重新 import wechatauto / 连微信 UIA / 上报新心跳，35 秒偏紧。
  // 60 秒仍小于服务端的 90 秒控制租约，不会把锁拖到过期。
  readinessTimeoutMs = 60000,
} = {}) {
  if (!root) throw new TypeError('bridge controller requires project root');
  let busy = false;
  let watchdogWasDisabledBeforeControl = false;

  const run = runPowerShell || ((script, timeoutMs = 12000) => new Promise((resolve, reject) => {
    const systemRoot = process.env.SystemRoot || process.env.WINDIR || 'C:\\Windows';
    const executable = path.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    // PowerShell 5.1 会把进度记录以 CLIXML 写到 stderr，混进错误信息里把真正的失败原因顶掉。
    // 这里统一关掉进度流，只保留真正的错误。
    const wrapped = "$ProgressPreference='SilentlyContinue'\n" + String(script);
    const child = spawn(executable, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encodePowerShell(wrapped)], {
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, KUNFISH_ROOT: root },
    });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill();
      reject(new Error('桥接控制脚本超时'));
    }, timeoutMs);
    child.stdout.on('data', (chunk) => { if (stdout.length < 12000) stdout += chunk.toString('utf8'); });
    child.stderr.on('data', (chunk) => { if (stderr.length < 4000) stderr += chunk.toString('utf8'); });
    child.once('error', (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(error);
    });
    child.once('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code === 0) resolve(stdout.trim());
      else reject(new Error(sanitizePowerShellError(stderr || stdout || `PowerShell exit ${code}`)));
    });
  }));

  async function snapshot() {
    if (getSnapshot) return getSnapshot();
    const script = String.raw`$ErrorActionPreference='Stop'
$root=[IO.Path]::GetFullPath($env:KUNFISH_ROOT)
$loop=([IO.Path]::GetFullPath((Join-Path $root 'scripts\bridge_loop.bat'))).ToLowerInvariant()
$bridgeStart=([IO.Path]::GetFullPath((Join-Path $root 'bridge-start.bat'))).ToLowerInvariant()
$py=([IO.Path]::GetFullPath((Join-Path $root 'examples\wechatauto_bridge.py'))).ToLowerInvariant()
$task=Get-ScheduledTask -TaskName 'WhaleGirl-Bridge' -ErrorAction Stop
$taskValid=$false
$interactive=$false
foreach($a in $task.Actions){$args=[regex]::Replace([string]$a.Arguments,'/',[string][char]92).ToLowerInvariant();if(([string]$a.Execute).ToLowerInvariant().Contains('cmd.exe') -and ($args.Contains($loop) -or $args.Contains($bridgeStart))){$taskValid=$true}}
try{$interactive=([string]$task.Principal.LogonType -match 'InteractiveToken|Interactive')}catch{}
$ready=$null
$readyAgeSec=$null
try{$readyPath=Join-Path $root 'data\bridge-ready.json';$ready=Get-Content -LiteralPath $readyPath -Raw -Encoding UTF8|ConvertFrom-Json;$readyAgeSec=[Math]::Abs(((Get-Date)-(Get-Item -LiteralPath $readyPath).LastWriteTime).TotalSeconds)}catch{}
$readyPid=0
try{$readyPid=[int]$ready.pid}catch{}
$proc=$null
$processValid=$false
$pyRel='examples\wechatauto_bridge.py'
$rootPrefix=($root.TrimEnd([char]92)+[char]92).ToLowerInvariant()
if($readyPid -gt 0){try{$proc=Get-CimInstance Win32_Process -Filter ('ProcessId='+$readyPid) -ErrorAction Stop;if($proc){$command=([string]$proc.CommandLine).Replace('/','\').ToLowerInvariant();$exe=([string]$proc.ExecutablePath).ToLowerInvariant();$scriptOk=$command.Contains($py) -or $command.Contains($pyRel);$exeOk=$exe.StartsWith($rootPrefix);$processValid=($proc.Name -eq 'python.exe' -and $scriptOk -and $exeOk)}}catch{}}
$watch=Get-ScheduledTask -TaskName 'WhaleGirl-BridgeWatch' -ErrorAction SilentlyContinue
[pscustomobject]@{taskState=[string]$task.State;taskValid=$taskValid;interactive=$interactive;watchdogState=[string]$(if($watch){$watch.State}else{'Missing'});paused=(Test-Path (Join-Path $root 'data\PAUSED'));readyAt=[string]$ready.readyAt;readyAgeSec=$readyAgeSec;readyInstanceId=[string]$ready.instanceId;readyPid=$readyPid;processValid=$processValid}|ConvertTo-Json -Compress`;
    return JSON.parse(await run(script, 10000));
  }

  const quotedRoot = `'${String(root).replace(/'/g, "''")}'`;
  async function setPaused() {
    await run(`$root=${quotedRoot};$data=Join-Path $root 'data';New-Item -ItemType Directory -Path $data -Force|Out-Null;Set-Content -LiteralPath (Join-Path $data 'PAUSED') -Value 'web-control' -Encoding UTF8`, 10000);
  }
  async function clearPaused() {
    await run(`$root=${quotedRoot};$pause=Join-Path (Join-Path $root 'data') 'PAUSED';if(Test-Path $pause){Remove-Item -LiteralPath $pause -Force}`, 10000);
  }
  async function restoreWatchdog() {
    if (!watchdogWasDisabledBeforeControl) await run("Enable-ScheduledTask -TaskName 'WhaleGirl-BridgeWatch' -ErrorAction Stop", 10000);
  }

  // 控制失败时把现场恢复成「桥接能自己活回来」的状态。
  // 旧实现在 catch 里无条件 setPaused()：用户点一次重启失败后，PAUSED 会一直留着，
  // 看门狗也被停用，桥接从此再起不来，只能去桌面手动救。
  async function recoverAfterFailure({ restartTask = false } = {}) {
    const problems = [];
    try { await clearPaused(); } catch (error) { problems.push(String(error && error.message || error)); }
    try { await restoreWatchdog(); } catch (error) { problems.push(String(error && error.message || error)); }
    if (restartTask) {
      try {
        await run("$t=Get-ScheduledTask -TaskName 'WhaleGirl-Bridge' -ErrorAction SilentlyContinue;if($t -and $t.State -ne 'Running'){Start-ScheduledTask -TaskName 'WhaleGirl-Bridge' -ErrorAction SilentlyContinue}", 10000);
      } catch (error) { problems.push(String(error && error.message || error)); }
    }
    return problems;
  }

  async function stopWatchdogAndBridge(before) {
    if (before.watchdogState === 'Missing') throw new Error('看门狗计划任务缺失；拒绝可能导致桥接被自动重拉的操作');
    if (!['Running', 'Ready', 'Disabled'].includes(before.watchdogState)) throw new Error('看门狗状态未知，拒绝通过网页修改桥接生命周期');
    watchdogWasDisabledBeforeControl = before.watchdogState === 'Disabled';
    // Write the guard before disabling any task. Update bridge_loop and watchdog script to honor PAUSED too.
    await setPaused();
    await run("$watch=Get-ScheduledTask -TaskName 'WhaleGirl-BridgeWatch' -ErrorAction SilentlyContinue;if($watch -and $watch.State -eq 'Running'){Stop-ScheduledTask -TaskName 'WhaleGirl-BridgeWatch' -ErrorAction Stop};if($watch -and $watch.State -ne 'Disabled'){Disable-ScheduledTask -TaskName 'WhaleGirl-BridgeWatch' -ErrorAction Stop};$watch=Get-ScheduledTask -TaskName 'WhaleGirl-BridgeWatch' -ErrorAction SilentlyContinue;if($watch -and $watch.State -ne 'Disabled'){throw 'watchdog not disabled'};Stop-ScheduledTask -TaskName 'WhaleGirl-Bridge' -ErrorAction SilentlyContinue;Start-Sleep -Milliseconds 500", 12000);
    if (before.processValid && Number.isInteger(before.readyPid) && before.readyPid > 0) {
      const expected = path.join(root, 'examples', 'wechatauto_bridge.py').toLowerCase().replace(/'/g, "''");
      const stopPid = `$id=${before.readyPid};$expected='${expected}';$proc=Get-CimInstance Win32_Process -Filter ('ProcessId='+$id) -ErrorAction Stop;if($proc){$cmd=([string]$proc.CommandLine).Replace('/','\\').ToLowerInvariant();if($proc.Name -ne 'python.exe' -or !$cmd.Contains($expected)){throw 'PID ownership changed; refusing to terminate'};Stop-Process -Id $id -Force -ErrorAction Stop};Start-Sleep -Milliseconds 400;$left=Get-CimInstance Win32_Process -Filter ('ProcessId='+$id) -ErrorAction Stop;if($left -and $left.Name -eq 'python.exe' -and ([string]$left.CommandLine).ToLowerInvariant().Contains($expected)){throw 'target bridge PID remains alive'}`;
      await run(stopPid, 10000);
    }
    const after = await snapshot();
    if (after.processValid || after.taskState === 'Running' || (!watchdogWasDisabledBeforeControl && after.watchdogState !== 'Disabled')) throw new Error('旧桥接任务或看门狗仍处于可拉起状态；PAUSED 已保留，不会启动新实例');
    return after;
  }

  async function startTask(before, startedAt, action) {
    if (!before.taskValid || !before.interactive) throw new Error('计划任务未确认使用当前目录的 bridge_loop 或交互式会话，拒绝启动以保护 UIA');
    if (before.taskState === 'Running' && !before.paused && !before.processValid) throw new Error('任务运行但桥接 PID 未确认，拒绝重复启动');
    await clearPaused();
    const startScript = `$root=${quotedRoot};$data=Join-Path $root 'data';$ready=Join-Path $data 'bridge-ready.json';if(Test-Path $ready){Remove-Item -LiteralPath $ready -Force};Start-ScheduledTask -TaskName 'WhaleGirl-Bridge' -ErrorAction Stop`;
    await run(startScript, 12000);
    const deadline = Date.now() + readinessTimeoutMs;
    let latest;
    let stablePid = 0;
    let stableCount = 0;
    let lastReasons = [];
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
      latest = await snapshot();
      const hb = heartbeat() || {};
      // bridge-ready.json 只在桥接启动时写一次，之后不再刷新。旧实现要求文件年龄 <=15 秒，
      // 一旦微信 UIA / 心跳慢过 15 秒就永远满足不了，网页重启必然超时。
      // 真正的「是不是本次新实例」由 readyAt 时间戳 + instanceId + PID 变化共同判定。
      const readyFresh = latest.taskValid && latest.interactive && latest.processValid && latest.readyPid > 0 && Number(latest.readyAgeSec) <= 120 && Boolean(latest.readyInstanceId) && Date.parse(latest.readyAt) >= startedAt - 1000 && (action !== 'restart' || latest.readyPid !== before.readyPid);
      const heartbeatFresh = hb.online === true && hb.uia === true && hb.listener === true && hb.accountOk === true && hb.instanceId === latest.readyInstanceId && Number(hb.heartbeatSeq) > Number(before.heartbeatSeq || 0) && Number.isFinite(Number(hb.lastSeenAt)) && Number(hb.lastSeenAt) >= startedAt && Number(hb.lastSeenSec) <= 30;
      if (readyFresh && heartbeatFresh) {
        stableCount = stablePid === latest.readyPid ? stableCount + 1 : 1;
        stablePid = latest.readyPid;
        if (stableCount >= 2) {
          await restoreWatchdog();
          return { snapshot: latest, heartbeat: hb };
        }
      } else {
        stableCount = 0;
        stablePid = 0;
        // 把没通过的项记下来，失败时告诉用户到底卡在哪，而不是一句笼统的「未通过核验」。
        const reasons = [];
        if (!latest.taskValid || !latest.interactive) reasons.push('任务未绑定当前目录的交互式会话');
        if (!latest.processValid || !(latest.readyPid > 0)) reasons.push('新桥接进程/PID 未确认');
        if (!(Number(latest.readyAgeSec) <= 120)) reasons.push('bridge-ready 未刷新');
        if (!latest.readyInstanceId) reasons.push('缺少新 instanceId');
        if (!(Date.parse(latest.readyAt) >= startedAt - 1000)) reasons.push('readyAt 早于本次操作');
        if (action === 'restart' && latest.readyPid === before.readyPid) reasons.push('PID 未变化，旧进程可能没停干净');
        if (hb.online !== true) reasons.push('心跳离线');
        if (hb.uia !== true) reasons.push('UIA 未就绪');
        if (hb.listener !== true) reasons.push('收消息线程未就绪');
        if (hb.accountOk !== true) reasons.push('微信账号未确认');
        if (hb.instanceId !== latest.readyInstanceId) reasons.push('心跳实例与 ready 不一致');
        if (!(Number(hb.heartbeatSeq) > Number(before.heartbeatSeq || 0))) reasons.push('心跳序号未推进');
        if (!(Number(hb.lastSeenAt) >= startedAt)) reasons.push('心跳时间早于本次操作');
        if (!(Number(hb.lastSeenSec) <= 30)) reasons.push('心跳过旧');
        lastReasons = reasons;
      }
    }
    throw new Error('桥接在等待期限内未通过新实例核验（未达标：' + (lastReasons.length ? lastReasons.join('、') : '尚无新 ready / 心跳') + '）');
  }

  /* 状态查询是高频只读：控制台每 5 秒问一次，而一次 snapshot 要起一个外部
   * 命令进程（冷启动 0.5~2 秒、几十 MB）。以前没有缓存，页面开一小时就 spawn 720 次，
   * 表现为控制台越开越卡、系统里外部命令进程不断出现。
   * 这里加一个短 TTL 缓存；真正要动手（start/stop/restart）前一律强制刷新。
   */
  const STATUS_CACHE_MS = 8000;
  let cachedSnapshot = null;
  let cachedAt = 0;
  async function statusSnapshot(ttlMs = STATUS_CACHE_MS) {
    const now = Date.now();
    if (cachedSnapshot && now - cachedAt < ttlMs) return cachedSnapshot;
    const fresh = await snapshot();
    cachedSnapshot = fresh;
    cachedAt = now;
    return fresh;
  }
  function invalidateSnapshot() {
    cachedSnapshot = null;
    cachedAt = 0;
  }

  return {
    async status() {
      const current = await statusSnapshot();
      return { ok: true, status: 200, snapshot: current, heartbeat: heartbeat() || {} };
    },
    async start() {
      if (busy) return { ok: false, status: 409, error: '已有桥接控制任务运行' };
      busy = true;
      try {
        invalidateSnapshot();
        const before = await snapshot();
        if (!before.taskValid || !before.interactive) return { ok: false, status: 409, error: '桥接任务目标或交互式会话不匹配', snapshot: before };
        if (before.processValid && !before.paused) {
          const hb = heartbeat() || {};
          if (hb.online && hb.uia === true && hb.accountOk === true && Number(hb.lastSeenSec) <= 30) {
            return { ok: true, status: 200, alreadyRunning: true, message: '桥接已在运行，心跳、UIA 与账号均正常，无需重复启动', snapshot: before, heartbeat: hb };
          }
          const reasons = [];
          if (!hb.online) reasons.push('心跳离线');
          if (hb.uia !== true) reasons.push('UIA 未就绪');
          if (hb.accountOk !== true) reasons.push('账号未确认');
          if (!(Number(hb.lastSeenSec) <= 30)) reasons.push('心跳过旧');
          return { ok: false, status: 409, error: '桥接进程已在运行但健康核验未通过（' + (reasons.join('、') || '状态不明确') + '）；要强制拉起请点「重启桥接」', snapshot: before, heartbeat: hb };
        }
        const result = await startTask(before, Date.now(), 'start');
        return { ok: true, status: 200, ...result };
      } catch (error) {
        const problems = await recoverAfterFailure({ restartTask: true });
        return { ok: false, status: 504, error: error.message + (problems.length ? '；恢复现场时另有异常：' + problems.join(' / ') : ''), paused: false };
      }
      finally { busy = false; }
    },
    async stop() {
      if (busy) return { ok: false, status: 409, error: '已有桥接控制任务运行' };
      busy = true;
      try {
        invalidateSnapshot();
        const before = await snapshot();
        if (!before.taskValid) return { ok: false, status: 409, error: '桥接任务目标与当前安装目录不匹配', snapshot: before };
        const after = await stopWatchdogAndBridge(before);
        await clearPaused();
        await restoreWatchdog();
        // The stopped scheduled task stays stopped; watchdog returns to its original enabled/running state.
        return { ok: true, status: 200, action: 'stop', paused: false, snapshot: after };
      } catch (error) {
        const problems = await recoverAfterFailure({ restartTask: false });
        return { ok: false, status: 409, error: error.message + (problems.length ? '；恢复现场时另有异常：' + problems.join(' / ') : ''), paused: false };
      }
      finally { busy = false; }
    },
    async restart() {
      if (busy) return { ok: false, status: 409, error: '已有桥接控制任务运行' };
      busy = true;
      try {
        invalidateSnapshot();
        const before = await snapshot();
        if (!before.taskValid || !before.interactive) return { ok: false, status: 409, error: '拒绝重启：桥接任务未确认绑定当前目录的交互式 UIA 会话', snapshot: before };
        // 旧实现在这里直接 409「当前桥接进程仍运行…」，于是网页上的重启按钮在桥接
        // 正常运行时永远失败，只能去桌面手动操作。现在改为走完整的 stop → start：
        // 先写 PAUSED、停用看门狗、停任务并按 PID 归属校验后结束旧进程，再清 PAUSED
        // 重新拉起任务，等待「新 ready + 新 PID + 新心跳 + UIA/账号核验」后才恢复看门狗。
        const stopped = await stopWatchdogAndBridge(before);
        const result = await startTask(stopped, Date.now(), 'restart');
        if (!watchdogWasDisabledBeforeControl) {
          await run("Enable-ScheduledTask -TaskName 'WhaleGirl-BridgeWatch' -ErrorAction Stop", 10000);
        }
        return { ok: true, status: 200, action: 'restart', message: '桥接已重启并通过新实例核验', ...result };
      } catch (error) {
        const problems = await recoverAfterFailure({ restartTask: true });
        return { ok: false, status: 504, error: error.message + (problems.length ? '；恢复现场时另有异常：' + problems.join(' / ') : ''), paused: false };
      }
      finally { busy = false; }
    },
  };
}

module.exports = { createWindowsBridgeController, encodePowerShell, sanitizePowerShellError };

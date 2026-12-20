# 桥接守护脚本（计划任务 WhaleGirl-BridgeWatch 每 2 分钟一轮）
# 2026-11-20 修：旧版只看「python 进程在不在」。15:40 那次桥接进程一直在（PID 9604），
#   但卡在看图流程的 UIA 调用里，心跳从 15:35 起就断了，旧版每 2 分钟写一行 "alive" 一直写到 23:45。
#   现在除了进程存在，还看服务端记录的心跳年龄；连续两轮不通才重启，且服务端不可达时不动手
#   （那是 Node 的问题，交给 Node 看门狗，避免误杀可能正常的桥接）。
$ErrorActionPreference = 'Continue'
$root = 'D:\whale-girl'
$logFile = Join-Path $root 'data\watchdog.log'
$stateFile = Join-Path $root 'data\bridge-watchdog-state.json'
$statusUrl = 'http://127.0.0.1:8787/api/status'
$taskName = 'WhaleGirl-Bridge'
$staleSec = 300

function W($s) {
  $line = (Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + ' ' + $s
  try { Add-Content -Path $logFile -Value $line -Encoding UTF8 } catch { }
}
function Get-Fails { try { if (Test-Path $stateFile) { [int]((Get-Content $stateFile -Raw | ConvertFrom-Json).fails) } else { 0 } } catch { 0 } }
function Save-Fails([int]$n) { try { Set-Content -Path $stateFile -Value (ConvertTo-Json @{ fails = $n }) -Encoding UTF8 } catch { } }

# 网页生命周期控制会放这个门；有门的时候绝不自动拉起
$paused = Join-Path $root 'data\PAUSED'
if (Test-Path -LiteralPath $paused) { W 'PAUSED gate present; skip'; exit 0 }

$proc = Get-CimInstance Win32_Process -Filter "Name='python.exe'" | Where-Object { $_.CommandLine -like '*wechatauto_bridge*' }
$pids = ($proc | ForEach-Object { $_.ProcessId }) -join ','

if (-not $proc) {
  # 崩溃循环保护（2026-12-20）：30 分钟内掉 3 次以上 → 自动放 PAUSED 门等人工，别每 2 分钟拉一次陪微信一起崩
  $rstFile = Join-Path $root 'data\bridge-restarts.json'
  $nowD = Get-Date
  $rst = @()
  try {
    if (Test-Path $rstFile) {
      $raw = Get-Content $rstFile -Raw -ErrorAction SilentlyContinue
      if ($raw) { $rst = @(($raw | ConvertFrom-Json) | ForEach-Object { [datetime]$_ }) }
    }
  } catch { $rst = @() }
  $rst = @($rst | Where-Object { $d = ($nowD - $_).TotalMinutes; $d -ge 0 -and $d -le 30 })
  if ($rst.Count -ge 3) {
    W ('bridge crash loop: ' + $rst.Count + ' restarts within 30min -> auto PAUSED, stop auto-restart')
    if (-not (Test-Path -LiteralPath $paused)) {
      Set-Content -Path $paused -Value ('auto-paused ' + $nowD.ToString('yyyy-MM-dd HH:mm:ss') + ' after ' + $rst.Count + ' restarts in 30min') -Encoding UTF8
    }
    try { (@($rst | ForEach-Object { $_.ToString('o') }) | ConvertTo-Json -Compress) | Set-Content -Path $rstFile -Encoding UTF8 } catch { }
    exit 0
  }
  $rst += $nowD
  try { (@($rst | ForEach-Object { $_.ToString('o') }) | ConvertTo-Json -Compress) | Set-Content -Path $rstFile -Encoding UTF8 } catch { }
  W 'bridge NOT running -> restart'
  if (Test-Path -LiteralPath $paused) { W 'PAUSED appeared; skip'; exit 0 }
  try { Start-ScheduledTask -TaskName $taskName -ErrorAction Stop; W 'restart issued' }
  catch { W ('restart FAIL: ' + $_.Exception.Message) }
  Save-Fails 0
  exit 0
}

# 进程在：读服务端心跳
$s = $null
try { $s = Invoke-RestMethod -Uri $statusUrl -TimeoutSec 8 } catch { $s = $null }
if (-not $s) {
  W ('server unreachable; skip bridge restart (alive PID=' + $pids + ')')
  exit 0
}

$gw = $s.gateways | Where-Object { $_.platform -eq 'wechat' } | Select-Object -First 1
$b = if ($gw) { $gw.bridge } else { $null }
$online = if ($b) { [bool]$b.online } else { $false }
$age = if ($b -and $b.lastSeenSec -ne $null) { [int]$b.lastSeenSec } else { 99999 }

if ($online -and $age -le $staleSec) {
  if ((Get-Fails) -ne 0) { Save-Fails 0 }
  W ('alive PID=' + $pids + ' heartbeat=' + $age + 's')
  exit 0
}

$fails = (Get-Fails) + 1
Save-Fails $fails
if ($fails -lt 2) {
  W ('heartbeat stale (online=' + $online + ' age=' + $age + 's) round ' + $fails + '; observe one more round')
  exit 0
}

W ('bridge wedged: online=' + $online + ' age=' + $age + 's PID=' + $pids + ' -> restart')
if (Test-Path -LiteralPath $paused) { W 'PAUSED appeared; skip'; exit 0 }
foreach ($p in $proc) {
  try { Stop-Process -Id $p.ProcessId -Force -ErrorAction Stop; W ('killed PID ' + $p.ProcessId) }
  catch { W ('kill FAIL ' + $p.ProcessId + ': ' + $_.Exception.Message) }
}
Start-Sleep -Seconds 3
try { Stop-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue } catch { }
Start-Sleep -Seconds 2
try { Start-ScheduledTask -TaskName $taskName -ErrorAction Stop; W 'restart issued' }
catch { W ('restart FAIL: ' + $_.Exception.Message) }
Save-Fails 0

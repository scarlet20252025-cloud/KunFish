# Node 服务守护脚本（每 2 分钟一轮）
# 2026-11-06 初版：只检查进程是否存在。
# 2026-11-17 修：进程在 ≠ 服务活着。13:30 那次 node 一直在监听 8787、CPU 只用了 0.4s，
#   但事件循环整个冻住（healthz 超时、消息不处理），旧脚本完全看不见。
#   另外旧的识别方式是「命令行里含 whale-girl」，但计划任务的命令行只有 `node.exe server.js`，
#   工作目录不在命令行里 —— 会误判成「进程缺失」并重复拉起。现在改成「谁在监听 8787」为准。
param([switch]$DryRun)

$root = 'D:\whale-girl'
$nodeExe = 'C:\Program Files\nodejs\node.exe'
$serverJs = Join-Path $root 'server.js'
$logFile = Join-Path $root 'data\node-watchdog.log'
$stateFile = Join-Path $root 'data\node-watchdog-state.json'
$healthUrl = 'http://127.0.0.1:8787/healthz'
$taskName = 'WhaleGirl-Server'
$port = 8787

function LogW {
  param($msg)
  if ($DryRun) { Write-Output $msg; return }
  $ts = [DateTime]::Now.ToString('yyyy-MM-dd HH:mm:ss')
  Add-Content -Path $logFile -Value "[$ts] $msg" -Encoding UTF8
}

function Save-Fails { param([int]$n) try { Set-Content -Path $stateFile -Value (ConvertTo-Json @{ fails = $n }) -Encoding UTF8 } catch { } }
function Get-Fails { try { if (Test-Path $stateFile) { [int]((Get-Content $stateFile -Raw | ConvertFrom-Json).fails) } else { 0 } } catch { 0 } }

function Start-Server {
  LogW "准备拉起 Node"
  if ($DryRun) { return }
  try {
    Start-ScheduledTask -TaskName $taskName -ErrorAction Stop
    LogW "已通过计划任务启动 $taskName"
  } catch {
    LogW "计划任务启动失败：$($_.Exception.Message)；改用直接拉起"
    $result = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{
      CommandLine = "`"$nodeExe`" `"$serverJs`""
      CurrentDirectory = $root
    }
    if ($result.ReturnValue -eq 0) { LogW "直接拉起成功 (new pid=$($result.ProcessId))" }
    else { LogW "直接拉起失败 (CIM returnValue=$($result.ReturnValue))" }
  }
  Save-Fails 0
}

# 1) 谁在监听 8787 就是我们的服务；退而求其次按命令行兜底
$listenerPid = 0
try {
  $conn = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($conn) { $listenerPid = [int]$conn.OwningProcess }
} catch { }

$existing = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object {
  $_.ProcessId -eq $listenerPid -or ($_.CommandLine -like '*server.js*' -and $_.CommandLine -like '*whale-girl*')
})

if ($existing.Count -eq 0) {
  LogW "没找到监听 $port 的 Node 进程，判定服务未运行"
  Start-Server
  return
}

# 2) 进程在，检查事件循环是否还活着
$healthy = $false
try {
  $r = Invoke-WebRequest -Uri $healthUrl -TimeoutSec 6 -UseBasicParsing
  $healthy = ($r.StatusCode -eq 200)
} catch { $healthy = $false }

if ($healthy) {
  if ((Get-Fails) -ne 0) { Save-Fails 0 }
  return
}

$fails = (Get-Fails) + 1
Save-Fails $fails
$pids = ($existing | ForEach-Object { $_.ProcessId }) -join ','
if ($fails -lt 2) {
  LogW "健康检查失败第 $fails 次（进程 $pids 在，但 $healthUrl 不通）；再观察一轮"
  return
}

LogW "连续 $fails 次健康检查失败，判定事件循环卡死：结束 PID $pids 并重启"
if ($DryRun) { return }

foreach ($p in $existing) {
  if ($p.Name -eq 'node.exe') {
    try { Stop-Process -Id $p.ProcessId -Force -ErrorAction Stop; LogW "已结束 PID $($p.ProcessId)" }
    catch { LogW "结束 PID $($p.ProcessId) 失败：$($_.Exception.Message)" }
  }
}
Start-Sleep -Seconds 3
Start-Server
Start-Sleep -Seconds 8
try {
  $r2 = Invoke-WebRequest -Uri $healthUrl -TimeoutSec 6 -UseBasicParsing
  LogW "重启后健康检查：http=$($r2.StatusCode)"
} catch {
  LogW "重启后仍不通：$($_.Exception.Message)"
}

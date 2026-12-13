# 生产数据目录清理（鲸袋 data/）
# 用法（在生产机上，用 PS 5.1 或 7 执行）：
#   <ps> -NoProfile -ExecutionPolicy Bypass -File cleanup-data.ps1          # dry-run，只列清单
#   <ps> -NoProfile -ExecutionPolicy Bypass -File cleanup-data.ps1 -Apply   # 真执行
# 规则：调试残留 / 旧 .bak / 旧轮转栈 / media-cache 48h 前 → 删除；
#       内存快照留最近 10 份、UI 快照留最近 5 个、11 月前 store 备份 → 归档到 data\_trash-<时间>
# 坑：函数名别叫 Kill —— 会被解析成 Stop-Process 的别名（2026-12-14 踩过）。
param([switch]$Apply)
$ErrorActionPreference = 'Continue'
$root = 'D:\whale-girl\data'
$trash = Join-Path $root ('_trash-' + (Get-Date).ToString('yyyyMMdd-HHmm'))
$stat = [ordered]@{}

function SizeOf($item) {
  if ($item.PSIsContainer) {
    $s = (Get-ChildItem $item.FullName -Recurse -File -ErrorAction SilentlyContinue | Measure-Object Length -Sum).Sum
    if ($null -eq $s) { return 0 } else { return [double]$s }
  }
  return [double]$item.Length
}

function Zap($items, $key, $mode) {
  $n = 0; $bytes = [double]0
  foreach ($it in @($items)) {
    $bytes += (SizeOf $it); $n++
    if ($Apply) {
      if ($mode -eq 'trash') {
        if (-not (Test-Path $trash)) { New-Item -ItemType Directory -Path $trash -Force | Out-Null }
        Move-Item -LiteralPath $it.FullName -Destination $trash -Force -ErrorAction SilentlyContinue
      } else {
        Remove-Item -LiteralPath $it.FullName -Recurse -Force -ErrorAction SilentlyContinue
      }
    }
  }
  $stat[$key] = [pscustomobject]@{ 项 = $n; MB = [math]::Round($bytes/1MB,1); 方式 = $(if($mode -eq 'trash'){'归档'}else{'删除'}) }
}

# 1) 11 月的调试残留
Zap (Get-ChildItem $root -File | Where-Object {
  $_.Name -match '^(mm-.*\.log|probe_refmsg.*|uia-selftest\.log|console-start-error\.log|deploy-2026.*result\.json|length-policy-result\.json|long-send-result\.json|share-log\.json|share-state\.json|proxy-debug\.log)$'
}) '调试残留（mm-*.log / probe / 旧结果）' 'delete'

# 2) 11 月中旬前的配置与数据备份
Zap (Get-ChildItem $root -File | Where-Object { $_.Name -match '\.bak' -and $_.LastWriteTime -lt (Get-Date '2026-11-21') }) '11 月中旬前的 .bak' 'delete'

# 3) 旧轮转栈
Zap (Get-ChildItem $root -File | Where-Object { $_.Name -match '^bridge-hang\.log\.\d+$' }) '旧轮转栈文件' 'delete'

# 4) media-cache：只留最近 48 小时（看图上下文只有 3 分钟，回溯也用不到一周）
$cut = (Get-Date).AddHours(-48)
Zap (Get-ChildItem (Join-Path $root 'media-cache') -Recurse -File -ErrorAction SilentlyContinue | Where-Object { $_.LastWriteTime -lt $cut }) 'media-cache 48h 前的缓存图' 'delete'

# 5) 内存快照保留最近 10 份
$snaps = Get-ChildItem (Join-Path $root 'backups') -File -ErrorAction SilentlyContinue |
  Where-Object { $_.Name -like 'memory-*.json' } | Sort-Object LastWriteTime
if ($snaps.Count -gt 10) { Zap ($snaps | Select-Object -First ($snaps.Count - 10)) '内存快照（保留最近 10 份）' 'trash' }

Zap (Get-ChildItem (Join-Path $root 'backups') -File -ErrorAction SilentlyContinue |
  Where-Object { $_.Name -like 'store.json.bak-*' -and $_.LastWriteTime -lt (Get-Date '2026-11-21') }) '11 月初的 store 备份' 'trash'

# 6) console-backups：保留最近 5 个 UI 快照
$cb = Get-ChildItem (Join-Path $root 'console-backups') -Directory -ErrorAction SilentlyContinue | Sort-Object LastWriteTime
if ($cb.Count -gt 5) { Zap ($cb | Select-Object -First ($cb.Count - 5)) '旧 UI 快照目录（保留最近 5 个）' 'trash' }

"==== 汇总 ===="
$stat.GetEnumerator() | ForEach-Object {
  "{0,-34} {1,4} 项  {2,8:N1} MB  {3}" -f $_.Key, $_.Value.项, $_.Value.MB, $_.Value.方式
}
$totalMB = ($stat.Values | Measure-Object MB -Sum).Sum
$totalN  = ($stat.Values | Measure-Object 项 -Sum).Sum
"合计：{0} 项，{1:N1} MB" -f $totalN, $totalMB
if (-not $Apply) {
  "（dry-run；加 -Apply 执行）"
} else {
  "已执行。归档目录：$trash"
  $left = (Get-ChildItem $root -File | Measure-Object Length -Sum).Sum
  $mc = (Get-ChildItem (Join-Path $root 'media-cache') -Recurse -File -ErrorAction SilentlyContinue | Measure-Object Length -Sum).Sum
  "现状：data 根目录文件 {0:N1} MB，media-cache {1:N1} MB" -f ($left/1MB), ($mc/1MB)
}

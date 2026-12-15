$root = 'D:\whale-girl'
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$dir = Join-Path $root ('data\console-backups\debug-model-vision-' + $stamp)
New-Item -ItemType Directory -Path $dir -Force | Out-Null
$files = @('web\debug.html','src\vision.js')
$manifest = foreach ($rel in $files) {
  $src = Join-Path $root $rel
  $dst = Join-Path $dir $rel
  New-Item -ItemType Directory -Path (Split-Path $dst -Parent) -Force | Out-Null
  Copy-Item -LiteralPath $src -Destination $dst -Force
  [pscustomobject]@{path=$rel;bytes=(Get-Item -LiteralPath $src).Length;sha256=(Get-FileHash -LiteralPath $src -Algorithm SHA256).Hash}
}
$manifestPath = Join-Path $dir 'MANIFEST.json'
$manifest | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $manifestPath -Encoding UTF8
[pscustomobject]@{backup=$dir;files=$manifest} | ConvertTo-Json -Depth 5 -Compress

Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass -Force
$path='D:\whale-girl\examples\wechatauto_bridge.py'
$lines=Get-Content -LiteralPath $path -Encoding UTF8
[pscustomobject]@{lines=($lines[2848..2868] -join "`n");py=(& 'D:\whale-girl\runtime\python\python.exe' -m py_compile $path 2>&1 | Out-String)} | ConvertTo-Json -Compress

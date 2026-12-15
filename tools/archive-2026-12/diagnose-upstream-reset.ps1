Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass -Force
$root='D:\whale-girl'
$cfg=Get-Content -Raw -LiteralPath (Join-Path $root 'config.json') | ConvertFrom-Json
$settings=Join-Path $root 'data\settings.json'
$settingObj=$null
if(Test-Path -LiteralPath $settings){try{$settingObj=Get-Content -Raw -LiteralPath $settings | ConvertFrom-Json}catch{}}
$deep=$cfg.deepseek
$hostName=''
try{$hostName=([Uri]([string]$deep.baseUrl)).Host}catch{}
$node=Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object {$_.CommandLine -match 'whale-girl[\\/]server\.js'} | Select-Object ProcessId,CommandLine
$python=Get-CimInstance Win32_Process -Filter "Name='python.exe'" | Where-Object {$_.CommandLine -match 'wechatauto_bridge\.py'} | Select-Object ProcessId,CommandLine
$proxy=netsh winhttp show proxy
$tcp=Test-NetConnection -ComputerName $hostName -Port 443 -WarningAction SilentlyContinue | Select-Object ComputerName,RemotePort,TcpTestSucceeded,PingSucceeded
$errs=Get-Content -LiteralPath (Join-Path $root 'data\whale.log') -Tail 300 -ErrorAction SilentlyContinue | Where-Object {$_ -match 'ECONNRESET|生成回复失败|生成回复|回复已交给'} | Select-Object -Last 40
[pscustomobject]@{
  model=[string]$deep.model; provider=[string]$deep.provider; baseUrl=[string]$deep.baseUrl; hasApiKey=[bool]([string]$deep.apiKey); visionLegacyKey=[bool]([string]$settingObj.visionApiKey)
  node=$node; python=$python; proxy=($proxy -join "`n"); tcp=$tcp; errors=$errs
} | ConvertTo-Json -Depth 6

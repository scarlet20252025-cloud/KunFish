Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass -Force
$root='D:\whale-girl'
$adapters=Get-NetAdapter -IncludeHidden -ErrorAction SilentlyContinue | Where-Object {$_.Name -match 'Ferry|Tun|Easy|easytier|mihomo|clash' -or $_.InterfaceDescription -match 'Ferry|Tun|Easy|easytier|mihomo|clash'} | Select-Object Name,InterfaceDescription,Status,ifIndex,LinkSpeed
$routes=Get-NetRoute -AddressFamily IPv4 -ErrorAction SilentlyContinue | Sort-Object RouteMetric,InterfaceMetric | Select-Object -First 20 DestinationPrefix,NextHop,InterfaceAlias,RouteMetric,InterfaceMetric
$envNames='HTTP_PROXY','HTTPS_PROXY','ALL_PROXY','NO_PROXY','http_proxy','https_proxy','all_proxy','no_proxy'
$envs=@{}
foreach($n in $envNames){$envs[$n]=[Environment]::GetEnvironmentVariable($n,'Machine')}
$proc=Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object {$_.CommandLine -match 'whale-girl[\\/]server\.js'} | Select-Object ProcessId,CommandLine
$tls=@()
for($i=1;$i -le 5;$i++){
  $sw=[Diagnostics.Stopwatch]::StartNew()
  try { $r=Invoke-WebRequest -UseBasicParsing -SkipHttpErrorCheck -Uri 'https://api.deepseek.com/models' -TimeoutSec 12; $tls += [pscustomobject]@{n=$i;ok=$true;code=[int]$r.StatusCode;ms=$sw.ElapsedMilliseconds;error=''} }
  catch { $tls += [pscustomobject]@{n=$i;ok=$false;code=0;ms=$sw.ElapsedMilliseconds;error=$_.Exception.Message} }
}
[pscustomobject]@{adapters=$adapters;routes=$routes;machineProxy=$envs;node=$proc;tls=$tls} | ConvertTo-Json -Depth 6

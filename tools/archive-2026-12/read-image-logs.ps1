Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass -Force
$path='D:\whale-girl\data\wechat-bridge-4x.log'
if(Test-Path -LiteralPath $path){
  Get-Content -LiteralPath $path -Tail 1200 | Select-String -Pattern '12:1[0-9]|12:2[0-9]|图片|full|识别|收到.*图片|wxgf|ffmpeg|失败|连接' | Select-Object -Last 160
} else { Write-Output 'NO_BRIDGE_LOG' }

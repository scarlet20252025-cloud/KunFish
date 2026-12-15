$log='D:\whale-girl\wechatauto_logs\app_20261110.log'
if(Test-Path $log){
  Get-Content $log -Tail 8000 -Encoding UTF8 | Select-String -Pattern '21:3[0-9]|21:4[0-9]|21:5[0-9]|图片|识别|msg_id|local_id|非缩略|full|wxgf|VCL|原图' | Select-Object -Last 220 | ForEach-Object { $_.Line }
}else{'NO_APP_20261110'}

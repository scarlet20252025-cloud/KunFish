$roots=@('D:\whale-girl\runtime\python\Lib\site-packages','D:\whale-girl\runtime\Lib\site-packages','D:\whale-girl\wechatauto')
foreach($r in $roots){
  if(Test-Path $r){
    $dirs=Get-ChildItem $r -Directory -Filter '*wechatauto*' -ErrorAction SilentlyContinue
    foreach($d in $dirs){
      $p=Join-Path $d.FullName 'media.py'
      if(Test-Path $p){ Write-Output $p; Write-Output ((Get-Item $p).Length) }
    }
  }
}

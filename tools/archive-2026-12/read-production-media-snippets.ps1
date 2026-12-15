$p='D:\whale-girl\runtime\python\Lib\site-packages\wechatauto\media.py'
if(Test-Path $p){Select-String -Path $p -Pattern 'def download_image|def _resolve|tier|_h\.dat|_t\.dat|_wxgf_to_jpg' -Context 4,18}

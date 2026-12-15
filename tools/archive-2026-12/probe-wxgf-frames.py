from wechatauto.db import WeChatDB
from wechatauto.media import MediaDownloader
from pathlib import Path
import subprocess,json
root=r'C:\Users\Administrator\Documents\xwechat_files';db=WeChatDB(db_dir=root,account='wxid_xkzz06l7p3do29_47ef');dl=MediaDownloader(db,save_dir=r'D:\\whale-girl\\data\\media-cache');row=db.get_message_row('wxid_o8kbgl7wfjsy12',66,local_type=3);md5=dl._img_md5(row);raw=dl.decrypt_image(dl._image_files('wxid_o8kbgl7wfjsy12',md5)['mid'][0]);hevc=dl._extract_hevc(raw);out=Path(r'D:\\image-probe');out.mkdir(exist_ok=True);src=out/'mid.hevc';src.write_bytes(hevc);exe=r'D:\\whale-girl\\runtime\\ffmpeg\\bin\\ffmpeg.exe';results=[]
for n in range(6):
 dst=out/f'frame-{n}.jpg';r=subprocess.run([exe,'-y','-v','error','-f','hevc','-i',str(src),'-vf',f'select=eq(n\\,{n})','-vsync','vfr','-frames:v','1',str(dst)],capture_output=True,timeout=30);results.append({'n':n,'code':r.returncode,'bytes':dst.stat().st_size if dst.exists() else 0,'err':r.stderr.decode('utf8','replace')})
print(json.dumps(results,ensure_ascii=False))

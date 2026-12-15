from wechatauto.db import WeChatDB
from wechatauto.media import MediaDownloader
from PIL import Image
from pathlib import Path
import hashlib, io, json
root=r'C:\Users\Administrator\Documents\xwechat_files'
account='wxid_xkzz06l7p3do29_47ef'
db=WeChatDB(db_dir=root, account=account)
dl=MediaDownloader(db, save_dir=r'D:\\whale-girl\\data\\media-cache')
row=db.get_message_row('wxid_o8kbgl7wfjsy12',66,local_type=3)
md5=dl._img_md5(row) if row else None
files=dl._image_files('wxid_o8kbgl7wfjsy12',md5) if md5 else {}
result={'dbAccount':getattr(db,'account',None),'dbAccountDir':getattr(db,'account_dir',None),'row':bool(row),'md5':md5,'files':{k:[v[0],v[1]] for k,v in files.items()}}
for tier in ('mid','full'):
    try:
        out=dl.download_image('wxid_o8kbgl7wfjsy12',66,tier=tier)
        x={'tier':tier,'out':out}
        if out and Path(out).exists():
            b=Path(out).read_bytes(); x['bytes']=len(b);x['sha256']=hashlib.sha256(b).hexdigest(); im=Image.open(io.BytesIO(b)).convert('RGB');x['size']=im.size;x['extrema']=im.getextrema()
        result[tier]=x
    except Exception as e: result[tier]={'error':repr(e)}
print(json.dumps(result,ensure_ascii=False,default=str))

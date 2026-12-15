from wechatauto.db import WeChatDB
from wechatauto.media import MediaDownloader
import json,hashlib
root=r'C:\Users\Administrator\Documents\xwechat_files';db=WeChatDB(db_dir=root,account='wxid_xkzz06l7p3do29_47ef');dl=MediaDownloader(db,save_dir=r'D:\\whale-girl\\data\\media-cache')
row=db.get_message_row('wxid_o8kbgl7wfjsy12',66,local_type=3);md5=dl._img_md5(row);files=dl._image_files('wxid_o8kbgl7wfjsy12',md5);out={'key':str(dl.detect_image_key(refresh=True)),'files':files}
for k,(p,n) in files.items():
 try:
  b=dl.decrypt_image(p);out[k]={'path':p,'dec_len':len(b),'head':b[:24].hex(),'tail':b[-16:].hex(),'sha':hashlib.sha256(b).hexdigest()}
 except Exception as e:out[k]={'error':repr(e)}
print(json.dumps(out,ensure_ascii=False,default=str))

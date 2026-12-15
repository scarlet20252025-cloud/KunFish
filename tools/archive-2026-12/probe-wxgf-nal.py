from wechatauto.db import WeChatDB
from wechatauto.media import MediaDownloader
import json
root=r'C:\Users\Administrator\Documents\xwechat_files';db=WeChatDB(db_dir=root,account='wxid_xkzz06l7p3do29_47ef');dl=MediaDownloader(db,save_dir=r'D:\\whale-girl\\data\\media-cache');row=db.get_message_row('wxid_o8kbgl7wfjsy12',66,local_type=3);md5=dl._img_md5(row);raw=dl.decrypt_image(dl._image_files('wxid_o8kbgl7wfjsy12',md5)['mid'][0]);starts=[];i=0
while True:
 i=raw.find(b'\x00\x00\x00\x01',i)
 if i<0: break
 starts.append(i);i+=4
units=[]
for j,pos in enumerate(starts):
 end=starts[j+1] if j+1<len(starts) else len(raw);nal=raw[pos+4];units.append({'pos':pos,'len':end-pos,'type':(nal>>1)&63})
print(json.dumps({'raw':len(raw),'starts':len(starts),'units':units[:80]},ensure_ascii=False))

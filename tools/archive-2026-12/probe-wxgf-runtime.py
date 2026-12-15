from wechatauto.db import WeChatDB
from wechatauto.media import MediaDownloader
from PIL import Image
from io import BytesIO
import json
root=r'C:\Users\Administrator\Documents\xwechat_files';db=WeChatDB(db_dir=root,account='wxid_xkzz06l7p3do29_47ef');dl=MediaDownloader(db,save_dir=r'D:\\whale-girl\\data\\media-cache');row=db.get_message_row('wxid_o8kbgl7wfjsy12',66,local_type=3);md5=dl._img_md5(row);raw=dl.decrypt_image(dl._image_files('wxid_o8kbgl7wfjsy12',md5)['mid'][0]);out=dl._wxgf_to_jpg(raw);result={'raw':len(raw),'out':len(out or b''),'head':(out or b'')[:8].hex()}
try:
 im=Image.open(BytesIO(out));rgb=im.convert('RGB');result.update({'size':im.size,'extrema':rgb.getextrema()})
except Exception as e:result['imageError']=repr(e)
print(json.dumps(result,ensure_ascii=False))

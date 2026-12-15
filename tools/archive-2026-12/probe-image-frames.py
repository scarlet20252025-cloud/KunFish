from wechatauto.db import WeChatDB
from wechatauto.media import MediaDownloader
from pathlib import Path
root=r'C:\Users\Administrator\Documents\xwechat_files';db=WeChatDB(db_dir=root,account='wxid_xkzz06l7p3do29_47ef');dl=MediaDownloader(db,save_dir=r'D:\\whale-girl\\data\\media-cache');row=db.get_message_row('wxid_o8kbgl7wfjsy12',66,local_type=3);md5=dl._img_md5(row);files=dl._image_files('wxid_o8kbgl7wfjsy12',md5);out=Path(r'D:\\image-probe');out.mkdir(exist_ok=True)
mid=dl.decrypt_image(files['mid'][0]);thumb=dl.decrypt_image(files['thumb'][0]);(out/'mid.wxgf').write_bytes(mid);(out/'thumb.jpg').write_bytes(thumb);jpg=dl._wxgf_to_jpg(mid);(out/'mid.jpg').write_bytes(jpg or b'');print({'mid':len(mid),'jpg':len(jpg or b''),'thumb':len(thumb),'dir':str(out)})

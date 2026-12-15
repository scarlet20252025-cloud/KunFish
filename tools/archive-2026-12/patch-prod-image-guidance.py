from pathlib import Path
p=Path(r'D:\\whale-girl\\src\\persona.js')
s=p.read_text(encoding='utf-8-sig')
old="    '- 如果收到“图片没读到/没有完整原图/识图失败”的系统占位，只能如实说明没看见图片并建议重发；不要猜画面、不要把占位文字当作图片内容，也不要继续玩梗掩盖失败。',"
new="    '- 如果收到“图片没加载出来/图片没读到/没有完整原图/识图失败”的系统占位，直接回复“图片没加载出来，请重发”；只能如实说明没看见图片，不要猜画面、不要把占位文字当作图片内容，也不要继续玩梗掩盖失败。',\n    '- 如果系统描述明确写“内容存在但模糊”，承认能看到大致内容但细节/文字模糊；不要把“模糊”说成“空白”，也不要补猜看不清的部分。',"
if old not in s: raise SystemExit('image guidance anchor not found in production persona')
s=s.replace(old,new,1)
p.write_text(s,encoding='utf-8')
print('patched image unavailable guidance')

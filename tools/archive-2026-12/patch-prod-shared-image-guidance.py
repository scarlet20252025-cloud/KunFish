from pathlib import Path
p=Path(r'D:\\whale-girl\\src\\persona.js')
s=p.read_text(encoding='utf-8-sig')
if '图片没加载出来，请重发' in s:
    print('image guidance already present')
else:
    marker="    '【对话理解与回答质量（最高优先级）】',\n"
    if marker not in s: raise SystemExit('conversation guidance marker not found')
    add="""      '- 图片不可用时必须直说：回复“图片没加载出来，请重发”；不要猜画面、不要把系统占位当图片内容、不要用玩梗掩盖失败。',
      '- 如果系统描述说“内容存在但模糊”，说明大致内容可见但文字或细节模糊；不要把模糊说成空白，也不要补猜看不清的部分。',
"""
    s=s.replace(marker,marker+add,1)
    p.write_text(s,encoding='utf-8')
    print('patched shared image guidance')

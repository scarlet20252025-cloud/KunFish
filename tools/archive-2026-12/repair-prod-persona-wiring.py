import re
from pathlib import Path
p=Path(r'D:\\whale-girl\\src\\persona.js')
s=p.read_text(encoding='utf-8-sig')
# The first repair left two source backslashes, which would print literal \\n in prompts.
s=s.replace("] .join('\\\\n');", "] .join('\\n');")
s=s.replace("].join('\\\\n');", "].join('\\n');")
# Replace the legacy fight block by anchors, preserving surrounding production code.
pat=r"    const fightBlock = msg\.fight\n.*?\n      : '\\n【本条不是挑衅】.*?;"
new="""    const fightBlock = msg.fight
      ? ('\\n' + FIGHT_STYLE + (msg.fightOnMaster ? '\\n- 只针对当前明确攻击主人回一句，不升级、不扩大攻击范围。' : '') + (msg.fightTarget ? '\\n- 目标仅在攻击对象和原话都明确时使用；不要煽动围攻、不要连续追骂。' : ''))
      : '\\n【本条不是挑衅】没有人明确攻击你或主人。用正常朋友语气回，不要延续上一轮火气。';"""
s,n=re.subn(pat,new,s,count=1,flags=re.S)
if n!=1: raise SystemExit('fightBlock replacement failed')
pat2=r"    if \(msg\.fightTarget\) \{\n      roastTail \+= .*?\n    \}"
new2="""    if (msg.fightTarget && msg.fight) {
      roastTail += '\\n\\n【目标边界】只可用一句不带脏字的短回击回应明确攻击；不要点名煽动围攻或要求继续追骂。';
    }"""
s,n=re.subn(pat2,new2,s,count=1,flags=re.S)
if n!=1: raise SystemExit('roastTail replacement failed')
if "    CORE_TEMPER\n  );" in s:
    s=s.replace("    CORE_TEMPER\n  );", "    CORE_TEMPER,\n    HUMOR_GUIDE\n  );", 1)
if "  HUMOR_GUIDE," not in s:
    s=s.replace("  CORE_TEMPER,\n  MASTER_OBEY,", "  CORE_TEMPER,\n  HUMOR_GUIDE,\n  MASTER_OBEY,", 1)
p.write_text(s,encoding='utf-8')
print('repaired production persona prompt wiring')

from pathlib import Path
p = Path(r'D:\\whale-girl\\src\\persona.js')
s = p.read_text(encoding='utf-8-sig')
start = s.index('    const fightBlock = msg.fight')
end = s.index('    // 顶嘴模式放在最后', start)
new = """    const fightBlock = msg.fight
      ? ('\\n' + FIGHT_STYLE + (msg.fightOnMaster ? '\\n- 只针对当前明确攻击主人回一句，不升级、不扩大攻击范围。' : '') + (msg.fightTarget ? '\\n- 目标仅在攻击对象和原话都明确时使用；不要煽动围攻、不要连续追骂。' : ''))
      : '\\n【本条不是挑衅】没有人明确攻击你或主人。用正常朋友语气回，不要延续上一轮火气。';
"""
s = s[:start] + new + s[end:]
start = s.index('    if (msg.fightTarget && msg.fight) {', start)
end = s.index('\n    return custom +', start)
new = """    if (msg.fightTarget && msg.fight) {
      roastTail += '\\n\\n【目标边界】只可用一句不带脏字的短回击回应明确攻击；不要点名煽动围攻或要求继续追骂。';
    }
"""
s = s[:start] + new + s[end:]
# Remove remaining legacy max-aggression directives, keeping surrounding logic intact.
s = s.replace('直接开到最大档', '只针对当前明确攻击短句回应')
s = s.replace('往死里骂', '只用一句短句设边界')
s = s.replace('直接冲这个人大骂', '只可回应当前明确攻击，不扩大攻击范围')
# Ensure default path includes the shared humor guide and custom path does too.
s = s.replace('    CORE_TEMPER\n  );', '    CORE_TEMPER,\n    HUMOR_GUIDE\n  );', 1)
if '  HUMOR_GUIDE,' not in s:
    s = s.replace('  CORE_TEMPER,\n  MASTER_OBEY,', '  CORE_TEMPER,\n  HUMOR_GUIDE,\n  MASTER_OBEY,', 1)
p.write_text(s, encoding='utf-8')
print('production persona fight block and legacy directives repaired')

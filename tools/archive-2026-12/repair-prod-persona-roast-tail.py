from pathlib import Path
p=Path(r'D:\\whale-girl\\src\\persona.js')
s=p.read_text(encoding='utf-8-sig')
start=s.index('    if (msg.fightTarget && msg.fight) {')
end=s.index('\n    return custom +', start)
new=r'''    if (msg.fightTarget && msg.fight) {
      roastTail += '\n\n【目标边界】只可用一句不带脏字的短回击回应明确攻击；不要点名煽动围攻或要求继续追骂。';
    }
'''
s=s[:start]+new+s[end:]
p.write_text(s,encoding='utf-8')
print('repaired roastTail block')

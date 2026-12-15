from pathlib import Path
p=Path('src/persona.js')
s=p.read_text(encoding='utf-8-sig')
needle="] .join('\\n');"
# Remove only the duplicate closing line immediately after ROAST_MODE.
block="const ROAST_MODE = ["
a=s.index(block)
b=s.index("/** 跟主人互相损", a)
part=s[a:b]
line="].join('\\n');\n"
if part.count(line)!=2: raise SystemExit(f'expected duplicate close twice, got {part.count(line)}')
first=part.find(line)
second=part.find(line, first+len(line))
part=part[:second]+part[second+len(line):]
s=s[:a]+part+s[b:]
p.write_text(s,encoding='utf-8')
print('removed duplicate ROAST_MODE terminator')

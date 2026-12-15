from pathlib import Path
p=Path(r'D:\\whale-girl\\src\\persona.js')
s=p.read_text(encoding='utf-8-sig')
old="] .join('"  # impossible sentinel
needle = "] .join('"
# replace the exact malformed sequence in every newly inserted array
s=s.replace("] .join('" + "\n" + "');", "] .join('\\\\n');")
s=s.replace("].join('" + "\n" + "');", "].join('\\\\n');")
p.write_text(s,encoding='utf-8')
print('repaired malformed join escapes')

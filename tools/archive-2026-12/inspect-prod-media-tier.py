from pathlib import Path
p=Path(r'D:\\whale-girl\\runtime\\python\\Lib\\site-packages\\wechatauto\\media.py')
s=p.read_text(encoding='utf-8-sig')
lines=s.splitlines()
for i,line in enumerate(lines):
    if 'def download_image' in line or 'tier ==' in line or '_h.dat' in line or '_t.dat' in line or 'best' in line:
        print(f'--- {i+1} ---')
        for j in range(max(0,i-3),min(len(lines),i+10)):
            print(f'{j+1}: {lines[j]}')

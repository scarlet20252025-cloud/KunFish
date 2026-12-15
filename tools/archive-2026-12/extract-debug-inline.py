from html.parser import HTMLParser
from pathlib import Path
class P(HTMLParser):
    def __init__(self): super().__init__(); self.parts=[]
    def handle_starttag(self, tag, attrs):
        if tag == 'script' and not dict(attrs).get('src'): self.parts.append('')
    def handle_data(self, data):
        if self.parts: self.parts[-1] += data
p=Path('web/debug.html'); x=P(); x.feed(p.read_text(encoding='utf-8'))
Path('debug-inline.js').write_text('\n\n'.join(x.parts), encoding='utf-8')
print('extracted', len(x.parts), 'inline scripts')

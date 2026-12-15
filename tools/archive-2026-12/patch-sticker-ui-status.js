const fs = require('node:fs');
const p = 'web/sticker.html';
let s = fs.readFileSync(p, 'utf8');
const re = /(\s+if \(!j\.ok\) throw new Error\([^\n]+\);\r?\n)(\s+\/\/ 服务端返回 emotions)/;
if (!re.test(s)) throw new Error('load status guard missing');
s = s.replace(re, '$1       renderStatus(j);\n$2');
fs.writeFileSync(p, s);
console.log('sticker status render inserted');

const fs = require('node:fs');
const p = 'src/vision.js';
let s = fs.readFileSync(p, 'utf8');
const valid = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const re = /const TEST_IMAGE = '[^']*';/;
if (!re.test(s)) throw new Error('TEST_IMAGE constant not found');
s = s.replace(re, `const TEST_IMAGE = '${valid}';`);
fs.writeFileSync(p, s, 'utf8');
console.log('valid vision test image installed');

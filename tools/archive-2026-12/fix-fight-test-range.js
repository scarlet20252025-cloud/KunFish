const fs = require('node:fs');
const p = 'tests/persona.test.js';
let s = fs.readFileSync(p, 'utf8');
const old = 'assert.match(prompt, /最多 1–2 句|最多1–2句|短回击/);';
const next = 'assert.match(prompt, /最多 1[–～-]2 句|最多1[–～-]2句|短回击/);';
if (!s.includes(old)) throw new Error('stale assertion not found');
fs.writeFileSync(p, s.replace(old, next), 'utf8');
console.log('fight range assertion fixed');

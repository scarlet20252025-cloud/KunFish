const fs = require('node:fs');
const p = 'web/sticker.html';
let s = fs.readFileSync(p, 'utf8');
const old = 'esc(cat.meaning || cat.description ||';
if (!s.includes(old)) throw new Error('category description expression not found');
s = s.replace(old, 'esc(categoryMeaning(cat, key) ||');
fs.writeFileSync(p, s, 'utf8');
console.log('sticker category fallback wired');

const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..');
const pages = [
  'web/index.html', 'web/advanced.html', 'web/debug.html', 'web/logs.html',
  'web/persona.html', 'web/slang.html', 'web/sticker.html',
];
const block = /<script>\s*(?:\/\/ Token 注入\s*)?\(function\s*\(\)\s*\{\s*var KEY = 'wgToken';[\s\S]*?\}\)\(\);\s*<\/script>/;
const updates = [];
for (const relative of pages) {
  const file = path.join(root, relative);
  const original = fs.readFileSync(file, 'utf8');
  const matches = original.match(block) || [];
  if (matches.length !== 1) throw new Error(`${relative}: expected one token bootstrap, found ${matches.length}`);
  let next = original.replace(block, '');
  const nav = '<script src="/assets/whale-nav.js?v=20261110-2141"></script>';
  if (!next.includes(nav)) throw new Error(`${relative}: whale-nav include missing`);
  next = next.replace(nav, '<script src="/assets/whale-auth.js?v=20261111-1206"></script>\n' + nav.replace('20261110-2141', '20261111-1206'));
  if (/sessionStorage\.setItem\(['"]wgToken/.test(next)) throw new Error(`${relative}: old token setter remains`);
  updates.push({ file, next });
}
for (const update of updates) fs.writeFileSync(update.file, update.next, 'utf8');
console.log(`updated ${updates.length} page auth bootstraps`);

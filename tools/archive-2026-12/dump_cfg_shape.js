'use strict';
const fs = require('node:fs');
const cfg = JSON.parse(fs.readFileSync('D:/whale-girl/config.json', 'utf8'));
function mask(v) {
  const s = String(v);
  if (s.length <= 8) return s ? '***' : '(empty)';
  return s.slice(0, 4) + '***' + s.slice(-4);
}
function walk(o, path) {
  for (const [k, v] of Object.entries(o || {})) {
    const p = path ? path + '.' + k : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) walk(v, p);
    else if (Array.isArray(v)) console.log('%s = [array %d]', p, v.length);
    else if (/key|token|secret|password/i.test(k)) console.log('%s = %s', p, mask(v));
    else console.log('%s = %s', p, JSON.stringify(v));
  }
}
walk(cfg, '');

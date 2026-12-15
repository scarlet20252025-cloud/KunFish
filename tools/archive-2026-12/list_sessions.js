'use strict';
const path = require('node:path');
const ROOT = 'D:/whale-girl';
process.chdir(ROOT);
const { loadConfig } = require(path.join(ROOT, 'src', 'config.js'));
const { Store } = require(path.join(ROOT, 'src', 'memory.js'));
const config = loadConfig({ root: ROOT, env: process.env });
const store = new Store({ file: config.paths.storeFile, limits: config.memory, logger: null });
const rows = [];
for (const [key, s] of store.sessions) {
  const msgs = s.messages || [];
  if (!msgs.length) continue;
  const last = msgs[msgs.length - 1];
  rows.push({ key, title: s.title, type: s.chatType, n: msgs.length, at: last.ts, last: `${last.name}: ${String(last.text).slice(0, 20)}` });
}
rows.sort((a, b) => b.at - a.at);
for (const r of rows.slice(0, 12)) {
  console.log('%s | %s | %s | n=%d | %s | %s', new Date(r.at).toISOString(), r.type, r.title, r.n, r.key, r.last);
}
store.close();

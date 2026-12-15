'use strict';
const fs = require('node:fs');
const https = require('node:https');
const cfg = JSON.parse(fs.readFileSync('D:/whale-girl/config.json', 'utf8'));
let s = {};
try { s = JSON.parse(fs.readFileSync('D:/whale-girl/data/settings.json', 'utf8')); } catch { /* */ }
const llm = s.llm || s;
const key = llm.apiKey || '';
const baseUrl = String(llm.baseUrl || '').replace(/\/+$/, '');
const u = new URL(baseUrl + '/models');
const req = https.request({
  hostname: u.hostname, port: 443, path: u.pathname, method: 'GET',
  headers: { Authorization: 'Bearer ' + key }, timeout: 30000,
}, (res) => {
  let raw = '';
  res.setEncoding('utf8');
  res.on('data', (d) => { raw += d; });
  res.on('end', () => {
    console.log('status', res.statusCode);
    try {
      const j = JSON.parse(raw);
      const ids = (j.data || j.models || []).map((m) => m.id || m.name).filter(Boolean);
      console.log('count=%d', ids.length);
      console.log(ids.join('\n'));
    } catch {
      console.log(raw.slice(0, 800));
    }
  });
});
req.on('error', (e) => console.log('ERR', e.code || e.message));
req.end();

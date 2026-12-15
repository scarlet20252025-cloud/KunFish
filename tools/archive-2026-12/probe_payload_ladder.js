'use strict';
/**
 * 载荷阶梯探针：同样的 key/model，逐步加大 system + 历史长度，
 * 找出从多大规模开始上游开始返回 200 空内容。
 */
const fs = require('node:fs');
const https = require('node:https');

function loadCfg() {
  const base = JSON.parse(fs.readFileSync('D:/whale-girl/config.json', 'utf8'));
  let s = {};
  try { s = JSON.parse(fs.readFileSync('D:/whale-girl/data/settings.json', 'utf8')); } catch { /* none */ }
  return { base, s };
}
const { base, s } = loadCfg();
const llm = s.llm || s;
const key = llm.apiKey || '';
const baseUrl = String(llm.baseUrl || 'https://api-top.com/v1').replace(/\/+$/, '');
const model = llm.model || 'gpt-6.1-terra';

function filler(n, seed) {
  const words = ['今天', '群里', '真的', '有点', '好笑', '啊', '那个', '啥', '不是', '吧', '行', '草'];
  let out = '';
  let i = seed;
  while (out.length < n) {
    out += words[i % words.length] + (i % 7 === 0 ? '，' : ' ');
    i++;
  }
  return out.slice(0, n);
}

function post(body) {
  return new Promise((resolve, reject) => {
    const u = new URL(baseUrl + '/chat/completions');
    const req = https.request({
      hostname: u.hostname, port: 443, path: u.pathname, method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key, 'Content-Length': Buffer.byteLength(body) },
      timeout: 180000,
    }, (res) => {
      let raw = '';
      res.setEncoding('utf8');
      res.on('data', (d) => { raw += d; });
      res.on('end', () => resolve({ status: res.statusCode, raw }));
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.write(body);
    req.end();
  });
}

(async () => {
  // 阶梯：system 字数 / 历史轮数
  const ladder = [
    { sys: 200, turns: 4 },
    { sys: 2500, turns: 20 },
    { sys: 2500, turns: 80 },
    { sys: 2500, turns: 200 },
  ];
  for (const L of ladder) {
    const system = '你是群友，说话短。' + filler(Math.max(0, L.sys - 20), 3);
    const messages = [{ role: 'system', content: system }];
    for (let i = 0; i < L.turns; i++) {
      messages.push({ role: i % 2 === 0 ? 'user' : 'assistant', content: filler(60, i * 13 + 7) });
    }
    messages.push({ role: 'user', content: '今天好累啊，说点什么' });
    const body = JSON.stringify({ model, messages, stream: false, max_tokens: 700, temperature: 0.85 });
    const t0 = Date.now();
    try {
      const r = await post(body);
      let j = null;
      try { j = JSON.parse(r.raw); } catch { /* */ }
      const ch = (j && j.choices && j.choices[0]) || {};
      const msg = ch.message || {};
      console.log('sys=%d turns=%d bytes=%d status=%d %dms contentLen=%d finish=%s usage=%s err=%s',
        L.sys, L.turns, body.length, r.status, Date.now() - t0,
        String(msg.content || '').length, ch.finish_reason,
        JSON.stringify((j && j.usage) || null),
        j && j.error ? JSON.stringify(j.error).slice(0, 160) : '-');
      if (r.status === 200 && !String(msg.content || '').length) {
        console.log('  raw head:', JSON.stringify(r.raw.slice(0, 400)));
      }
    } catch (e) {
      console.log('sys=%d turns=%d ERROR %s', L.sys, L.turns, e.code || e.message);
    }
  }
})();

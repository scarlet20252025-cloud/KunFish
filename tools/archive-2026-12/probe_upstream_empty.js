'use strict';
/**
 * 上游原始响应探针：用生产 config.json 的 key/model 直接打 /chat/completions，
 * 打印每次的 status、finish_reason、usage、message 字段形状、content 长度。
 * 只读，不发微信，不改配置。用法：node D:/whale-girl/probe_upstream_empty.js [次数]
 */
const fs = require('node:fs');
const https = require('node:https');

const cfg = JSON.parse(fs.readFileSync('D:/whale-girl/config.json', 'utf8'));
const ds = cfg.deepseek || {};
const key = ds.apiKey || ds.key || '';
const baseUrl = (ds.baseUrl || 'https://api-top.com/v1').replace(/\/+$/, '');
const model = ds.model || 'gpt-6.1-terra';
const N = Number(process.argv[2]) || 5;

function post(body) {
  return new Promise((resolve, reject) => {
    const u = new URL(baseUrl + '/chat/completions');
    const req = https.request({
      hostname: u.hostname,
      port: 443,
      path: u.pathname,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + key,
        'Content-Length': Buffer.byteLength(body),
      },
      timeout: 120000,
    }, (res) => {
      let raw = '';
      res.setEncoding('utf8');
      res.on('data', (d) => { raw += d; });
      res.on('end', () => resolve({ status: res.statusCode, raw }));
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(new Error('timeout')); });
    req.write(body);
    req.end();
  });
}

function summarize(raw) {
  let j;
  try { j = JSON.parse(raw); } catch { return { badJson: raw.slice(0, 300) }; }
  const ch = (j.choices && j.choices[0]) || {};
  const msg = ch.message || {};
  return {
    finish: ch.finish_reason,
    contentLen: String(msg.content || '').length,
    contentHead: JSON.stringify(String(msg.content || '').slice(0, 60)),
    msgKeys: Object.keys(msg),
    reasoningLen: String(msg.reasoning_content || '').length,
    refusal: msg.refusal || undefined,
    usage: j.usage,
    err: j.error ? { message: j.error.message, type: j.error.type, code: j.error.code } : undefined,
  };
}

(async () => {
  console.log('model=%s base=%s key=%s..%s', model, baseUrl, key.slice(0, 6), key.slice(-4));
  const variants = [
    { name: 'chat-700-t085', payload: { max_tokens: 700, temperature: 0.85 } },
    { name: 'chat-2000-t07', payload: { max_tokens: 2000, temperature: 0.7 } },
    { name: 'chat-700-stream', payload: { max_tokens: 700, temperature: 0.85 }, stream: true },
  ];
  for (const v of variants) {
    let ok = 0;
    for (let i = 0; i < N; i++) {
      const body = JSON.stringify({
        model,
        messages: [
          { role: 'system', content: '你是一个爱吐槽的群友，说话很短，一两句。' },
          { role: 'user', content: '今天好累啊，说点什么' },
        ],
        stream: Boolean(v.stream),
        ...v.payload,
      });
      const t0 = Date.now();
      try {
        const r = await post(body);
        if (v.stream) {
          // 流式：只统计 SSE 里有没有非空 delta
          const lines = r.raw.split('\n').filter((x) => x.startsWith('data: '));
          let chars = 0; let finish = null; let done = false;
          for (const ln of lines) {
            const s = ln.slice(6).trim();
            if (s === '[DONE]') { done = true; continue; }
            try {
              const o = JSON.parse(s);
              const d = (o.choices && o.choices[0] && o.choices[0].delta) || {};
              chars += String(d.content || '').length;
              if (o.choices && o.choices[0] && o.choices[0].finish_reason) finish = o.choices[0].finish_reason;
            } catch { /* skip */ }
          }
          if (chars > 0) ok++;
          console.log('[%s #%d] stream status=%d chars=%d finish=%s done=%s rawLen=%d %dms',
            v.name, i + 1, r.status, chars, finish, done, r.raw.length, Date.now() - t0);
          if (chars === 0 && r.raw.length < 2000) console.log('    raw head:', JSON.stringify(r.raw.slice(0, 800)));
        } else {
          const s = summarize(r.raw);
          if (s.contentLen > 0) ok++;
          console.log('[%s #%d] status=%d %s %dms',
            v.name, i + 1, r.status, JSON.stringify(s), Date.now() - t0);
        }
      } catch (e) {
        console.log('[%s #%d] ERROR %s %dms', v.name, i + 1, e.code || e.message, Date.now() - t0);
      }
    }
    console.log('== %s: %d/%d non-empty ==', v.name, ok, N);
  }
})();

'use strict';
/**
 * 上游原始响应探针 v2：优先读 data/settings.json（网页设置覆盖 config.json）。
 * 打印 status / finish_reason / usage / message 字段形状 / content 长度。
 * 只读，不发微信，不改配置。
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
// settings.json 可能是 {llm:{...}} 或平铺；两种都试
const llm = (s.llm && typeof s.llm === 'object') ? s.llm : (s.deepseek && typeof s.deepseek === 'object' ? s.deepseek : s);
const key = llm.apiKey || llm.key || (base.llm && base.llm.apiKey) || '';
const baseUrl = String(llm.baseUrl || (base.llm && base.llm.baseUrl) || 'https://api-top.com/v1').replace(/\/+$/, '');
const model = llm.model || (base.llm && base.llm.model) || 'gpt-6.1-terra';
const maxTokens = Number(llm.maxTokens) || 700;
const temperature = Number(llm.temperature) || 0.85;
const N = Number(process.argv[2]) || 4;

console.log('settings keys: %s', Object.keys(s).join(','));
console.log('model=%s base=%s maxTokens=%s temp=%s key=%s..%s',
  model, baseUrl, maxTokens, temperature, key.slice(0, 6), key.slice(-4));

function post(body) {
  return new Promise((resolve, reject) => {
    const u = new URL(baseUrl + '/chat/completions');
    const req = https.request({
      hostname: u.hostname, port: 443, path: u.pathname, method: 'POST',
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
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.write(body);
    req.end();
  });
}

function summarize(raw) {
  let j;
  try { j = JSON.parse(raw); } catch { return { badJson: raw.slice(0, 200) }; }
  const ch = (j.choices && j.choices[0]) || {};
  const msg = ch.message || {};
  return {
    finish: ch.finish_reason,
    contentLen: String(msg.content || '').length,
    contentHead: JSON.stringify(String(msg.content || '').slice(0, 50)),
    msgKeys: Object.keys(msg),
    reasoningLen: String(msg.reasoning_content || '').length,
    usage: j.usage,
    err: j.error ? { message: j.error.message, type: j.error.type, code: j.error.code } : undefined,
    id: j.id,
  };
}

(async () => {
  const variants = [
    { name: 'plain-700', payload: { max_tokens: 700, temperature } },
    { name: 'plain-4000', payload: { max_tokens: 4000, temperature } },
    { name: 'nothink-700', payload: { max_tokens: 700, temperature, reasoning_effort: 'none' } },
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
        stream: false,
        ...v.payload,
      });
      const t0 = Date.now();
      try {
        const r = await post(body);
        const sm = summarize(r.raw);
        if (sm.contentLen > 0) ok++;
        console.log('[%s #%d] status=%d %dms %s', v.name, i + 1, r.status, Date.now() - t0, JSON.stringify(sm));
      } catch (e) {
        console.log('[%s #%d] ERROR %s', v.name, i + 1, e.code || e.message);
      }
    }
    console.log('== %s: %d/%d non-empty ==', v.name, ok, N);
  }
})();

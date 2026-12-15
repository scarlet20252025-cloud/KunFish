'use strict';
/**
 * 空回复形态对照：同一份 ~10k 字上下文，stream=false / stream=true 各打 5 次，
 * 统计 content 是否为空、finish_reason、completion/reasoning token。
 * 目的：判断中转站的「非流式转换」是否就是丢正文的元凶。
 */
const fs = require('node:fs');
const https = require('node:https');

function loadCfg() {
  const base = JSON.parse(fs.readFileSync('D:/whale-girl/config.json', 'utf8'));
  let s = {};
  try { s = JSON.parse(fs.readFileSync('D:/whale-girl/data/settings.json', 'utf8')); } catch { /* */ }
  return { base, s };
}
const { base: cfg, s } = loadCfg();
const llm = s.llm || s;
const key = llm.apiKey || '';
const baseUrl = String(llm.baseUrl || 'https://api-top.com/v1').replace(/\/+$/, '');
const model = llm.model || 'gpt-6.1-terra';
const persona = String((cfg.persona && cfg.persona.customPrompt) || '');

function filler(n, seed) {
  const words = ['今天', '群里', '真的', '有点', '好笑', '啊', '那个', '啥', '不是', '吧', '行', '草', '在吗', '睡了'];
  let out = '';
  let i = seed;
  while (out.length < n) { out += words[i % words.length] + (i % 7 === 0 ? '，' : ' '); i++; }
  return out.slice(0, n);
}

function buildMessages() {
  const messages = [{ role: 'system', content: persona }];
  // 40 轮群聊历史，逼近真实 promptChars≈10000
  for (let i = 0; i < 40; i++) {
    messages.push({ role: i % 2 === 0 ? 'user' : 'assistant', content: filler(120, i * 17 + 3) });
  }
  messages.push({ role: 'user', content: 'xuxu：你怎么这么帅' });
  return messages;
}

function request(stream) {
  return new Promise((resolve) => {
    const body = JSON.stringify({
      model, messages: buildMessages(), stream, max_tokens: 700, temperature: 0.85,
    });
    const u = new URL(baseUrl + '/chat/completions');
    const req = https.request({
      hostname: u.hostname, port: 443, path: u.pathname, method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key, 'Content-Length': Buffer.byteLength(body) },
      timeout: 120000,
    }, (res) => {
      let raw = '';
      res.setEncoding('utf8');
      res.on('data', (d) => { raw += d; });
      res.on('end', () => {
        if (!stream) {
          let j = null; try { j = JSON.parse(raw); } catch { /* */ }
          const ch = (j && j.choices && j.choices[0]) || {};
          const msg = ch.message || {};
          const usage = (j && j.usage) || {};
          resolve({
            ok: r => r, status: res.statusCode,
            chars: String(msg.content || '').length,
            finish: ch.finish_reason,
            completion: usage.completion_tokens,
            reasoning: usage.completion_tokens_details && usage.completion_tokens_details.reasoning_tokens,
            hasContentKey: Object.prototype.hasOwnProperty.call(msg, 'content'),
          });
          return;
        }
        let chars = 0; let finish = null; let done = false;
        for (const ln of raw.split('\n')) {
          if (!ln.startsWith('data: ')) continue;
          const s2 = ln.slice(6).trim();
          if (s2 === '[DONE]') { done = true; continue; }
          try {
            const o = JSON.parse(s2);
            const d = (o.choices && o.choices[0] && o.choices[0].delta) || {};
            chars += String(d.content || '').length;
            if (o.choices && o.choices[0] && o.choices[0].finish_reason) finish = o.choices[0].finish_reason;
          } catch { /* */ }
        }
        resolve({ status: res.statusCode, chars, finish, done, stream: true });
      });
    });
    req.on('error', (e) => resolve({ error: e.code || e.message }));
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.write(body);
    req.end();
  });
}

(async () => {
  const promptLen = JSON.stringify(buildMessages()).length;
  console.log('prompt bytes=%d model=%s', promptLen, model);
  for (const stream of [false, true]) {
    let empty = 0;
    for (let i = 0; i < 5; i++) {
      const r = await request(stream);
      if (!r.chars) empty++;
      console.log('[%s #%d] %j', stream ? 'STREAM' : 'NONSTREAM', i + 1, r);
    }
    console.log('== %s: empty %d/5 ==\n', stream ? 'STREAM' : 'NONSTREAM', empty);
  }
})();

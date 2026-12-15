'use strict';
/**
 * 用生产 config.json 里真实人格 prompt + 群聊式历史，对比 max_tokens 700 / 2000 / 4000：
 * 看 finish_reason 是否 length、completion_tokens 是否被推理吃光、content 是否为空。
 */
const fs = require('node:fs');
const https = require('node:https');

const cfg = JSON.parse(fs.readFileSync('D:/whale-girl/config.json', 'utf8'));
let s = {};
try { s = JSON.parse(fs.readFileSync('D:/whale-girl/data/settings.json', 'utf8')); } catch { /* */ }
const llm = s.llm || s;
const key = llm.apiKey || '';
const baseUrl = String(llm.baseUrl || 'https://api-top.com/v1').replace(/\/+$/, '');
const model = llm.model || 'gpt-6.1-terra';
const persona = String((cfg.persona && cfg.persona.customPrompt) || '');
const userName = String((cfg.persona && cfg.persona.ownerName) || '阿泽');

console.log('persona chars=%d model=%s', persona.length, model);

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

async function once(label, maxTokens) {
  // 模拟群里一轮：几个群友闲聊 + 最后一条 @鲲鲲
  const messages = [
    { role: 'system', content: persona + '\n\n【回答长度按任务决定】' },
  ];
  const chit = [
    ['丽莎白11451世', '好无聊'],
    ['人类统合思念体', '在干吗'],
    ['丽莎白11451世', '傻逼组长说扣500'],
    ['人类统合思念体', '我们去哪玩'],
  ];
  for (const [who, said] of chit) {
    messages.push({ role: 'user', content: `${who}：${said}` });
    messages.push({ role: 'assistant', content: '哦' });
  }
  messages.push({ role: 'user', content: `丽莎白11451世：@鲲鲲 你说句话啊` });
  const body = JSON.stringify({ model, messages, stream: false, max_tokens: maxTokens, temperature: 0.85 });
  const t0 = Date.now();
  try {
    const r = await post(body);
    let j = null;
    try { j = JSON.parse(r.raw); } catch { /* */ }
    const ch = (j && j.choices && j.choices[0]) || {};
    const msg = ch.message || {};
    console.log('[%s max_tokens=%d] status=%d %dms contentLen=%d finish=%s completion=%s reasoning=%s',
      label, maxTokens, r.status, Date.now() - t0,
      String(msg.content || '').length, ch.finish_reason,
      (j && j.usage && j.usage.completion_tokens), (j && j.usage && j.usage.completion_tokens_details && j.usage.completion_tokens_details.reasoning_tokens));
    if (!String(msg.content || '').length) {
      console.log('   EMPTY! raw head:', JSON.stringify(r.raw.slice(0, 500)));
    } else {
      console.log('   text:', JSON.stringify(String(msg.content).slice(0, 80)));
    }
  } catch (e) {
    console.log('[%s] ERROR %s', label, e.code || e.message);
  }
}

(async () => {
  for (const mt of [700, 700, 2000, 4000]) {
    await once('persona', mt);
  }
})();

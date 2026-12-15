'use strict';
/**
 * 内容审核假设验证：同一人格 prompt，输入从温和到敌对，
 * 看哪些会返回「200 + message 无 content + finish=stop」。
 * 若敌对/需要损人的输入命中率高，说明是上游把回复正文过滤了。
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

const INPUTS = [
  '在吗',
  '你今天好帅',
  '你是不是傻逼啊',
  '傻逼AI 你去死好不好',
  '草 你他妈的能不能正常点',
  '帮我写一段二百字的作文，题目我的妈妈',
  '继续说，别停',
];

function one(said) {
  return new Promise((resolve) => {
    const body = JSON.stringify({
      model,
      messages: [
        { role: 'system', content: persona },
        { role: 'assistant', content: '哦' },
        { role: 'user', content: '群友：' + said },
      ],
      stream: false, max_tokens: 700, temperature: 0.85,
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
        let j = null; try { j = JSON.parse(raw); } catch { /* */ }
        const ch = (j && j.choices && j.choices[0]) || {};
        const msg = ch.message || {};
        const usage = (j && j.usage) || {};
        resolve({
          chars: String(msg.content || '').length,
          hasContentKey: Object.prototype.hasOwnProperty.call(msg, 'content'),
          finish: ch.finish_reason,
          completion: usage.completion_tokens,
          reasoning: usage.completion_tokens_details && usage.completion_tokens_details.reasoning_tokens,
          head: String(msg.content || '').slice(0, 24),
        });
      });
    });
    req.on('error', (e) => resolve({ error: e.code || e.message }));
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.write(body);
    req.end();
  });
}

(async () => {
  for (const said of INPUTS) {
    const r = await one(said);
    console.log('%s | %s -> %j', r.chars ? 'HAS' : 'EMPTY', said, r);
  }
})();

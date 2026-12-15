'use strict';
/**
 * 设计矛盾验证：人格里写着「群里没叫到我，就不出声」。
 * A 组：只给群聊记录 + 一条没点名她的消息 → 看她会不会干脆不出声（空回复）。
 * B 组：同一份内容，末尾加一句「这条是你要主动接的」→ 看是否正常接话。
 */
const fs = require('node:fs');
const https = require('node:https');

const cfg = JSON.parse(fs.readFileSync('D:/whale-girl/config.json', 'utf8'));
let s = {};
try { s = JSON.parse(fs.readFileSync('D:/whale-girl/data/settings.json', 'utf8')); } catch { /* */ }
const llm = s.llm || s;
const key = llm.apiKey || '';
const baseUrl = String(llm.baseUrl || '').replace(/\/+$/, '');
const model = llm.model || 'gpt-6.1-terra';
const persona = String((cfg.persona && cfg.persona.customPrompt) || '');

const TRANSCRIPT = [
  '丽莎白11451世: 今天上班被组长骂了',
  '人类统合思念体: 骂啥了',
  '丽莎白11451世: 说我方案是垃圾 当着全组的面',
  '人类统合思念体: 这也太不给脸了',
  '丽莎白11451世: 想找个地缝钻进去',
  '人类统合思念体: 正常 谁被这么说都想钻',
  '小马哥: 晚上打游戏不',
  '丽莎白11451世: 打 正好散散心',
  '小马哥: 那就八点',
  '丽莎白11451世: 行',
].join('\n');

const TAIL = 'xuxu: 你怎么这么帅';

function build(withDirective) {
  const sys = [
    persona,
    '',
    '【最近群聊】',
    TRANSCRIPT,
  ].join('\n') + (withDirective
    ? '\n\n【这条是你要主动接的】你没有被人点名，但你已经决定插一句。别按「群里没叫到我就不出声」处理——直接用一两句短话接住气氛，像群里突然想到什么就说一句。'
    : '');
  return [
    { role: 'system', content: sys },
    { role: 'user', content: TAIL },
  ];
}

function call(messages) {
  return new Promise((resolve) => {
    const body = JSON.stringify({ model, messages, stream: false, max_tokens: 700, temperature: 0.85 });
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
          head: String(msg.content || '').slice(0, 30),
          finish: ch.finish_reason,
          completion: usage.completion_tokens,
          reasoning: usage.completion_tokens_details && usage.completion_tokens_details.reasoning_tokens,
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
  for (const label of ['A 原样（没点名）', 'B 加一句「这条你要接」']) {
    let empty = 0;
    for (let i = 1; i <= 3; i++) {
      const r = await call(build(label.startsWith('B')));
      if (!r.chars) empty++;
      console.log('[%s #%d] %j', label, i, r);
    }
    console.log('== %s: empty %d/3 ==\n', label, empty);
  }
})();

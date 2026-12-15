'use strict';

/**
 * 图片理解：复用当前聊天模型的 provider、baseUrl、model 和 API Key。
 * 聊天模型是多模态时，图片和文字走同一条配置链，不再维护第二把 Key。
 */
const http = require('node:http');
const https = require('node:https');
const { resolveRuntime } = require('./config');

/** 64x64 纯色 PNG，用来做「测试看图」 */
const TEST_IMAGE = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

function maskKey(key) {
  const s = String(key || '');
  if (!s) return '';
  if (s.length <= 10) return s.slice(0, 2) + '****';
  return s.slice(0, 5) + '****' + s.slice(-4);
}

function currentRuntime(config) {
  try { return resolveRuntime(config); } catch { return { provider: '', providerLabel: '', model: '', baseUrl: '', apiKey: '', needsKey: true, isLocal: false }; }
}

function imageSupport(runtime) {
  const provider = String(runtime.provider || '').toLowerCase();
  const model = String(runtime.model || '').toLowerCase();
  const baseUrl = String(runtime.baseUrl || '').toLowerCase();
  if ((provider === 'deepseek' || /(^|\/)api\.deepseek\.com(\/|$)/.test(baseUrl)) && /flash/.test(model)) return 'supported';
  if (provider === 'opencode' && /flash|pro/.test(model)) return 'supported';
  if (provider === 'ollama' && /(vision|vl|llava|qwen2\.5|qwen3)/.test(model)) return 'likely';
  if (provider === 'custom' || provider === 'siliconflow' || provider === 'qwen' || provider === 'zhipu') return 'unknown';
  return 'unknown';
}

/** 给网页/状态接口看的摘要，绝不返回明文 Key。 */
function status(config) {
  const rt = currentRuntime(config);
  const support = imageSupport(rt);
  return {
    configured: Boolean(rt.apiKey) || !rt.needsKey,
    keyMasked: maskKey(rt.apiKey),
    provider: rt.provider,
    providerLabel: rt.providerLabel,
    model: rt.model,
    baseUrl: rt.baseUrl,
    imageSupport: support,
    hint: support === 'supported'
      ? '自动复用当前多模态模型的 API Key、接口地址和模型名'
      : '自动复用当前模型配置；如果该模型不支持图片，测试会返回接口的明确错误',
  };
}

const DEFAULT_PROMPT = [
  '把这张图看清，用纯文本回答（不要 JSON、不要 markdown 代码块）：',
  '先做一次图像有效性自检：逐块检查整张图是否真的全白/全黑/透明；只要看到任何颜色块、边框、阴影、按钮、文字、图标、人物或界面布局，就绝对不能写“纯白”“空白”或“没有内容”，先描述你实际看到的颜色和位置。只有确认所有区域都没有可见像素时，才可以判定整张图为空白。',
  '如果图像有内容但太小、压缩或模糊，写“内容存在但模糊”，并描述能确认的形状、颜色和布局；不要把看不清改写成空白，更不要根据文件名、历史图片或猜测补内容。',
  '1. 如果是微信截图：只看气泡位置判断说话人——左边气泡一律写「对方：」，右边绿色气泡一律写「本人：」，不要根据内容猜谁是谁，也不要把气泡里的「主人」「鲸鲸」当成说话人标签。',
  '2. 逐条转写文字，顺序从上到下；顶部的群名、时间、未读数、电量也写出来。',
  '3. 如果是其他截图：把界面上的按钮、数字、标题、颜色和布局按位置简单说清。照片或表情包：说清主体、场景、动作、画面里的字。',
  '最后一行用一句话总结这张图在说什么。',
  '截图只要有任何可见内容就必须报告；看不清的字写「模糊」，绝对不要编造，也不要省略、合并或只写大意。',
  '总长度控制在 900 字以内；宁可条目短一点，也不要漏掉人和话。',
].join('\n');

/**
 * 给「模型不支持图片输入」的降级路径用：
 * 只要一句能接住话的描述，不要那种逐条转写 900 字的 OCR 报告。
 */
const CHAT_FALLBACK_PROMPT = [
  '用一两句话（40~90 字）说清这张图里最显眼的东西：主体是谁/是什么、在做什么、整体色调或氛围。',
  '先确认不是全白/全黑/透明；只要有任何可见内容就必须描述，看不清就写“有点糊”。不要逐字转写截图，不要编造。',
].join('\n');

function postJson(url, body, headers, timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    const payload = Buffer.from(JSON.stringify(body), 'utf8');
    let u;
    try { u = new URL(url); } catch { reject(new Error('模型接口地址不合法：' + url)); return; }
    const isHttps = u.protocol === 'https:';
    const transport = isHttps ? https : http;
    const req = transport.request({
      hostname: u.hostname,
      port: u.port || (isHttps ? 443 : 80),
      path: u.pathname + u.search,
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': payload.length, ...headers },
      timeout: timeoutMs,
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        try { resolve({ status: res.statusCode, json: JSON.parse(Buffer.concat(chunks).toString('utf8')) }); }
        catch (err) { reject(err); }
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    req.write(payload);
    req.end();
  });
}

function sniffMime(imageBase64) {
  const b64 = String(imageBase64 || '').replace(/^data:[^,]*,/, '').replace(/\s+/g, '');
  let buf;
  try { buf = Buffer.from(b64.slice(0, 32), 'base64'); } catch { return ''; }
  if (!buf || buf.length < 12) return '';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.slice(0, 3).toString('ascii') === 'GIF') return 'image/gif';
  if (buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  if (buf.slice(0, 4).toString('ascii') === 'wxgf') return 'image/wxgf';
  return '';
}

async function describe(config, { imageBase64, mime = 'image/jpeg', prompt = '', client = null, signal = null } = {}) {
  const rt = currentRuntime(config);
  const options = (config && config.vision) || {};
  const baseUrl = String(rt.baseUrl || '').replace(/\/+$/, '');
  const apiKey = String(rt.apiKey || '').trim();
  const model = String(rt.model || '').trim();
  if (!imageBase64) throw new Error('没有图片数据');
  const detectedMime = sniffMime(imageBase64) || mime || 'image/jpeg';
  if (detectedMime === 'image/wxgf') throw new Error('这张图是微信的 wxgf/HEVC 私有格式，需要本机有 ffmpeg 才能转成图片；请检查桥接启动日志里有没有「找到 ffmpeg」');
  if (!baseUrl || !model) throw new Error('当前模型配置不完整：请到「高级设置」填写接口地址和模型名');
  if (!apiKey && rt.needsKey) throw new Error('当前模型没有 API Key：请到「高级设置」填写上方的 API Key');
  const realMime = detectedMime;
  const cleanB64 = String(imageBase64).replace(/^data:[^,]*,/, '').replace(/\s+/g, '');
  const body = {
    model,
    messages: [{ role: 'user', content: [
      { type: 'image_url', image_url: { url: `data:${realMime};base64,${cleanB64}` } },
      { type: 'text', text: prompt || DEFAULT_PROMPT },
    ] }],
    temperature: 0.1,
    max_tokens: Number(options.maxTokens) || 1600,
  };
  if (client) {
    if (client.isMock) throw new Error('当前处于演示模式，图片不会发给模型；请在高级设置关闭演示模式');
    if (typeof client.completeMessages !== 'function') throw new Error('当前聊天客户端不支持多模态请求');
    return client.completeMessages(body.messages, { maxTokens: Number(options.maxTokens) || 1600, temperature: 0.1, signal });
  }
  const endpoint = /\/chat\/completions$/.test(baseUrl) ? baseUrl : baseUrl + '/chat/completions';
  const resp = await postJson(endpoint, body, apiKey ? { Authorization: 'Bearer ' + apiKey } : {}, Number(options.timeoutMs) || 30000);
  if (resp.status !== 200) {
    const msg = (resp.json && resp.json.error && (resp.json.error.message || resp.json.error.code)) || ('HTTP ' + resp.status);
    throw new Error('当前模型图片接口返回：' + msg + (resp.status === 400 ? '（请确认当前模型支持图片输入）' : ''));
  }
  const text = resp.json && resp.json.choices && resp.json.choices[0] && resp.json.choices[0].message && resp.json.choices[0].message.content;
  return String(text || '').trim();
}

// 保留旧导出名，调用方和第三方脚本升级期间仍可读取当前主模型 Key。
function resolveKey(config) { return String(currentRuntime(config).apiKey || '').trim(); }

module.exports = { describe, resolveKey, status, TEST_IMAGE, maskKey, sniffMime, CHAT_FALLBACK_PROMPT };

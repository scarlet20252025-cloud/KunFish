'use strict';

/**
 * 图片识别：提示词要够细，桥接要拿完整图而不是缩略图。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const visionSrc = fs.readFileSync(path.join(root, 'src', 'vision.js'), 'utf8');
const bridgeSrc = fs.readFileSync(path.join(root, 'examples', 'wechatauto_bridge.py'), 'utf8');

test('视觉提示词要求逐条转写，并且分清左右气泡', () => {
  assert.match(visionSrc, /对方：/, '要教它标「对方：」');
  assert.match(visionSrc, /本人：/, '要教它标「本人：」');
  assert.match(visionSrc, /左边气泡|左边/, '要按气泡位置判断说话人');
  assert.match(visionSrc, /逐条转写|从上到下/);
  assert.match(visionSrc, /不要编造|不要编/);
});

test('统一视觉请求使用当前聊天模型的输出上限', () => {
  const m = visionSrc.match(/max_tokens:\s*([^\n]+)/);
  assert.ok(m, '找不到 max_tokens');
  assert.match(m[1], /Number\(options\.maxTokens\)\s*\|\|\s*1600/, '默认上限应来自统一视觉配置');
  // 提示词里的字数上限必须小于默认 max_tokens 的容量，否则会被硬切断
  const cap = visionSrc.match(/总长度控制在 (\d+) 字以内/);
  assert.ok(cap, '找不到提示词长度上限');
  assert.ok(Number(cap[1]) <= 1600, '提示词上限别超过 1600 字：' + cap[1]);
});

test('桥接先拿本地完整档，缺失时只查看原图且不拿缩略图', () => {
  assert.match(bridgeSrc, /tier="full"/, '识图先请求本机 full 档位');
  assert.match(bridgeSrc, /download_image_original\(/, 'full 缺失时应尝试微信查看原图');
  assert.match(bridgeSrc, /_save_via_button\s*=\s*blocked_save/, '必须屏蔽 Explorer 保存回退');
  assert.doesNotMatch(bridgeSrc, /tier="best"/, '不能回退到 best 缩略图档位');
  assert.match(bridgeSrc, /图片档位/, '要记日志，方便排查');
});

test('full 解密后无可见像素时只尝试一次安全原图并诚实跳过', () => {
  assert.match(bridgeSrc, /_used_safe_original\s*=\s*False/);
  assert.match(bridgeSrc, /full 档解密后无可见像素，尝试安全查看原图/);
  assert.match(bridgeSrc, /_download_original_without_save\(msg, _image_tag\)/);
  assert.match(bridgeSrc, /reason=blank_full_no_safe_original/);
  assert.match(bridgeSrc, /_used_safe_original\s*=\s*True/);
});
test('桥接等待后端多模态有限重试完成，传输失败不从外层重复发图', () => {
  assert.match(bridgeSrc, /timeout=220/);
  assert.match(bridgeSrc, /后端有限重试已结束，不重复启动请求/);
  assert.match(bridgeSrc, /不从桥接层重复请求/);
  assert.match(bridgeSrc, /疑似误判空白：msg_id=.*准备纠偏重试/);
});

test('桥接用 BOM 安全的方式读配置（否则 token 读不到，她就不理人）', () => {
  assert.match(bridgeSrc, /utf-8-sig/, 'config.json 带 BOM 时 json.load 会失败');
  assert.match(bridgeSrc, /webhook token/, '启动时要打印 token 状态');
});

test('图片描述长度有上限，不会把上下文塞爆（长截图分段后放宽到 1200）', () => {
  const m = bridgeSrc.match(/if len\(text\) > (\d+):/);
  assert.ok(m, '桥接里没找到长度截断');
  assert.ok(Number(m[1]) >= 600 && Number(m[1]) <= 2000, '截断长度不合理：' + m[1]);
});

/* ---------------- 当前聊天模型的统一配置 ---------------- */

const os = require('node:os');
const vision = require('../src/vision');

function makeCfg(settings = {}, deepseek = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-vis-'));
  const file = path.join(dir, 'settings.json');
  const provider = settings.provider || deepseek.provider || 'custom';
  const baseUrl = settings.baseUrl || deepseek.baseUrl || 'http://127.0.0.1:9/v1';
  const model = settings.model || deepseek.model || 'vision-test';
  const apiKey = Object.prototype.hasOwnProperty.call(settings, 'apiKey')
    ? settings.apiKey
    : Object.prototype.hasOwnProperty.call(deepseek, 'apiKey')
      ? deepseek.apiKey
      : 'main-model-key-123456';
  fs.writeFileSync(file, JSON.stringify({ provider, baseUrl, model, apiKey, ...settings }), 'utf8');
  return {
    config: { deepseek: { provider, baseUrl, model, apiKey, ...deepseek }, paths: { settingsFile: file }, env: {} },
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 80 }),
  };
}

test('图片识别复用当前聊天模型的 Key，不读取旧独立视觉 Key', () => {
  const { config, cleanup } = makeCfg({ visionApiKey: 'obsolete-vision-key', apiKey: 'settings-main-key-123456' });
  assert.equal(vision.resolveKey(config), 'settings-main-key-123456');
  assert.equal(vision.status(config).configured, true);
  assert.equal(vision.status(config).model, 'vision-test');
  cleanup();
});

test('命名模型 profile 的接口、模型和 profileKey 与图片识别共用', () => {
  const { config, cleanup } = makeCfg({
    activeProfileId: 'visionprofile',
    modelProfiles: [{ id: 'visionprofile', name: 'Vision profile', provider: 'custom', baseUrl: 'http://127.0.0.1:10/v1', model: 'profile-vision', temperature: 0.7 }],
    profileKeys: { visionprofile: 'profile-main-key-123456' },
    visionApiKey: 'obsolete-vision-key',
  });
  const st = vision.status(config);
  assert.equal(vision.resolveKey(config), 'profile-main-key-123456');
  assert.equal(st.baseUrl, 'http://127.0.0.1:10/v1');
  assert.equal(st.model, 'profile-vision');
  assert.doesNotMatch(st.keyMasked, /profile-main-key/);
  cleanup();
});

test('status 只回显掩码，并从当前主模型派生 Key 状态', () => {
  const { config, cleanup } = makeCfg({ apiKey: 'secret-main-key-1234567890' });
  const st = vision.status(config);
  assert.equal(st.configured, true);
  assert.doesNotMatch(JSON.stringify(st), /secret-main-key-1234567890/);
  assert.match(st.keyMasked, /\*\*\*\*/);
  cleanup();
});

test('主模型缺 Key 时提示去统一的高级设置配置', async () => {
  const { config, cleanup } = makeCfg({}, { apiKey: '', provider: 'deepseek', baseUrl: 'https://api.deepseek.com', model: 'deepseek-flash' });
  await assert.rejects(
    () => vision.describe(config, { imageBase64: vision.TEST_IMAGE, mime: 'image/png' }),
    (err) => /当前模型没有 API Key/.test(err.message) && /高级设置/.test(err.message)
  );
  cleanup();
});

test('聊天客户端提供多模态传输时，图片内容通过该客户端发送并传递取消信号', async () => {
  const { config, cleanup } = makeCfg();
  let captured;
  const controller = new AbortController();
  const client = { isMock: false, completeMessages: async (messages, options) => { captured = { messages, options }; return '蓝色'; } };
  const text = await vision.describe(config, { imageBase64: vision.TEST_IMAGE, mime: 'image/png', client, signal: controller.signal, prompt: '识别颜色' });
  assert.equal(text, '蓝色');
  assert.equal(captured.messages[0].content[0].image_url.url.startsWith('data:image/png;base64,'), true);
  assert.equal(captured.messages[0].content[1].text, '识别颜色');
  assert.equal(captured.options.signal, controller.signal);
  cleanup();
});

/* ---------------- 真实格式 & 微信私有容器（wxgf） ---------------- */

test('微信的 wxgf 图能被认出来，不会再当 jpeg 发出去', () => {
  const wx = Buffer.concat([Buffer.from('wxgf'), Buffer.alloc(200)]);
  assert.equal(vision.sniffMime(wx.toString('base64')), 'image/wxgf');
  assert.equal(vision.sniffMime(Buffer.from([0xff, 0xd8, 0xff, 0, 0, 0, 0, 0, 0, 0, 0, 0]).toString('base64')), 'image/jpeg');
});

test('wxgf 直发时立刻给出可操作的报错，不白花一次模型调用', async () => {
  const { config, cleanup } = makeCfg({}, { apiKey: 'k-123456789' });
  await assert.rejects(
    () => vision.describe(config, { imageBase64: Buffer.from('wxgf' + '0'.repeat(200)).toString('base64') }),
    (err) => /wxgf|HEVC/.test(err.message) && /ffmpeg/.test(err.message)
  );
  cleanup();
});

test('多模态请求使用统一聊天客户端的模型与 token 上限', () => {
  assert.match(visionSrc, /client.completeMessages/);
  assert.match(visionSrc, /options.maxTokens/);
});

test('桥接会自己把 ffmpeg 找出来，并处理 wxgf 和长截图', () => {
  assert.match(bridgeSrc, /def ensure_ffmpeg_env/);
  assert.match(bridgeSrc, /_wxgf_to_jpg/, '要真的转码，而不是原样发');
  assert.match(bridgeSrc, /长截图/, '长截图要分段识别');
  assert.match(bridgeSrc, /本机 ffmpeg 没能转出来/, '转不出来要说人话');
});

test('普通单图随聊天直传，人格模型自己看图而不是评价转述', () => {
  assert.match(bridgeSrc, /def prepare_image_parts/, '图片准备要抽成两条路径共用');
  assert.match(bridgeSrc, /def direct_image_payload/, '必须有单图直传入口');
  assert.match(bridgeSrc, /payload\["images"\] = payload_images/, '图片要随 /webhook 一起发给服务端');
  assert.match(bridgeSrc, /图片进入人格（直传）/, '直传成功要留一条可排查的日志');
  assert.match(bridgeSrc, /directImage/, '要能在配置里关掉直传');
  // 直传分支里绝不能再走一遍 describe_image，否则又变成「先转述再评价」。
  const start = bridgeSrc.indexOf('_direct_images, _img_tag = direct_image_payload');
  const end = bridgeSrc.indexOf('desc = describe_image(_image_source, prepared=_prepared)');
  assert.ok(start > 0 && end > start, '找不到直传分支');
  assert.doesNotMatch(bridgeSrc.slice(start, end), /describe_image/);
});

test('直传会把长边压到 1280，避免 base64 撑爆请求体', () => {
  assert.match(bridgeSrc, /DIRECT_IMAGE_MAX_SIDE\s*=\s*1280/);
  assert.match(bridgeSrc, /max\(w, h\) > DIRECT_IMAGE_MAX_SIDE/);
  assert.match(bridgeSrc, /quality=82/);
});

test('模型不支持图片时有短描述兜底，而不是把错误甩给用户', () => {
  assert.match(visionSrc, /CHAT_FALLBACK_PROMPT/);
  assert.match(visionSrc, /40~90 字/);
  const botSrc = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'src', 'bot.js'), 'utf8');
  assert.match(botSrc, /stripImageParts/, '降级时要把图片 part 去掉');
  assert.match(botSrc, /不支持图片输入，已改用文字描述降级重试/);
});

test('图片准备失败要返回四元组，引用图片要补会话 id 并优先直传', () => {
  const start = bridgeSrc.indexOf('def prepare_image_parts');
  const end = bridgeSrc.indexOf('def describe_image', start);
  assert.ok(start > 0 && end > start);
  const block = bridgeSrc.slice(start, end);
  assert.doesNotMatch(block, /^\s*return ""\s*$/m, '失败分支返回空串会让四元组解包直接抛 ValueError');
  assert.match(block, /return \[\], "", _image_tag, False/);
  assert.match(bridgeSrc, /_m2\["username"\] = _m2\.get\("username"\) or username/, 'db 行没有 username，必须用会话 id 补上');
  assert.match(bridgeSrc, /引用图片直传/);
  assert.match(bridgeSrc, /direct_image_payload\(_m2, prepared=_prepared2\)/);
});

test('图片首次取不到会隔 1.5 秒完整重试一次，而不是立刻让用户重发', () => {
  assert.match(bridgeSrc, /图片首次未取到，1\.5s 后完整重试一次/);
  assert.match(bridgeSrc, /time\.sleep\(1\.5\)/);
});

test('长截图也直传：多段各自作为独立画面，不再退回 OCR 转写', () => {
  const start = bridgeSrc.indexOf('def direct_image_payload');
  const end = bridgeSrc.indexOf('def prepare_video_payload', start);
  const block = bridgeSrc.slice(start, end);
  assert.ok(start > 0 && end > start, '找不到 direct_image_payload');
  assert.doesNotMatch(block, /len\(parts\) > 1/, '不能再因为多段就放弃直传');
  assert.doesNotMatch(block, /reason=long_screenshot_parts/, '旧的「长截图跳过直传」分支必须移除');
  assert.match(block, /for idx, part in enumerate\(parts\[:DIRECT_IMAGE_MAX_PARTS\]\)/, '多段要逐段直传');
  assert.match(bridgeSrc, /DIRECT_IMAGE_MAX_PARTS = 6/);
});

test('图片分流与直传结果都有可排查的日志，且不打印转写正文', () => {
  assert.match(bridgeSrc, /图片分流：msg_id=%s parts=%d visible=%s direct_enabled=%s/, '每次图片都要有无条件分流日志');
  assert.match(bridgeSrc, /图片直传：msg_id=%s parts=%d\/%d sizes=%s b64_total=%d/);
  assert.match(bridgeSrc, /图片直传跳过：msg_id=%s reason=no_parts/);
  assert.match(bridgeSrc, /图片识别完成：msg_id=%s chars=%d/, '转写正文不能进日志，只留字数');
  assert.doesNotMatch(bridgeSrc, /log\("图片识别：", text\[:80\]\)/, '旧的整段转写日志必须移除');
});

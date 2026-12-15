const fs = require('node:fs');
const p = 'tests/vision.test.js';
let s = fs.readFileSync(p, 'utf8');
const start = s.indexOf('/* ---------------- Key 的查找顺序');
const end = s.indexOf('/* ---------------- 真实格式', start);
if (start < 0 || end < 0) throw new Error('vision test replacement anchors missing');
const replacement = `/* ---------------- 当前聊天模型的统一配置 ---------------- */

const os = require('node:os');
const vision = require('../src/vision');

function makeCfg(settings = {}, deepseek = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-vis-'));
  const file = path.join(dir, 'settings.json');
  fs.writeFileSync(file, JSON.stringify(settings), 'utf8');
  return {
    config: { deepseek: { provider: 'custom', baseUrl: 'http://127.0.0.1:9/v1', model: 'vision-test', apiKey: 'main-model-key-123456', ...deepseek }, paths: { settingsFile: file }, env: {} },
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
  assert.match(st.keyMasked, /\\*\\*\\*\\*/);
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

test('聊天客户端提供多模态传输时，图片内容通过该客户端发送', async () => {
  const { config, cleanup } = makeCfg();
  let captured;
  const client = { isMock: false, completeMessages: async (messages, options) => { captured = { messages, options }; return '蓝色'; } };
  const text = await vision.describe(config, { imageBase64: vision.TEST_IMAGE, mime: 'image/png', client, prompt: '识别颜色' });
  assert.equal(text, '蓝色');
  assert.equal(captured.messages[0].content[0].image_url.url.startsWith('data:image/png;base64,'), true);
  assert.equal(captured.messages[0].content[1].text, '识别颜色');
  cleanup();
});

`;
s = s.slice(0, start) + replacement + s.slice(end);
const old = `test('智谱的 max_tokens 不超过 1024（超过会被 400 拒掉）', () => {
  const m = visionSrc.match(/max_tokens:\\s*([^\\n]+)/);
  assert.ok(m, '找不到 max_tokens');
  assert.match(m[1], /1024/, '智谱上限 1024，必须按服务商区分');
  assert.match(visionSrc, /bigmodel/);
});`;
if (s.includes(old)) s = s.replace(old, `test('多模态请求使用统一聊天客户端的模型与 token 上限', () => {
  assert.match(visionSrc, /client\.completeMessages/);
  assert.match(visionSrc, /options\.maxTokens/);
});`);
fs.writeFileSync(p, s, 'utf8');
console.log('vision tests updated');

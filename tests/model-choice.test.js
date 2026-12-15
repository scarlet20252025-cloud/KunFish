'use strict';

/**
 * 模型设置「保存 + 读取选择」契约。
 *
 * 用户 11-13 20:57 反馈：「模型设保存和读取选择功能你也没做出来，你这里只能保存，
 * 却不能读取选择之前使用的 deepseek 官方模型，而且界面设计很杂乱」。
 * 两个真实断点：
 *   ① PROVIDERS.deepseek 仍列旧官方名 deepseek-chat / deepseek-reasoner，
 *      界面上根本选不回 deepseek-flash（官方 2026-11 实测只有 flash / v4-pro）；
 *   ② saveSettings() 在 activeProfileId 生效时，把表单里新填的 model/baseUrl/provider
 *      静默改回命名配置旧值，保存完一刷新又变回去。
 * 另加前端静态契约，保证「选中配置即读回表单」与主区分组不会被改丢。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { startServer } = require('../server');
const { PROVIDERS, DEFAULT_CONFIG } = require('../src/config');

const root = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

async function boot() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-choice-'));
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({
    server: { host: '127.0.0.1', port: 0, openBrowser: false },
    deepseek: { provider: 'deepseek', baseUrl: 'https://api.deepseek.com', model: 'deepseek-flash', apiKey: 'local-fake-secret' },
    group: { requireAt: true },
  }));
  const app = await startServer({ root: dir, env: { WHALE_LOG_FILE: '' }, port: 0, openBrowser: false, watchConfig: false });
  return {
    ...app,
    cleanup: async () => {
      await app.close();
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 4, retryDelay: 20 });
    },
  };
}

const settingsGet = (app) => fetch(app.url + '/api/settings', { cache: 'no-store' }).then((r) => r.json());
const settingsPost = (app, body) => fetch(app.url + '/api/settings', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
}).then(async (r) => ({ status: r.status, data: await r.json() }));
const profilePost = (app, body) => fetch(app.url + '/api/settings/profiles', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
}).then((r) => r.json());

test('DeepSeek 官方候选与默认值是实测模型名，不再列旧名/中转站别名', () => {
  const ds = PROVIDERS.deepseek;
  assert.equal(ds.model, 'deepseek-flash');
  assert.equal(DEFAULT_CONFIG.deepseek.model, 'deepseek-flash');
  assert.ok(ds.models.includes('deepseek-flash'));
  assert.ok(ds.models.includes('deepseek-v4-pro'));
  for (const stale of ['deepseek-chat', 'deepseek-reasoner', 'deepseek-v4.1-flash']) {
    assert.ok(!ds.models.includes(stale), stale + ' 不是官方模型名，别放进候选');
  }
  assert.equal(ds.baseUrl, 'https://api.deepseek.com');
});

test('端到端：保存模型选择后能读回，并能切回 DeepSeek 官方模型', async () => {
  const app = await boot();
  try {
    const initial = await settingsGet(app);
    assert.equal(initial.ok, true);
    assert.ok(initial.selected, 'GET 必须返回用户保存过的选择');
    assert.ok(initial.providers.deepseek.models.includes('deepseek-flash'));

    const saved = await settingsPost(app, {
      provider: 'deepseek', baseUrl: 'https://api.deepseek.com', model: 'deepseek-v4-pro', mock: false,
    });
    assert.equal(saved.status, 200);
    assert.equal(saved.data.settings.model, 'deepseek-v4-pro');

    const after = await settingsGet(app);
    assert.equal(after.model, 'deepseek-v4-pro', '刷新后运行态要等于保存的选择');
    assert.equal(after.selected.model, 'deepseek-v4-pro', '刷新后 selected 要能读回');

    // 用户抱怨的核心场景：从别的模型切回之前用的官方 deepseek-flash
    const back = await settingsPost(app, {
      provider: 'deepseek', baseUrl: 'https://api.deepseek.com', model: 'deepseek-flash', mock: false,
    });
    assert.equal(back.data.settings.model, 'deepseek-flash');
    const reread = await settingsGet(app);
    assert.equal(reread.model, 'deepseek-flash');
    assert.equal(reread.selected.model, 'deepseek-flash');
  } finally { await app.cleanup(); }
});

test('命名配置激活后，表单里改的模型不再被静默回滚', async () => {
  const app = await boot();
  try {
    const profile = {
      profileAction: 'save',
      profile: {
        id: 'ds-official', name: 'DeepSeek 官方 Flash', provider: 'deepseek',
        baseUrl: 'https://api.deepseek.com', model: 'deepseek-flash', temperature: 0.95,
        apiKey: 'profile-fake-secret',
      },
    };
    assert.equal((await profilePost(app, profile)).ok, true);
    assert.equal((await profilePost(app, { profileAction: 'activate', id: 'ds-official' })).ok, true);
    const active = await settingsGet(app);
    assert.equal(active.activeProfileId, 'ds-official');
    assert.equal(active.model, 'deepseek-flash');

    const changed = await settingsPost(app, {
      provider: 'deepseek', baseUrl: 'https://api.deepseek.com', model: 'deepseek-v4-pro', mock: false,
    });
    assert.equal(changed.data.settings.model, 'deepseek-v4-pro', '保存响应不能回退到旧配置');
    const after = await settingsGet(app);
    assert.equal(after.model, 'deepseek-v4-pro', 'GET 读回不能是命名配置旧值');
    assert.equal(after.selected.model, 'deepseek-v4-pro');
    assert.equal(after.activeProfileId, 'ds-official', '仍归属同一命名配置');
    const stored = after.modelProfiles.find((p) => p.id === 'ds-official');
    assert.equal(stored.model, 'deepseek-v4-pro', '改动要同步回命名配置，避免下次激活又回滚');
  } finally { await app.cleanup(); }
});

test('界面契约：已保存配置选中即读回表单，次要控件折叠，官方模型有提示', () => {
  const html = read('web/advanced.html');
  const server = read('server.js');
  assert.match(html, /function fillFromProfile\(id\)/, '必须有读回表单的函数');
  assert.match(html, /\$\('profileSelect'\)\.addEventListener\('change'/, '下拉选中要触发读回');
  assert.match(html, /<details class="more">/, '次要控件要折叠，避免界面杂乱');
  assert.match(html, /id="currentModelLabel"/, '要显示当前生效模型');
  assert.match(html, /function refreshModelList\(\)/, '切服务/读回配置都要刷新模型候选');
  assert.match(server, /selected: \{/, 'GET /api/settings 要返回 selected');
});

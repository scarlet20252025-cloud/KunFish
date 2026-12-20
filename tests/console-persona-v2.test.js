'use strict';

/**
 * 控制台前端（调试台 web/debug.html + 高级设置 web/advanced.html）必须保留「人格系统 v2」4 个开关入口：
 *   personaRulesV2 / personaVerifier / addressJudge / factsV2
 *
 * 这些 key 与 src/features.js 的 REGISTRY 一致：
 *   - 页面从 GET /api/features 动态读取 label / desc / value（不硬编码开关值）；
 *   - 切换走 POST /api/features { key, value }，与原有「功能开关」共用同一套请求方式；
 *   - 「功能开关」卡片实际在 debug.html；advanced.html 是高级设置页，也挂了同一组开关。
 * 本测试只做静态源码断言，防止以后改页面时把这 4 个 key 或切换逻辑删掉。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

const PERSONA_V2_KEYS = ['personaRulesV2', 'personaVerifier', 'addressJudge', 'factsV2'];
const debugPage = read('web/debug.html');
const advancedPage = read('web/advanced.html');
const featuresSource = read('src/features.js');

function declaredKeys(source, label) {
  const match = source.match(/PERSONA_V2_KEYS\s*=\s*\[([^\]]*)\]/);
  assert.ok(match, label + ' 必须声明 PERSONA_V2_KEYS 数组');
  return Array.from(match[1].matchAll(/'([^']+)'/g)).map((m) => m[1]);
}

test('4 个新开关都在后端 src/features.js 登记表里', () => {
  for (const key of PERSONA_V2_KEYS) {
    assert.match(featuresSource, new RegExp("key:\\s*'" + key + "'"), 'src/features.js 缺少 key: ' + key);
    assert.match(featuresSource, new RegExp("path:\\s*'features\\." + key + "'"), 'src/features.js 缺少 path: features.' + key);
  }
});

test('调试台有「人格系统 v2」卡片，并按 key 声明 4 个开关', () => {
  assert.match(debugPage, /id="personaV2Card"/, '调试台缺少人格系统 v2 卡片');
  assert.match(debugPage, /id="personaV2List"/, '调试台缺少人格系统 v2 开关列表容器');
  assert.match(debugPage, /id="personaV2Status"/, '调试台缺少记忆层只读说明行');
  assert.match(debugPage, /<h2>人格系统 v2<\/h2>/, '卡片标题必须是「人格系统 v2」');
  assert.deepEqual(new Set(declaredKeys(debugPage, 'web/debug.html')), new Set(PERSONA_V2_KEYS));
  for (const key of PERSONA_V2_KEYS) {
    assert.match(debugPage, new RegExp('\\b' + key + ":\\s*\\{ label:"), '调试台兜底文案缺少 ' + key);
  }
});

test('调试台从 /api/features 动态读取 4 个 key，并按 key 渲染 label/desc/当前值', () => {
  assert.match(debugPage, /fetch\('\/api\/features'\)/, '调试台必须从 /api/features 动态读取开关');
  assert.match(debugPage, /const byKey = new Map\(\)/, '调试台要按 key 建索引，而不是写死开关值');
  assert.match(debugPage, /for \(const key of PERSONA_V2_KEYS\)/, '按 PERSONA_V2_KEYS 顺序渲染 4 个开关');
  assert.match(debugPage, /byKey\.get\(key\)/, '从接口返回里按 key 取开关');
  assert.match(debugPage, /label\.textContent = f\.label \|\| fallback\.label \|\| key/, 'label 以接口返回为准');
  assert.match(debugPage, /desc\.textContent = f\.desc \|\| fallback\.desc \|\| ''/, 'desc 以接口返回为准');
  assert.match(debugPage, /box\.checked = Boolean\(f\.value\)/, '复选框要带当前值');
  assert.match(debugPage, /'当前：开' : '当前：关'/, '要显示当前开关状态');
});

test('调试台沿用 POST /api/features {key,value} 切换，v2 开关不在功能开关表里重复渲染', () => {
  assert.match(
    debugPage,
    /async function postFeatureToggle\(key, value\)[\s\S]*?fetch\('\/api\/features',\s*\{\s*method:\s*'POST'[\s\S]*?body:\s*JSON\.stringify\(\{\s*key:\s*key,\s*value:\s*value\s*\}\)/,
    '调试台切换开关必须 POST /api/features {key,value}'
  );
  assert.match(debugPage, /await postFeatureToggle\(key, box\.checked\)/, '人格系统 v2 开关要用统一切换函数');
  assert.match(debugPage, /await postFeatureToggle\(f\.key, box\.checked\)/, '原功能开关表也要走统一切换函数');
  assert.match(debugPage, /if \(v2Host && PERSONA_V2_KEYS\.includes\(f\.key\)\) continue;/, '4 个 key 由人格系统 v2 卡片专属渲染，避免重复');
  assert.match(debugPage, /box\.dataset\.key = key;/, '控件要带 key，便于定位');
});

test('高级设置页也有「人格系统 v2」卡片，并声明同样的 4 个 key', () => {
  assert.match(advancedPage, /id="personaV2Card"/, '高级页缺少人格系统 v2 卡片');
  assert.match(advancedPage, /id="personaV2List"/, '高级页缺少人格系统 v2 开关列表容器');
  assert.match(advancedPage, /id="personaV2Status"/, '高级页缺少记忆层只读说明行');
  assert.match(advancedPage, /id="personaV2Refresh"/, '高级页缺少刷新开关按钮');
  assert.match(advancedPage, /<h2>🧬 人格系统 v2<\/h2>/, '卡片标题必须是「人格系统 v2」');
  assert.deepEqual(new Set(declaredKeys(advancedPage, 'web/advanced.html')), new Set(PERSONA_V2_KEYS));
  for (const key of PERSONA_V2_KEYS) {
    assert.match(advancedPage, new RegExp('\\b' + key + ":\\s*\\{ label:"), '高级页兜底文案缺少 ' + key);
  }
  for (const label of ['人格规则分层 v2（核心/场合/说话习惯）', '发送前人格自检', '群聊接话判定 judge（实验）', '结构化事实记忆 v2（实验）']) {
    assert.ok(advancedPage.includes(label), '高级页缺少开关中文说明：' + label);
  }
});

test('高级设置页动态读取 /api/features，并沿用 POST {key,value} 切换', () => {
  assert.match(advancedPage, /fetch\('\/api\/features',\s*\{\s*cache:\s*'no-store'\s*\}\)/, '高级页必须动态读取 /api/features');
  assert.match(
    advancedPage,
    /fetch\('\/api\/features',\s*\{\s*method:\s*'POST'[\s\S]*?body:\s*JSON\.stringify\(\{\s*key:\s*key,\s*value:\s*want\s*\}\)/,
    '高级页切换开关必须 POST /api/features {key,value}'
  );
  assert.match(advancedPage, /PERSONA_V2_KEYS\.forEach\(function \(key\)/, '按 PERSONA_V2_KEYS 顺序渲染 4 个开关');
  assert.match(advancedPage, /label\.textContent = \(feature && feature\.label\) \|\| meta\.label \|\| key/, 'label 以接口返回为准');
  assert.match(advancedPage, /desc\.textContent = \(feature && feature\.desc\) \|\| meta\.desc \|\| ''/, 'desc 以接口返回为准');
  assert.match(advancedPage, /box\.checked = Boolean\(feature && feature\.value\)/, '复选框要带当前值');
  assert.match(advancedPage, /on \? '当前：开' : '当前：关'/, '要显示当前开关状态');
  assert.match(advancedPage, /loadPersonaV2\(\);/, '页面加载时要拉取人格系统 v2 开关');
});

test('两页都保留静态只读提示：记忆层 facts/quotes 由 features.factsV2 控制', () => {
  const hint = '记忆层：facts / quotes 由 features.factsV2 控制';
  assert.ok(debugPage.includes(hint), '调试台缺少记忆层只读说明');
  assert.ok(advancedPage.includes(hint), '高级页缺少记忆层只读说明');
  for (const key of PERSONA_V2_KEYS) {
    assert.ok(debugPage.includes('features.' + key), '调试台说明行缺少 features.' + key);
    assert.ok(advancedPage.includes('features.' + key), '高级页说明行缺少 features.' + key);
  }
  // 只读状态行只用现有接口字段（/api/debug/state.memory 或 /api/status.memory），不编造新接口
  assert.match(debugPage, /s\.memory\.sessions[\s\S]{0,120}s\.memory\.messages[\s\S]{0,120}s\.memory\.notes/, '调试台记忆摘要要用现有 memory 字段');
  assert.match(advancedPage, /st\.memory \|\| \{\}[\s\S]{0,200}mem\.sessions[\s\S]{0,120}mem\.messages[\s\S]{0,120}mem\.notes/, '高级页记忆摘要要用现有 memory 字段');
  assert.equal(/fetch\('\/api\/persona-v2|fetch\('\/api\/personaV2/.test(debugPage + advancedPage), false, '不得编造不存在的人格 v2 专属接口');
});

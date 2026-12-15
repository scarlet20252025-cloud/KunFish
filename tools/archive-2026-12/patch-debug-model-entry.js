const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..');
const debug = path.join(root, 'web', 'debug.html');
let src = fs.readFileSync(debug, 'utf8');
const card = /  <div class="card" id="cfgCard">[\s\S]*?(?=\n  <div class="grid">)/;
if (!card.test(src)) throw new Error('debug config card not found');
src = src.replace(card, `\n  <div class="card" id="cfgCard">\n    <h2>模型配置已统一到高级设置</h2>\n    <p class="muted">调试台只展示当前运行状态，不再提供第二套模型编辑表单。请在高级设置中保存、测试或切换模型配置，避免两个页面互相覆盖。</p>\n    <p><a class="button" href="/advanced">前往高级设置配置模型</a></p>\n  </div>\n\n  <div class="grid">`);
const section = /\/\* ------------------------------------------------------------------ \*\/\n\/\* 设置表单：字段说明 \/ 渲染 \/ 收集 \/ 保存                              \*\/\n[\s\S]*?\/\* ------------------------------------------------------------------ \*\/\n\/\* 概览                                                                \*\//;
if (!section.test(src)) throw new Error('debug config function section not found');
src = src.replace(section, '/* ------------------------------------------------------------------ */\n/* 概览                                                                */');
src = src.replace(/  loadConfig\(\);\n  loadFeatures\(\);\n  loadState\(\);\n  loadSessions\(\);/, '  loadFeatures();\n  loadState();\n  loadSessions();');
src = src.replace(/\$\('btnReload'\)\.addEventListener\('click', \(\) => \{[\s\S]*?\n\}\);\n\$\('btnFetch'\)[\s\S]*?\n\}\);\n\$\('btnSave'\)[\s\S]*?\n\}\);\n\$\('btnRevert'\)[\s\S]*?\n\}\);\n/, "$('btnReload').addEventListener('click', () => {\n  loadFeatures();\n  loadState();\n  loadSessions();\n});\n");
src = src.replace(/window\.addEventListener\('beforeunload',[\s\S]*?\n\}\);\n\n\(async \(\) => \{/, '(async () => {');
src = src.replace(/\n  await loadConfig\(\);\n  loadFeatures\(\);/, '\n  loadFeatures();');
fs.writeFileSync(debug, src, 'utf8');

const visionTest = path.join(root, 'tests', 'vision.test.js');
let test = fs.readFileSync(visionTest, 'utf8');
test = test.replace('assert.match(bridgeSrc, /for _tier in ("full", "best")/, \'要按 full → best 顺序取图\');\n  assert.match(bridgeSrc, /tier=_tier/);', 'assert.match(bridgeSrc, /tier="full"/, \'识图只能请求完整档位\');\n  assert.doesNotMatch(bridgeSrc, /tier="best"/, \'不能回退到缩略图档位\');');
if (!test.includes('识图只能请求完整档位')) throw new Error('vision assertion replacement failed');
fs.writeFileSync(visionTest, test, 'utf8');
console.log('debug model editor removed; vision test aligned to full-only contract');


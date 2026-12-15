'use strict';

// The sticker UI moved from the debug page to web/sticker.html. These tests
// verify the current page contract without starting a server or touching WeChat.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const pagePath = path.join(__dirname, '../web/sticker.html');
const page = fs.readFileSync(pagePath, 'utf8');
const server = fs.readFileSync(path.join(__dirname, '../server.js'), 'utf8');

function count(text, needle) { return text.split(needle).length - 1; }

const requiredIds = [
  'tabCat', 'tabImg', 'tabImport', 'catPane', 'imgPane', 'importPane',
  'qCat', 'catGrid', 'selCat', 'imgGrid', 'stickerJobs', 'modalImg',
  'selectAll', 'selectNone', 'delBtn', 'refreshImg', 'uploadArea',
];

test('当前表情包页面包含分类、浏览、导入和发送认知面板', () => {
  for (const id of requiredIds) assert.match(page, new RegExp('id="' + id + '"'));
  assert.match(page, /发送认知/);
  assert.match(page, /只有“已确认”才代表微信发送成功/);
  assert.doesNotMatch(page, /stkControls|stkSend|stkUploads|stkTestResult/);
});

test('页面从 sticker status 读取分类、语义元数据和任务状态', () => {
  assert.match(page, /fetch\(withToken\('\/api\/stickers\/status'/);
  for (const field of ['meaning', 'aliases', 'suitableFor', 'avoidWhen']) {
    assert.match(page, new RegExp('cat\\.' + field));
  }
  assert.match(page, /renderStatus\(j\)/);
  assert.match(page, /renderJobs\(j\.jobs \|\| \[\]\)/);
});

test('分类卡片展示别名、适用和避免语境', () => {
  assert.match(page, /别名：/);
  assert.match(page, /适合：/);
  assert.match(page, /避免：/);
});

test('任务状态只把 confirmed 标为已确认发送', () => {
  assert.match(page, /confirmed:\s*['"]已确认发送['"]/);
  assert.match(page, /unconfirmed:\s*['"]未确认['"]/);
  assert.match(page, /failed:\s*['"]失败['"]/);
  assert.match(page, /queued:\s*['"]已排队['"]/);
});

test('图片预览使用服务端返回的稳定 item id', () => {
  assert.match(page, /img\.id \|\| img\.name/);
  assert.match(page, /\/api\/stickers\/image\?emotion=/);
  assert.match(server, /q\.searchParams\.get\('name'\) \|\| q\.searchParams\.get\('file'\)/);
});

test('删除和上传请求使用 JSON 且携带当前分类', () => {
  assert.ok(count(page, "fetch('/api/stickers/delete'") >= 1);
  assert.ok(count(page, "fetch('/api/stickers/upload'") >= 1);
  assert.match(page, /JSON\.stringify\(\{ emotion: currentCat, file: name \}\)/);
  assert.match(page, /JSON\.stringify\(\{ emotion: currentCat, files: b64files \}\)/);
});

test('表情包页面的 token 只进入请求头或同源 Cookie，不进入图片 URL', () => {
  const auth = fs.readFileSync(path.join(__dirname, '../web/assets/whale-auth.js'), 'utf8');
  assert.match(page, /whale-auth\.js/);
  assert.match(page, /whale-nav\.js/);
  assert.match(auth, /x-bot-token/);
  assert.match(auth, /document\.cookie\s*=\s*'wgToken=/);
  assert.match(page, /function withToken\(url\) \{ return url; \}/);
  assert.doesNotMatch(page, /url\.searchParams\.set\(['"]token/);
});

test('页面对 status HTTP 错误显示令牌提示并检查业务 ok', () => {
  assert.match(page, /if \(!r\.ok\) throw new Error/);
  assert.match(page, /j\.error \|\| '表情包服务不可用'/);
  assert.match(page, /远程访问需要令牌/);
});

test('管理页恢复原始图库分类，同时把旧分类标为只读', () => {
  assert.match(page, /j\.gallery/);
  assert.match(page, /galleryOnly/);
  assert.match(page, /只读图库/);
  assert.match(page, /galleryCategory=/);
  assert.match(page, /发送分类/);
  assert.match(page, /var sendCategory = \['cute', 'angry', 'other'\]/);
  const service = fs.readFileSync(path.join(__dirname, '../src/stickerService.js'), 'utf8');
  const stickers = fs.readFileSync(path.join(__dirname, '../src/stickers.js'), 'utf8');
  assert.match(service, /gallery: stickers\.galleryCategories\(dir\)/);
  assert.match(stickers, /function galleryCategories\(dir\)/);
  assert.match(server, /resolveGalleryImage\(dir, galleryCategory, name\)/);
});

test('服务端保留三类发送情绪，图库目录只作为展示库存', () => {
  const stickers = fs.readFileSync(path.join(__dirname, '../src/stickers.js'), 'utf8');
  const service = fs.readFileSync(path.join(__dirname, '../src/stickerService.js'), 'utf8');
  assert.match(stickers, /const EMOTIONS = Object\.freeze\(\{ cute: '傲娇', angry: '炸毛', other: '其他' \}\)/);
  assert.match(service, /gallery: stickers\.galleryCategories\(dir\)/);
});

test('服务端表情包状态含语义元数据和发送任务状态', () => {
  const service = fs.readFileSync(path.join(__dirname, '../src/stickerService.js'), 'utf8');
  assert.match(service, /meaning: meta\.meaning/);
  assert.match(service, /selectionReason/);
  assert.match(service, /aliases: meta\.aliases/);
  assert.match(service, /jobs:/);
  assert.match(service, /只有 confirmed 才能说已经发出/);
});

'use strict';

/**
 * 视频理解：下载 → 抽 3 帧 → 声音转写 → 画面随人格请求直传。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const src = fs.readFileSync(path.join(__dirname, '..', 'examples', 'wechatauto_bridge.py'), 'utf8');

test('视频会下载、抽帧并识别声音', () => {
  assert.match(src, /def prepare_video_payload\(msg\)/);
  assert.match(src, /download_video\(user, int\(lid\), shard=shard\)/);
  assert.match(src, /frames:v/, '要真的截帧');
  assert.match(src, /scale='min\(640,iw\)':-2/, '画面压到 640 宽，别撑爆请求');
  assert.match(src, /asr_transcribe\(/);
});

test('视频消息把画面挂进 payload.images，并带上时长/声音文字', () => {
  assert.match(src, /mtype in \("视频", "短视频"\)/);
  assert.match(src, /"文本", "语音", "图片", "视频", "短视频"/, '视频必须加进已处理类型，否则会被当链接卡片再解析');
  assert.match(src, /payload_images = _v_images/);
  assert.match(src, /按时间顺序给你看了 %d 个画面/);
  assert.match(src, /声音里说：%s/);
});

test('视频没缓存时如实让对方先播放，不猜内容', () => {
  assert.match(src, /视频还没缓存到本机/);
  assert.match(src, /先点开播放一下再让我看/);
  assert.match(src, /reason=not_cached|return \[\], tag, 0\.0, "", "not_cached"/);
});

test('帧数按时长决定，场景切换 + 均匀兜底，最多 6 帧', () => {
  assert.match(src, /count = min\(6, max\(4, int\(math\.ceil\(duration \/ 6\.0\)\)\)\)/);
  assert.match(src, /select='gt\(scene,0\.3\)',showinfo/);
  assert.match(src, /uniform = \[duration \* \(i \+ 0\.5\) \/ count/);
  assert.match(src, /abs\(ts - old\) >= 0\.8/);
});

test('视频没缓存时会先让微信自己下载：打开会话 → 定位视频控件 → 双击 → 等 mp4', () => {
  assert.match(src, /AUTO_PLAY_VIDEO = True/);
  assert.match(src, /def _open_video_and_wait\(msg, tag, timeout=20\.0\)/);
  assert.match(src, /gui\.open_chat\(name\)/, '要先打开对应会话');
  assert.match(src, /find_in_message_list\(/, '必须用 UIA 定位视频控件，不能盲点坐标');
  assert.match(src, /_click_at\(cx, cy\)/, '定位到控件后才双击');
  assert.match(src, /0x1B/, '打开播放器后要按 Esc 关掉');
});

test('UIA 不可用或找不到控件时绝不盲点，直接回退', () => {
  const start = src.indexOf('def _open_video_and_wait');
  const end = src.indexOf('def prepare_video_payload', start);
  const block = src.slice(start, end);
  assert.match(block, /if uia is None:[\s\S]{0,200}return None/, 'UIA 不可用必须放弃');
  assert.match(block, /if not hit:[\s\S]{0,160}return None/, '找不到视频控件必须放弃');
  assert.match(block, /不盲点坐标/);
});

test('拿不到原视频时用封面兜底，并明确告诉模型只看得到封面', () => {
  assert.match(src, /def _video_thumb_fallback/);
  assert.match(src, /return thumbs, tag, 0\.0, "", "thumb_only"/);
  assert.match(src, /只有封面这一帧；只能描述你在这张封面上看到的，不要假装看过整段/);
  assert.match(src, /视频进入人格（仅封面）/);
});

test('视频封面只认这条视频自己的 _thumb.jpg，时间不匹配就不给', () => {
  const start = src.indexOf('def _video_thumb_fallback');
  const end = src.indexOf('def _open_video_and_wait', start);
  const block = src.slice(start, end);
  assert.match(block, /\[0-9a-f\]\{32\}_thumb/, '只认 <32位id>_thumb.jpg，别的图片不能当封面');
  assert.match(block, /create_time/, '要按消息自己的时间匹配');
  assert.match(block, /diff <= 120/, '时间容差 120 秒');
  assert.match(block, /不拿别的图凑/, '匹配不到就明确放弃，不能拿不相干的图');
});

test('视频控件只认短标签/纯时长，正文里含「视频」不能当控件', () => {
  assert.match(src, /def _is_video_ctrl\(cn, nm\)/);
  assert.match(src, /len\(s\) > 12/, '长文本一律排除');
  assert.match(src, /s in \("视频", "\[视频\]", "视频消息"\)/);
  assert.doesNotMatch(src, /"视频" in \(nm or ""\)/, '旧的宽匹配（正文含视频就命中）必须移除');
});

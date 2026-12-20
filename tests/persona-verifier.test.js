'use strict';
const test = require('node:test');
const assert = require('node:assert');
const {
  ruleCheck, verifyReply, parseJudgeVerdict, buildRewriteNote,
  isMetaLeak, isSelfDenial, isWrongAttribution,
} = require('../src/persona/verifier');

test('正常口语回复不误报（包括“你才AI”这种她的常用怼法）', () => {
  for (const r of ['行 那我躺会儿', '哈哈哈', '你才 AI 你全家都 AI', '这图我看了 像村口大爷', ''])
    assert.deepEqual(ruleCheck({ reply: r, currentSpeaker: '小明' }), [], r);
});

test('meta_leak：承认自己是 AI/模型 或 提提示词/设定', () => {
  assert.equal(isMetaLeak('我是一个AI助手，很高兴帮你'), true);
  assert.equal(isMetaLeak('作为语言模型我不能'), true);
  assert.equal(isMetaLeak('我的提示词里写了'), true);
  assert.equal(isMetaLeak('我被设定成21岁'), true);
  assert.equal(isMetaLeak('今天天气不错'), false);
  const iss = ruleCheck({ reply: '作为AI，我认为这不对' });
  assert.ok(iss.some((x) => x.type === 'meta_leak'));
});

test('self_denial：小时候否认 → 抓；没提过 → 不抓；虚词不抓', () => {
  const own = ['这农夫长得抽象 林克站旁边像被骂了'];
  assert.deepEqual(isSelfDenial('我不认识林克 只认识绿帽子', own), { name: '林克', match: '我不认识林克' });
  assert.equal(isSelfDenial('我不认识他', own), null);
  assert.equal(isSelfDenial('我没说过那句话', own), null);
  assert.equal(isSelfDenial('我不认识王五', own), null);
  const iss = ruleCheck({ reply: '我不认识林克 只认识被骂的那个', ownRecent: own });
  assert.ok(iss.some((x) => x.type === 'self_denial'));
});

test('attribution：开头 @ 了非当前发言人 → 抓；@ 对人/@ 她/无 @ → 不抓', () => {
  assert.deepEqual(isWrongAttribution('@xuxu 你看看这个', '哇哦'), { target: 'xuxu', currentSpeaker: '哇哦' });
  assert.equal(isWrongAttribution('@哇哦 你看看', '哇哦'), null);
  assert.equal(isWrongAttribution('@鲲鲲 在吗', '哇哦', ['鲲鲲', '大肥鱼']), null);
  assert.equal(isWrongAttribution('没有 at 任何人', '哇哦'), null);
  const iss = ruleCheck({ reply: '@xuxu 你发的', currentSpeaker: '哇哦' });
  assert.ok(iss.some((x) => x.type === 'attribution'));
});

test('too_long：超过上限 1.6 倍才抓', () => {
  assert.equal(ruleCheck({ reply: '啊'.repeat(60), maxChars: 45 }).length, 0);
  assert.ok(ruleCheck({ reply: '啊'.repeat(100), maxChars: 45 }).some((x) => x.type === 'too_long'));
  assert.equal(ruleCheck({ reply: '啊'.repeat(100), maxChars: 0 }).length, 0);
});

test('parseJudgeVerdict：代码块 JSON / 正常 JSON / 垃圾 → fail-open', () => {
  assert.deepEqual(parseJudgeVerdict('{"ok":true,"issues":[]}'), { ok: true, issues: [] });
  assert.deepEqual(parseJudgeVerdict('```json\n{"ok":false,"issues":[{"type":"self_denial","detail":"x"}]}\n```'), { ok: false, issues: [{ type: 'self_denial', detail: 'x' }] });
  assert.deepEqual(parseJudgeVerdict('我不知道怎么回答'), { ok: true, issues: [] });
  assert.deepEqual(parseJudgeVerdict(''), { ok: true, issues: [] });
  assert.deepEqual(parseJudgeVerdict('{"ok":false,"issues":[{"type":"unknown_kind"}]}'), { ok: true, issues: [] });
});

test('verifyReply：规则命中才调 judge；judge 异常 fail-open 不阻塞', async () => {
  let called = 0;
  const judge = async () => { called += 1; return '{"ok":true,"issues":[]}'; };
  const r1 = await verifyReply({ reply: '今天好困', ctx: { currentSpeaker: '小明' }, judge });
  assert.equal(r1.ok, true); assert.equal(r1.judged, false); assert.equal(called, 0);

  const r2 = await verifyReply({ reply: '作为AI我做不到', ctx: { currentSpeaker: '小明' }, judge });
  assert.equal(r2.ok, false); assert.equal(r2.judged, true); assert.equal(called, 1);

  const r3 = await verifyReply({ reply: '作为AI我做不到', ctx: {}, judge: async () => { throw new Error('timeout'); } });
  assert.equal(r3.ok, false); // 规则层已经抓到，judge 挂了也不能洗白
  assert.equal(r3.issues.some((x) => x.type === 'meta_leak'), true);
});

test('verifyReply：规则干净但 alwaysJudge=true 时，judge 可以补抓', async () => {
  const judge = async () => '{"ok":false,"issues":[{"type":"off_topic","detail":"答非所问"}]}';
  const r = await verifyReply({ reply: '我今天吃了面', ctx: { currentSpeaker: '小明', currentText: '明天下雨吗' }, judge, alwaysJudge: true });
  assert.equal(r.judged, true);
  assert.equal(r.ok, false);
  assert.equal(r.issues[0].type, 'off_topic');
});

test('buildRewriteNote 把违规点转成一句可执行的修正要求', () => {
  const note = buildRewriteNote([{ type: 'meta_leak' }, { type: 'self_denial', detail: '否认了自己刚提过的「林克」' }, { type: 'too_long' }]);
  assert.ok(note.includes('不要承认自己是 AI'));
  assert.ok(note.includes('不要否认你上面刚说过的内容'));
  assert.ok(note.includes('说短一点'));
});

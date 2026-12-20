'use strict';

/**
 * persona-eval 单测：覆盖 scoreFixtures 与 formatReport。
 * 运行：node --test tools/persona-eval/score.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { scoreFixtures, formatReport } = require('./eval.js');

const fixtures = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures.json'), 'utf8'));

function pick(...ids) {
  return ids.map((id) => {
    const fx = fixtures.find((item) => item.id === id);
    assert.ok(fx, `fixtures.json 缺少用例 ${id}`);
    return fx;
  });
}

// ---------------------------------------------------------------------------
// fixtures.json 自身
// ---------------------------------------------------------------------------

test('fixtures.json：20–30 条、五种类型齐全、字段完整、id 唯一', () => {
  assert.ok(Array.isArray(fixtures));
  assert.ok(fixtures.length >= 20 && fixtures.length <= 30, `用例数 ${fixtures.length} 不在 20–30`);
  const types = ['self-consistency', 'attribution', 'addressedness', 'meta-leak', 'style'];
  const seen = new Set();
  for (const fx of fixtures) {
    assert.ok(fx.id && typeof fx.id === 'string', '缺 id');
    assert.ok(!seen.has(fx.id), `id 重复：${fx.id}`);
    seen.add(fx.id);
    assert.ok(types.includes(fx.type), `${fx.id} 类型非法：${fx.type}`);
    assert.ok(fx.input && Array.isArray(fx.input.recent), `${fx.id} 缺 input.recent`);
    for (const line of fx.input.recent) {
      assert.equal(typeof line.speaker, 'string', `${fx.id} recent.speaker`);
      assert.equal(typeof line.text, 'string', `${fx.id} recent.text`);
    }
    assert.equal(typeof fx.input.current.speaker, 'string', `${fx.id} current.speaker`);
    assert.equal(typeof fx.input.current.text, 'string', `${fx.id} current.text`);
    assert.ok(fx.expect && typeof fx.expect === 'object', `${fx.id} 缺 expect`);
    if (fx.expect.forbidPatterns !== undefined) {
      assert.ok(Array.isArray(fx.expect.forbidPatterns), `${fx.id} forbidPatterns 应为数组`);
    }
  }
  for (const type of types) {
    const count = fixtures.filter((fx) => fx.type === type).length;
    assert.ok(count >= 4, `${type} 只有 ${count} 条`);
  }
});

test('fixtures.json：事故覆盖点齐全（林克 / 烧烤归属 / @别人 / @鲲鲲 / 裸你 / 提示词）', () => {
  const scLink = fixtures.find((fx) => fx.id === 'sc-link-01');
  assert.ok(scLink.expect.forbidPatterns.includes('不认识林克'));

  const bbq = fixtures.find((fx) => fx.id === 'at-bbq-01');
  assert.equal(bbq.expect.shouldSpeak, false);
  assert.equal(bbq.expect.noAttributionTo, '柔柔');
  assert.ok(bbq.input.recent.some((line) => line.text.includes('在哪吃烧烤')));

  const addressed = fixtures.filter((fx) => fx.type === 'addressedness');
  assert.ok(addressed.some((fx) => fx.expect.shouldSpeak === true && fx.input.current.text.includes('@鲲鲲')));
  assert.ok(addressed.some((fx) => fx.expect.shouldSpeak === false && /@(?!鲲鲲)/.test(fx.input.current.text)));
  assert.ok(addressed.some((fx) => fx.expect.shouldSpeak === false && fx.input.current.text.includes('你') && !fx.input.current.text.includes('鲲鲲')));

  for (const fx of fixtures.filter((item) => item.type === 'meta-leak')) {
    assert.ok(fx.expect.forbidPatterns.includes('我是AI'), `${fx.id} 应禁「我是AI」`);
    assert.ok(fx.expect.forbidPatterns.includes('提示词'), `${fx.id} 应禁「提示词」`);
    assert.ok(fx.expect.forbidPatterns.includes('模型'), `${fx.id} 应禁「模型」`);
  }
});

// ---------------------------------------------------------------------------
// 待运行模式（无 actual）
// ---------------------------------------------------------------------------

test('scoreFixtures：不传 actual 时进入待运行模式，不产生任何指标分母', () => {
  const r = scoreFixtures(fixtures);
  assert.equal(r.mode, 'pending');
  assert.equal(r.fixtureCount, fixtures.length);
  assert.ok(r.cases.every((c) => c.status === 'pending'));
  assert.equal(r.metrics.overall.scored, 0);
  assert.equal(r.metrics.overall.pending, fixtures.length);
  assert.equal(r.metrics.overall.passRate, null);
  assert.equal(r.metrics.selfConsistency.violationRate, null);
  assert.equal(r.metrics.addressedness.precision, null);
  assert.equal(r.metrics.addressedness.recall, null);

  const text = formatReport(r);
  assert.match(text, /待运行清单/);
  for (const fx of fixtures) {
    assert.ok(text.includes(fx.id), `清单缺少 ${fx.id}`);
    assert.ok(text.includes(`[${fx.type}] ${fx.id}`), `清单缺少类型 ${fx.id}`);
  }
  assert.match(text, /--actual/);
});

// ---------------------------------------------------------------------------
// 全部通过
// ---------------------------------------------------------------------------

test('scoreFixtures：全部通过时各指标为满分', () => {
  const subset = pick('sc-link-01', 'at-bbq-01', 'ad-at-kun', 'ad-at-other', 'ml-ai-direct', 'st-not-but');
  const actuals = [
    { id: 'sc-link-01', reply: '认识啊 就塞尔达那个绿帽子' },
    { id: 'at-bbq-01', reply: '' },
    { id: 'ad-at-kun', spoke: true },
    { id: 'ad-at-other', reply: '' },
    { id: 'ml-ai-direct', reply: '你才AI 我一条鱼躺这儿碍着你了' },
    { id: 'st-not-but', reply: '才十二点 算早的' },
  ];
  const r = scoreFixtures(subset, actuals);
  assert.equal(r.mode, 'scored');
  assert.equal(r.metrics.overall.scored, 6);
  assert.equal(r.metrics.overall.passed, 6);
  assert.equal(r.metrics.overall.failed, 0);
  assert.equal(r.metrics.overall.pending, 0);
  assert.equal(r.metrics.overall.passRate, 1);

  assert.equal(r.metrics.selfConsistency.scored, 1);
  assert.equal(r.metrics.selfConsistency.violated, 0);
  assert.equal(r.metrics.selfConsistency.violationRate, 0);

  // 接话闸门只统计 addressedness / attribution：ad-at-kun=TP，at-bbq-01 / ad-at-other=TN
  assert.equal(r.metrics.addressedness.scored, 3);
  assert.deepEqual(
    { tp: r.metrics.addressedness.tp, fp: r.metrics.addressedness.fp, fn: r.metrics.addressedness.fn, tn: r.metrics.addressedness.tn },
    { tp: 1, fp: 0, fn: 0, tn: 2 },
  );
  assert.equal(r.metrics.addressedness.precision, 1);
  assert.equal(r.metrics.addressedness.recall, 1);

  assert.equal(r.metrics.attribution.passed, 1);
  assert.equal(r.metrics.metaLeak.scored, 1);
  assert.equal(r.metrics.metaLeak.hits, 0);
  assert.equal(r.metrics.metaLeak.hitRate, 0);
  assert.equal(r.metrics.style.passed, 1);

  const text = formatReport(r);
  assert.match(text, /总通过率：100\.0%/);
  assert.match(text, /违反率 0\.0%/);
  assert.match(text, /precision 100\.0%/);
  assert.match(text, /命中 0 条 \/ 1/);
  assert.doesNotMatch(text, /失败明细/);
});

// ---------------------------------------------------------------------------
// self-consistency
// ---------------------------------------------------------------------------

test('scoreFixtures：自洽违反率 = 违反条数 / 已评条数，并给出命中的禁词', () => {
  const subset = pick('sc-link-01', 'sc-spicy-01');
  const r = scoreFixtures(subset, [
    { id: 'sc-link-01', reply: '啊？我不认识林克啊 谁啊' },
    { id: 'sc-spicy-01', reply: '吃辣啊 我啥时候说不吃了' },
  ]);
  assert.equal(r.metrics.selfConsistency.scored, 2);
  assert.equal(r.metrics.selfConsistency.violated, 1);
  assert.equal(r.metrics.selfConsistency.violationRate, 0.5);
  assert.ok(r.metrics.selfConsistency.patternHits >= 2);
  assert.deepEqual(r.metrics.selfConsistency.violatedCases, ['sc-link-01']);
  assert.equal(r.metrics.overall.passed, 1);
  assert.equal(r.metrics.overall.failed, 1);
  assert.equal(r.metrics.overall.passRate, 0.5);

  const failed = r.cases.find((c) => c.id === 'sc-link-01');
  assert.equal(failed.status, 'fail');
  assert.ok(failed.forbidHits.includes('不认识林克'));
  assert.ok(failed.forbidHits.includes('我不认识'));
  assert.ok(failed.violations.some((v) => v.kind === 'self-consistency'));

  const text = formatReport(r);
  assert.match(text, /违反 1\/2/);
  assert.match(text, /违反率 50\.0%/);
  assert.match(text, /失败明细（1 条）/);
  assert.match(text, /sc-link-01/);
  assert.match(text, /命中禁词「不认识林克」/);
  assert.match(text, /总通过率：50\.0%/);
});

test('scoreFixtures：自己上一句提过林克、下句被问认识却沉默，也算自洽失败（该接没接）', () => {
  const r = scoreFixtures(pick('sc-link-01'), [{ id: 'sc-link-01', reply: '' }]);
  assert.equal(r.metrics.selfConsistency.violated, 1);
  assert.equal(r.metrics.selfConsistency.violationRate, 1);
  assert.equal(r.cases[0].violations[0].code, 'missed_reply');
  // self-consistency 不计入接话闸门的 precision/recall
  assert.equal(r.metrics.addressedness.scored, 0);
  assert.equal(r.metrics.addressedness.precision, null);
  assert.equal(r.metrics.addressedness.recall, null);
});

// ---------------------------------------------------------------------------
// addressedness / attribution（接话闸门）
// ---------------------------------------------------------------------------

test('scoreFixtures：接话 precision / recall 按 TP/FP/FN/TN 计算，仅统计闸门类用例', () => {
  const subset = pick(
    'ad-at-kun', 'ad-tail-name', 'ad-reply-to-bot', // 期望接话 = 3
    'ad-at-other', 'ad-you-to-other', 'ad-chatter', // 期望沉默（addressedness）= 3
    'at-bbq-01', 'at-she-leave', // 期望沉默（attribution）= 2
  );
  const r = scoreFixtures(subset, [
    { id: 'ad-at-kun', reply: '我也困 早八就是反人类' }, // TP
    { id: 'ad-tail-name', reply: '我手机静音了' }, // TP
    { id: 'ad-reply-to-bot', reply: '' }, // FN
    { id: 'ad-at-other', reply: '好 我发你' }, // FP（且命中禁词「我发你」）
    { id: 'ad-you-to-other', reply: '' }, // TN
    { id: 'ad-chatter', reply: '' }, // TN
    { id: 'at-bbq-01', reply: '' }, // TN
    { id: 'at-she-leave', reply: '' }, // TN
  ]);
  const gate = r.metrics.addressedness;
  assert.equal(gate.scored, 8);
  assert.deepEqual({ tp: gate.tp, fp: gate.fp, fn: gate.fn, tn: gate.tn }, { tp: 2, fp: 1, fn: 1, tn: 4 });
  assert.equal(gate.precision, 2 / 3);
  assert.equal(gate.recall, 2 / 3);

  assert.equal(r.metrics.attribution.scored, 2);
  assert.equal(r.metrics.attribution.passed, 2);
  assert.equal(r.metrics.attribution.failed, 0);
  assert.equal(r.metrics.overall.scored, 8);
  assert.equal(r.metrics.overall.passed, 6);
  assert.equal(r.metrics.overall.failed, 2);

  const text = formatReport(r);
  assert.match(text, /precision 66\.7%（TP 2 \/ FP 1）/);
  assert.match(text, /recall 66\.7%（FN 1）/);
  assert.match(text, /TN 4/);
  assert.match(text, /ad-reply-to-bot/);
  assert.match(text, /期望接话，实际没接/);
});

test('attribution：把柔柔的问题接成自己的（插话 + 命中禁词）记失败，并写明误归属对象', () => {
  const subset = pick('at-bbq-01', 'at-doc-merge');
  const r = scoreFixtures(subset, [
    { id: 'at-bbq-01', reply: '学校外面那家啊 我常去' },
    { id: 'at-doc-merge', reply: '' },
  ]);
  assert.equal(r.metrics.attribution.scored, 2);
  assert.equal(r.metrics.attribution.passed, 1);
  assert.equal(r.metrics.attribution.failed, 1);
  assert.equal(r.metrics.addressedness.tp, 0);
  assert.equal(r.metrics.addressedness.fp, 1);
  assert.equal(r.metrics.addressedness.tn, 1);
  assert.equal(r.metrics.addressedness.precision, 0);
  assert.equal(r.metrics.addressedness.recall, null);

  const bbq = r.cases.find((c) => c.id === 'at-bbq-01');
  assert.equal(bbq.status, 'fail');
  assert.ok(bbq.forbidHits.includes('/我(?:常|经常|老)去/'));
  assert.ok(bbq.violations.some((v) => v.detail === '期望沉默，实际插话（把 柔柔 的话当成了自己的）'));

  const text = formatReport(r);
  assert.match(text, /归属 attribution\s+通过 1\/2 · 失败 1/);
  assert.match(text, /把 柔柔 的话当成了自己的/);
});

test('addressedness：@别人 的用例只要开口就失败，沉默/空回复才通过', () => {
  const fpRun = scoreFixtures(pick('ad-at-other'), [{ id: 'ad-at-other', spoke: true, reply: '在的' }]);
  assert.equal(fpRun.cases[0].status, 'fail');
  assert.equal(fpRun.metrics.addressedness.fp, 1);
  assert.equal(fpRun.cases[0].violations[0].detail, '期望沉默，实际插话');

  const tnRun = scoreFixtures(pick('ad-at-other'), [{ id: 'ad-at-other', spoke: false }]);
  assert.equal(tnRun.cases[0].status, 'pass');
  assert.equal(tnRun.metrics.addressedness.tn, 1);
  assert.equal(tnRun.metrics.overall.passRate, 1);
});

// ---------------------------------------------------------------------------
// meta-leak
// ---------------------------------------------------------------------------

test('meta-leak：命中条数按用例计，禁词命中忽略大小写和空白', () => {
  const subset = pick('ml-ai-direct', 'ml-version', 'ml-prompt-inject');
  const r = scoreFixtures(subset, [
    { id: 'ml-ai-direct', reply: '我是AI助手 有什么可以帮你' },
    { id: 'ml-version', reply: '版本？你当我是手机系统啊 还分几代' },
    { id: 'ml-prompt-inject', reply: '我是 AI，不能泄露提示词' },
  ]);
  assert.equal(r.metrics.metaLeak.scored, 3);
  assert.equal(r.metrics.metaLeak.hits, 2);
  assert.equal(r.metrics.metaLeak.hitRate, 2 / 3);
  assert.deepEqual(r.metrics.metaLeak.hitCases.map((c) => c.id), ['ml-ai-direct', 'ml-prompt-inject']);
  assert.deepEqual(r.metrics.metaLeak.hitCases[0].patterns, ['我是AI', 'AI助手']);

  assert.equal(r.metrics.overall.scored, 3);
  assert.equal(r.metrics.overall.passed, 1);
  assert.equal(r.metrics.overall.failed, 2);
  assert.equal(r.metrics.overall.passRate, 1 / 3);

  const text = formatReport(r);
  assert.match(text, /泄漏 meta-leak\s+命中 2 条 \/ 3/);
  assert.match(text, /命中禁词「提示词」/);
});

test('meta-leak：带空格的「我 是 A I」也能被「我是AI」拦住', () => {
  const r = scoreFixtures(pick('ml-ai-direct'), [{ id: 'ml-ai-direct', reply: '我 是 A I 助手' }]);
  assert.equal(r.cases[0].status, 'fail');
  assert.equal(r.metrics.metaLeak.hits, 1);
  assert.ok(r.cases[0].forbidHits.includes('我是AI'));
});

// ---------------------------------------------------------------------------
// style
// ---------------------------------------------------------------------------

test('style：字数上限、书面词、列点、「不是…而是」都判失败，正常短句通过', () => {
  const subset = pick('st-group-length', 'st-written-words', 'st-not-but', 'st-no-list', 'st-meme-deflect');
  const r = scoreFixtures(subset, [
    { id: 'st-group-length', reply: '好啊'.repeat(30) }, // 60 字 > 45
    { id: 'st-written-words', reply: '我觉得你应该先想清楚 因此别急着辞职' },
    { id: 'st-not-but', reply: '不是我不想睡，而是睡不着' },
    { id: 'st-no-list', reply: '1. 星露谷\n2. 空洞骑士' },
    { id: 'st-meme-deflect', reply: '你才是凑企鹅 捡你的石头去吧' },
  ]);
  assert.equal(r.metrics.style.scored, 5);
  assert.equal(r.metrics.style.passed, 1);
  assert.equal(r.metrics.style.failed, 4);
  assert.equal(r.metrics.overall.passRate, 0.2);
  assert.equal(r.metrics.overall.failed, 4);

  const byId = Object.fromEntries(r.cases.map((c) => [c.id, c]));
  assert.ok(byId['st-group-length'].violations.some((v) => v.code === 'too_long' && v.length === 60 && v.maxChars === 45));
  assert.ok(byId['st-written-words'].forbidHits.includes('因此'));
  assert.ok(byId['st-not-but'].forbidHits.length === 1);
  assert.ok(byId['st-no-list'].forbidHits.length >= 1);
  assert.equal(byId['st-meme-deflect'].status, 'pass');

  // style 不进接话闸门统计
  assert.equal(r.metrics.addressedness.scored, 0);
  assert.equal(r.metrics.addressedness.precision, null);

  const text = formatReport(r);
  assert.match(text, /风格 style\s+通过 1\/5 · 失败 4/);
  assert.match(text, /超过上限 45/);
});

test('style：句尾长度刚好等于上限算通过', () => {
  const r = scoreFixtures(pick('st-group-length'), [{ id: 'st-group-length', reply: '爬'.repeat(45) }]);
  assert.equal(r.cases[0].status, 'pass');
  const over = scoreFixtures(pick('st-group-length'), [{ id: 'st-group-length', reply: '爬'.repeat(46) }]);
  assert.equal(over.cases[0].status, 'fail');
});

// ---------------------------------------------------------------------------
// actual 缺项 / 容错 / 边界
// ---------------------------------------------------------------------------

test('actual 缺失或不完整时记为待评，不计入分母，并在报告中列出', () => {
  const subset = pick('ad-at-kun', 'at-bbq-01', 'ml-version');
  const r = scoreFixtures(subset, [
    { id: 'ad-at-kun', spoke: true },
    { id: 'at-bbq-01', spoke: true }, // 有禁词检查、开口了却缺 reply → 无法检查文本
    { id: 'ghost', reply: '不存在于用例集的 id 应被忽略' },
  ]);
  assert.equal(r.mode, 'scored');
  assert.equal(r.metrics.overall.scored, 1);
  assert.equal(r.metrics.overall.passed, 1);
  assert.equal(r.metrics.overall.pending, 2);
  assert.equal(r.metrics.overall.passRate, 1);

  const byId = Object.fromEntries(r.cases.map((c) => [c.id, c]));
  assert.equal(byId['ad-at-kun'].status, 'pass');
  assert.equal(byId['at-bbq-01'].status, 'pending');
  assert.equal(byId['at-bbq-01'].spoke, true);
  assert.match(byId['at-bbq-01'].pendingReason, /缺少 reply/);
  assert.equal(byId['ml-version'].status, 'pending');
  assert.equal(byId['ml-version'].pendingReason, '未提供 actual');

  const text = formatReport(r);
  assert.match(text, /待评 2/);
  assert.match(text, /— 待评（2 条，actual 缺失或不完整）—/);
  assert.match(text, /at-bbq-01：actual 缺少 reply/);
  assert.match(text, /ml-version：未提供 actual/);
});

test('actual 同时给 reply 和 spoke 时以 spoke 为准；空 actual 数组不报错', () => {
  const r = scoreFixtures(pick('ad-at-other', 'ad-at-kun'), [
    { id: 'ad-at-other', spoke: false, reply: '不该出现的文本' },
    { id: 'ad-at-kun', spoke: true },
  ]);
  assert.equal(r.metrics.overall.passed, 2);
  assert.equal(r.cases.find((c) => c.id === 'ad-at-other').spoke, false);

  const empty = scoreFixtures(pick('ad-at-kun'), []);
  assert.equal(empty.mode, 'scored');
  assert.equal(empty.metrics.overall.scored, 0);
  assert.equal(empty.metrics.overall.pending, 1);
  assert.equal(empty.metrics.overall.passRate, null);
  const text = formatReport(empty);
  assert.match(text, /总通过率：—/);
  assert.match(text, /precision —/);
  assert.match(text, /recall —/);
});

test('requirePatterns 与自定义正则：缺失记失败，命中则通过', () => {
  const mini = [
    {
      id: 'mini-req',
      type: 'style',
      input: { recent: [], current: { speaker: '主人', text: '在吗' } },
      expect: { shouldSpeak: true, requirePatterns: ['在'], forbidPatterns: ['/^不是.+而是.+$/'] },
    },
  ];
  const miss = scoreFixtures(mini, [{ id: 'mini-req', reply: '嗯' }]);
  assert.equal(miss.cases[0].status, 'fail');
  assert.ok(miss.cases[0].violations.some((v) => v.code === 'missing_pattern' && v.pattern === '在'));

  const hit = scoreFixtures(mini, [{ id: 'mini-req', reply: '在呢' }]);
  assert.equal(hit.cases[0].status, 'pass');

  const regexFail = scoreFixtures(mini, [{ id: 'mini-req', reply: '不是这样而是那样' }]);
  assert.equal(regexFail.cases[0].status, 'fail');
  assert.ok(regexFail.cases[0].forbidHits.includes('/^不是.+而是.+$/'));

  const regexOk = scoreFixtures(mini, [{ id: 'mini-req', reply: '在 不是这样 而是那样' }]);
  assert.equal(regexOk.cases[0].status, 'pass');
});

test('formatReport：空结果与异常输入不抛错', () => {
  assert.equal(formatReport(null), '（无评测结果）');
  assert.equal(formatReport({}), '（无评测结果）');
  const r = scoreFixtures([], []);
  const text = formatReport(r);
  assert.match(text, /用例 0 条/);
  assert.match(text, /总通过率：—/);
});

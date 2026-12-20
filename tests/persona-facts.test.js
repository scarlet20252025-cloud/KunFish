'use strict';

/**
 * 结构化人格事实记忆（src/persona/facts.js）单测。
 *
 * 盯住：
 *   1. 写入语义：新增 / 同值刷新合并证据 / 异值 supersede 保留时间线
 *   2. 检索：文本相关度、subjects 精确命中、时效衰减（换 now 排序会变）、历史问句纳入 superseded
 *   3. 巩固遗忘 consolidate、prompt 渲染 toPromptLines、toJSON 往返
 */
const test = require('node:test');
const assert = require('node:assert');
const { FactStore } = require('../src/persona/facts');

const DAY = 24 * 60 * 60 * 1000;
const T = 1700000000000;

test('addFact：新增事实带齐字段与默认值', () => {
  const store = new FactStore();
  const f = store.addFact({ subject: '小明', predicate: '喜欢', value: '辣条', evidence: 'm1', at: T, by: 'u1' });
  assert.equal(f.subject, '小明');
  assert.equal(f.predicate, '喜欢');
  assert.equal(f.value, '辣条');
  assert.equal(f.status, 'active');
  assert.equal(f.validFrom, T);
  assert.equal(f.validTo, null);
  assert.equal(f.confidence, 0.7, '默认置信度 0.7');
  assert.deepEqual(f.evidence, ['m1'], '字符串证据归一成数组');
  assert.equal(f.by, 'u1');
  assert.equal(f.lastSeen, T);
  assert.ok(typeof f.id === 'string' && f.id.length > 0);
  assert.equal(store.facts.length, 1);

  // at 缺省 = Date.now() 附近；confidence 夹紧到 0-1；数组证据去重
  const before = Date.now();
  const g = store.addFact({ subject: '小红', predicate: '住在', value: '杭州', evidence: ['m2', 'm2', 'm3'], confidence: 1.7 });
  const after = Date.now();
  assert.ok(g.lastSeen >= before && g.lastSeen <= after);
  assert.equal(g.confidence, 1, '置信度超过 1 被夹到 1');
  assert.deepEqual(g.evidence, ['m2', 'm3']);
  assert.notEqual(g.id, f.id, 'id 唯一');

  // 不同 subject 或不同 predicate 各自新增
  store.addFact({ subject: '小明', predicate: '讨厌', value: '香菜', at: T });
  store.addFact({ subject: '小刚', predicate: '喜欢', value: '辣条', at: T });
  assert.equal(store.facts.length, 4);
});

test('addFact：同 subject+predicate 同 value 视为重申，刷新时间并合并证据', () => {
  const store = new FactStore();
  const first = store.addFact({ subject: '小明', predicate: '喜欢', value: '辣条', evidence: ['m1', 'm2'], confidence: 0.6, at: T });
  const again = store.addFact({ subject: '小明', predicate: '喜欢', value: '辣条', evidence: ['m2', 'm3'], confidence: 0.9, at: T + DAY });

  assert.strictEqual(again, first, '返回同一条（刷新后的）事实');
  assert.equal(store.facts.length, 1, '不新增记录');
  assert.equal(first.lastSeen, T + DAY, 'lastSeen 刷新');
  assert.equal(first.validFrom, T, 'validFrom 不回溯');
  assert.equal(first.status, 'active');
  assert.deepEqual(first.evidence, ['m1', 'm2', 'm3'], '证据并集去重');
  assert.equal(first.confidence, 0.9, '置信度取较大值');

  // 低置信补写不会把已有高置信拉低
  store.addFact({ subject: '小明', predicate: '喜欢', value: '辣条', confidence: 0.3, at: T + 2 * DAY });
  assert.equal(first.confidence, 0.9);
  assert.equal(first.lastSeen, T + 2 * DAY);
  assert.deepEqual(first.evidence, ['m1', 'm2', 'm3']);
});

test('addFact：同 subject+predicate 换 value 时旧事实 superseded 并封口 validTo', () => {
  const store = new FactStore();
  const old = store.addFact({ subject: '小明', predicate: '喜欢', value: '辣条', evidence: ['m1'], at: T });
  const cur = store.addFact({ subject: '小明', predicate: '喜欢', value: '香菜', evidence: ['m9'], at: T + DAY });

  assert.equal(old.status, 'superseded');
  assert.equal(old.validTo, T + DAY, '旧事实在变更时刻封口');
  assert.equal(old.lastSeen, T, '旧事实 lastSeen 不再刷新');
  assert.equal(cur.status, 'active');
  assert.equal(cur.validFrom, T + DAY);
  assert.equal(cur.validTo, null);
  assert.notEqual(cur.id, old.id);
  assert.equal(store.facts.length, 2, '旧事实保留用于“以前是……”');

  // 改回曾经的值：再封口当前这条，新开一条 active
  const back = store.addFact({ subject: '小明', predicate: '喜欢', value: '辣条', at: T + 2 * DAY });
  assert.equal(cur.status, 'superseded');
  assert.equal(cur.validTo, T + 2 * DAY);
  assert.equal(old.status, 'superseded', '更早的过时记录不复活');
  assert.equal(back.status, 'active');
  assert.equal(store.facts.filter((f) => f.status === 'active').length, 1);
});

test('addFact：明显非法入参抛错', () => {
  const store = new FactStore();
  assert.throws(() => store.addFact({ subject: '', predicate: '喜欢', value: '辣条' }), TypeError);
  assert.throws(() => store.addFact({ subject: '小明', predicate: '  ', value: '辣条' }), TypeError);
  assert.throws(() => store.addFact({ subject: '小明', predicate: '喜欢', value: '' }), TypeError);
});

test('search：文本相关度排序，完全无关的垫底', () => {
  const store = new FactStore();
  const a = store.addFact({ subject: '小明', predicate: '喜欢', value: '辣条', evidence: ['m1', 'm2'], at: T });
  // 换 predicate，避免触发同 predicate 异值的 supersede
  const b = store.addFact({ subject: '小明', predicate: '爱吃', value: '香菜', at: T });
  const c = store.addFact({ subject: '小红', predicate: '住在', value: '杭州', at: T });

  const res = store.search({ text: '小明喜欢辣条吗', now: T });
  assert.equal(res[0], a, '命中最多的排第一');
  assert.equal(res[1], b);
  assert.equal(res[2], c, '完全没命中的垫底');
  assert.equal(res.length, 3);

  // 英文按词匹配
  const d = store.addFact({ subject: 'Alice', predicate: 'likes', value: 'coffee', at: T });
  const en = store.search({ text: 'what does Alice like', now: T });
  assert.equal(en[0], d);
});

test('search：subjects 精确命中加分，limit 截断', () => {
  const store = new FactStore();
  const ming = store.addFact({ subject: '小明', predicate: '喜欢', value: '辣条', at: T });
  const hong = store.addFact({ subject: '小红', predicate: '喜欢', value: '辣条', at: T });
  // 不加 subjects 时两条基础分相同，靠 id 稳定排序；加了 subjects 后被点名的必须排第一
  const res = store.search({ text: '喜欢辣条', subjects: ['小红'], now: T });
  assert.equal(res[0], hong, 'subjects 精确命中加分');
  assert.equal(res[1], ming);

  for (let i = 0; i < 8; i += 1) {
    store.addFact({ subject: `路人${i}`, predicate: '喜欢', value: '辣条', at: T - i * DAY });
  }
  assert.equal(store.search({ text: '辣条', now: T }).length, 6, '默认 limit=6');
  assert.equal(store.search({ text: '辣条', limit: 3, now: T }).length, 3);
  assert.equal(store.search({ text: '辣条', limit: 0, now: T }).length, 6, '非法 limit 回退默认值');
});

test('search：时效衰减（半衰期 30 天），不同 now 会改变排序', () => {
  const store = new FactStore();
  // 两条不同 predicate 互不冲突：旧事实置信高但很久没被提到；新事实置信低但刚提到
  const oldHigh = store.addFact({ subject: '小明', predicate: '以前爱玩', value: '篮球', confidence: 1.0, at: T - 60 * DAY });
  const newLow = store.addFact({ subject: '小明', predicate: '现在爱玩', value: '篮球', confidence: 0.2, at: T });

  const nearNow = store.search({ text: '', now: T });
  assert.equal(nearNow[0], newLow, '刚提到的低置信事实靠新鲜度胜出');
  assert.equal(nearNow[1], oldHigh);

  const farFuture = store.search({ text: '', now: T + 150 * DAY });
  assert.equal(farFuture[0], oldHigh, '时间拉远后两条都衰减，置信度高的反超');
  assert.equal(farFuture[1], newLow);
});

test('search：默认排除 superseded，历史问句 / includeSuperseded 才纳入且降权', () => {
  const store = new FactStore();
  const old = store.addFact({ subject: '小明', predicate: '喜欢', value: '辣条', evidence: ['m1', 'm2'], at: T - 10 * DAY });
  const cur = store.addFact({ subject: '小明', predicate: '喜欢', value: '香菜', at: T });

  const plain = store.search({ text: '小明喜欢什么', now: T });
  assert.deepEqual(plain, [cur], '默认只取 active');

  const hist = store.search({ text: '小明以前不是喜欢辣条吗', now: T });
  assert.equal(hist.length, 2);
  assert.equal(hist[0], cur, '过时事实降权，当前事实在前');
  assert.equal(hist[1], old);

  for (const cue of ['原来', '之前']) {
    const r = store.search({ text: `小明${cue}喜欢什么`, now: T });
    assert.equal(r.length, 2, `「${cue}」也应纳入过时事实`);
    assert.equal(r[0], cur);
  }

  const forced = store.search({ text: '小明喜欢什么', includeSuperseded: true, now: T });
  assert.equal(forced.length, 2);
  assert.equal(forced[0], cur);
  assert.equal(store.search({ text: '小明以前喜欢什么', limit: 1, now: T })[0], cur, 'limit 在降权排序后截断');
});

test('consolidate：长期未提且低置信的 active 事实转为 superseded', () => {
  const store = new FactStore();
  const lowOld = store.addFact({ subject: '小明', predicate: '随口说', value: '想学吉他', confidence: 0.4, at: T - 200 * DAY });
  const highOld = store.addFact({ subject: '小明', predicate: '确信', value: '怕冷', confidence: 0.8, at: T - 200 * DAY });
  const lowNew = store.addFact({ subject: '小明', predicate: '刚说', value: '想喝奶茶', confidence: 0.4, at: T - 10 * DAY });
  const keep = store.addFact({ subject: '小明', predicate: '喜欢', value: '辣条', confidence: 0.9, at: T });

  const n = store.consolidate({ now: T, maxAgeDays: 120, minConfidence: 0.5 });
  assert.equal(n, 1);
  assert.equal(lowOld.status, 'superseded');
  assert.equal(lowOld.validTo, T);
  assert.equal(highOld.status, 'active', '置信度达标不处理');
  assert.equal(lowNew.status, 'active', '未超过 maxAgeDays 不处理');
  assert.equal(keep.status, 'active');

  assert.equal(store.consolidate({ now: T }), 0, '重复巩固无副作用');
  // 再过很久，剩下的低置信也会被清掉
  assert.equal(store.consolidate({ now: T + 300 * DAY }), 1);
  assert.equal(lowNew.status, 'superseded');
  assert.equal(highOld.status, 'active', '高置信旧事实不清');
});

test('toPromptLines：渲染中文短句，标记有效/已过时与证据条数', () => {
  const store = new FactStore();
  const old = store.addFact({ subject: '小明', predicate: '喜欢', value: '辣条', evidence: ['m1', 'm2'], at: T });
  const cur = store.addFact({ subject: '小明', predicate: '喜欢', value: '香菜', evidence: 'm3', at: T + DAY });

  const lines = store.toPromptLines(store.search({ text: '小明以前喜欢什么', now: T + DAY }));
  assert.deepEqual(lines, [
    '- 小明 喜欢 香菜（有效，证据1条）',
    '- 小明 喜欢 辣条（已过时，证据2条）',
  ]);
  assert.deepEqual(store.toPromptLines([cur]), ['- 小明 喜欢 香菜（有效，证据1条）']);
  assert.deepEqual(store.toPromptLines([old]), ['- 小明 喜欢 辣条（已过时，证据2条）']);
  assert.deepEqual(store.toPromptLines(null), [], '非数组不抛错');
  assert.deepEqual(store.toPromptLines([]), []);
});

test('toJSON：导出为纯数据深拷贝，可往返重建', () => {
  const store = new FactStore();
  store.addFact({ subject: '小明', predicate: '喜欢', value: '辣条', evidence: ['m1'], at: T, by: 'u1' });
  store.addFact({ subject: '小明', predicate: '喜欢', value: '香菜', evidence: ['m2'], confidence: 0.85, at: T + DAY });
  store.addFact({ subject: '小红', predicate: '住在', value: '杭州', at: T + 2 * DAY });

  const json = store.toJSON();
  assert.ok(Array.isArray(json.facts));
  assert.equal(json.facts.length, 3);
  assert.deepEqual(json, JSON.parse(JSON.stringify(json)), '只含可序列化纯数据');

  // 改导出结果不影响内部
  json.facts[0].status = 'active';
  json.facts[0].evidence.push('hack');
  assert.equal(store.facts[0].status, 'superseded');
  assert.deepEqual(store.facts[0].evidence, ['m1']);

  // 往返：重建后逐字段一致，后续写入仍遵守 supersede 规则
  const restored = new FactStore({ data: JSON.parse(JSON.stringify(store.toJSON())) });
  assert.deepEqual(restored.toJSON(), store.toJSON());
  const next = restored.addFact({ subject: '小红', predicate: '住在', value: '上海', at: T + 3 * DAY });
  assert.equal(restored.facts.find((f) => f.value === '杭州').status, 'superseded');
  assert.equal(next.status, 'active');
  assert.equal(restored.facts.length, 4);

  // 省略 data / data 畸形时安全降级为空库
  assert.equal(new FactStore().facts.length, 0);
  assert.equal(new FactStore({ data: null }).facts.length, 0);
  assert.equal(new FactStore({ data: { facts: 'oops' } }).facts.length, 0);
  assert.equal(new FactStore({ data: { facts: [null, {}, { subject: 'x' }] } }).facts.length, 0, '残缺记录被丢弃');
});

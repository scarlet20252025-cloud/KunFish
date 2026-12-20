'use strict';
const test = require('node:test');
const assert = require('node:assert');
const q = require('../src/persona/quotes');
const { consolidateDay, ymdLocal } = require('../src/persona/consolidate');

test('quotes：逐字原话按说话人记录，同 msgId 去重，超上限丢最旧', () => {
  let r = q.addQuote([], { speaker: '小明', text: '  今天  好冷  ', msgId: 'm1', at: 1000 });
  assert.equal(r.added, true);
  assert.equal(r.quotes[0].text, '今天 好冷');
  assert.equal(r.quotes[0].speaker, '小明');
  r = q.addQuote(r.quotes, { speaker: '小明', text: '今天好冷', msgId: 'm1', at: 1001 });
  assert.equal(r.added, false);
  assert.equal(r.quotes.length, 1);
  r = q.addQuote(r.quotes, { speaker: '', text: '没名字', at: 2 });
  assert.equal(r.quotes[1].speaker, '群友');
  r = q.addQuote(r.quotes, { speaker: 'a', text: '', at: 3 });
  assert.equal(r.added, false);
  let list = [];
  for (let i = 0; i < q.MAX_QUOTES + 5; i++) list = q.addQuote(list, { speaker: 'x', text: 't' + i, at: i }).quotes;
  assert.equal(list.length, q.MAX_QUOTES);
  assert.equal(list[0].text, 't5');
});

test('quotes：检索按 2-gram + 说话人 + 时效排序，14 天后裁掉', () => {
  const now = Date.parse('2026-12-20T12:00:00+08:00');
  const list = [
    { speaker: '小明', text: '林克站旁边像被骂了', at: now - 3600e3 },
    { speaker: '阿花', text: '原神新版本抽卡建议', at: now - 7200e3 },
    { speaker: '小明', text: '古老的林克话题', at: now - 20 * 86400e3 },
  ];
  const hits = q.searchQuotes(list, { text: '你认识林克吗', speakers: ['小明'], limit: 2, now });
  assert.equal(hits.length, 2);
  assert.ok(hits[0].text.includes('林克'));
  // 裁旧：20 天前那条应被 prune
  const left = q.pruneQuotes(list, { now });
  assert.equal(left.length, 2);
  const lines = q.toPromptLines(hits.slice(0, 1));
  assert.ok(lines[0].includes('——小明（'));
});

test('consolidateDay：跨日首次运行做 facts 降权 + quotes 裁剪 + episode + 写 consolidatedDay', () => {
  const now = Date.parse('2026-12-20T12:00:00+08:00');
  const state = {
    factsData: { facts: [
      { id: 'f1', subject: '小明', predicate: '自述', value: '喜欢辣', status: 'active', validFrom: now - 200 * 86400e3, validTo: null, confidence: 0.3, evidence: ['m1'], lastSeen: now - 200 * 86400e3, by: 'u1' },
      { id: 'f2', subject: '小明', predicate: '自述', value: '最近在玩原神', status: 'active', validFrom: now - 86400e3, validTo: null, confidence: 0.8, evidence: ['m2'], lastSeen: now - 3600e3, by: 'u1' },
    ] },
    quotesData: { quotes: [
      { speaker: '小明', text: '新', msgId: 'm2', at: now - 3600e3 },
      { speaker: '小明', text: '旧', msgId: 'm1', at: now - 30 * 86400e3 },
    ] },
  };
  const messages = [
    { role: 'user', name: '小明', text: '今天好冷', ts: now - 5000 },
    { role: 'assistant', name: '鲲鲲', text: '是啊 多穿点', ts: now - 3000 },
  ];
  const r = consolidateDay({ state, nowMs: now, messages });
  assert.equal(r.date, '2026-12-20');
  assert.equal(state.consolidatedDay, '2026-12-20');
  assert.equal(r.factsConsolidated, 1);
  assert.equal(state.factsData.facts.find((f) => f.id === 'f1').status, 'superseded');
  assert.equal(state.factsData.facts.find((f) => f.id === 'f2').status, 'active');
  assert.equal(r.quotesLeft, 1);
  assert.equal(r.episode.n, 2);
  assert.deepEqual(r.episode.speakers, ['小明']);
  assert.ok(state.episodes.length === 1);
  assert.ok(r.summary.includes('日巩固 2026-12-20'));
});

test('consolidateDay：episode 最多 7 条、无消息时跳过 episode、坏数据不抛', () => {
  const now = Date.parse('2026-12-20T12:00:00+08:00');
  const state = { episodes: Array.from({ length: 7 }, (_, i) => ({ date: 'd' + i, n: 1 })), factsData: null, quotesData: null };
  const r = consolidateDay({ state, nowMs: now, messages: [] });
  assert.equal(r.episode, null);
  assert.equal(state.episodes.length, 7);
  assert.equal(ymdLocal(now), '2026-12-20');
  const r2 = consolidateDay({ state, nowMs: now, messages: [{ role: 'user', name: 'a', text: 'x', ts: now - 1 }] });
  assert.equal(state.episodes.length, 7);
  assert.equal(r2.episode.n, 1);
});

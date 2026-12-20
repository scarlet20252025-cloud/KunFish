'use strict';

/**
 * 原文双轨（S4，2026-12-20）：quotes = 逐字原话 + 说话人（不做任何推断）。
 *
 * 与 facts.js 分工（参考 SpeakerMem-R1 / MENTOR）：
 *   - facts  ：推断/归纳出来的「谁是什么样」，带证据、可被覆盖（track B）
 *   - quotes ：某人当时原封原话说的一句，永不被推断覆盖，冲突时以原话为准（track A）
 * 目的：群里「谁说的」不能靠推断；判断"你是不是这个意思"时先摆原话。
 */

const MAX_QUOTES = 80;      // 每个会话最多留的条数（超出丢最旧）
const MAX_TEXT = 120;       // 单条原话截断

function norm(s) { return String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); }

function twoGrams(text) {
  const t = norm(text).toLowerCase();
  const out = new Set();
  for (let i = 0; i < t.length - 1; i++) out.add(t.slice(i, i + 2));
  return out;
}

/**
 * 追加一条原话。返回 { added, quotes }（quotes 为新的数组副本，不原地改入参）。
 */
function addQuote(quotes, { speaker, text, msgId, at } = {}) {
  const list = Array.isArray(quotes) ? quotes.slice() : [];
  const t = norm(text).slice(0, MAX_TEXT);
  if (!t) return { added: false, quotes: list };
  if (msgId && list.some((q) => q && q.msgId === msgId)) return { added: false, quotes: list };
  list.push({ speaker: norm(speaker) || '群友', text: t, msgId: msgId || '', at: Number(at) || 0 });
  while (list.length > MAX_QUOTES) list.shift();
  return { added: true, quotes: list };
}

/**
 * 检索相关原话：2-gram 命中 + 同说话人加权 + 时效（14 天半衰期）。返回按分降序。
 */
function searchQuotes(quotes, { text, speakers, limit = 3, now, halfLifeDays = 14 } = {}) {
  const list = Array.isArray(quotes) ? quotes : [];
  const qg = twoGrams(text);
  const want = new Set((speakers || []).map(norm).filter(Boolean));
  const nowMs = Number.isFinite(now) ? now : Date.now();
  const scored = [];
  for (const q of list) {
    if (!q || !q.text) continue;
    const qset = twoGrams(q.text);
    let overlap = 0;
    for (const g of qg) if (qset.has(g)) overlap++;
    let score = overlap * 1.0 + (want.has(norm(q.speaker)) ? 0.5 : 0);
    const ageDays = Math.max(0, (nowMs - (Number(q.at) || nowMs)) / 86400000);
    score *= Math.pow(0.5, ageDays / halfLifeDays);
    if (score > 0) scored.push({ q, score });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, Math.max(0, limit)).map((x) => x.q);
}

/** 渲染成给提示词的短行：- 「原话」——说话人（MM-DD HH:mm） */
function toPromptLines(items) {
  return (items || []).filter((q) => q && q.text).map((q) => {
    let when = '';
    if (q.at) {
      const d = new Date(q.at);
      const p = (n) => String(n).padStart(2, '0');
      when = `（${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}）`;
    }
    return `- 「${q.text}」——${q.speaker}${when}`;
  });
}

/** 裁掉 14 天前的原话 */
function pruneQuotes(quotes, { now, maxAgeDays = 14 } = {}) {
  const nowMs = Number.isFinite(now) ? now : Date.now();
  const cut = nowMs - maxAgeDays * 86400000;
  return (Array.isArray(quotes) ? quotes : []).filter((q) => q && q.at && Number(q.at) >= cut);
}

module.exports = { addQuote, searchQuotes, toPromptLines, pruneQuotes, MAX_QUOTES, MAX_TEXT };

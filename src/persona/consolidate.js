'use strict';

/**
 * 日巩固（S4，2026-12-20）：每个会话每天第一次活动时跑一次，只做确定性操作（不调 LLM，零成本、可回滚）：
 *   1) facts.consolidate：超过 120 天且低置信度的事实标 superseded
 *   2) quotes.prune：裁掉 14 天前的原话
 *   3) episode：把昨天/过去 24h 的发言统计成一条日摘要（人数/条数/说话人/最后几句原话），最多留 7 天
 * 结果都写进 session.state（随 store.json 持久化）；失败由调用方吞掉，不影响聊天。
 */

const { FactStore } = require('./facts');
const quotesLib = require('./quotes');

function ymdLocal(nowMs) {
  const d = new Date(nowMs);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/**
 * @param {object} p
 * @param {object} p.state   session.state（会被原地更新：factsData / quotesData / episodes / consolidatedDay）
 * @param {number} [p.nowMs]
 * @param {Array}  [p.messages]  store.messages(key, n)（正序，含 {role, name, text, ts}）
 */
function consolidateDay({ state, nowMs = Date.now(), messages = [] } = {}) {
  const st = (state && typeof state === 'object') ? state : {};
  const ymd = ymdLocal(nowMs);

  // 1) facts
  let factsDone = 0;
  try {
    const fs = new FactStore({ data: st.factsData || { facts: [] } });
    factsDone = fs.consolidate({ now: nowMs, maxAgeDays: 120, minConfidence: 0.5 });
    st.factsData = fs.toJSON();
  } catch (e) { /* 忽略单项失败 */ }

  // 2) quotes
  let quotesLeft = 0;
  try {
    const before = Array.isArray(st.quotesData && st.quotesData.quotes) ? st.quotesData.quotes : [];
    const after = quotesLib.pruneQuotes(before, { now: nowMs, maxAgeDays: 14 });
    st.quotesData = { quotes: after };
    quotesLeft = after.length;
  } catch (e) { /* ignore */ }

  // 3) episode（过去 24h）
  let episode = null;
  try {
    const since = nowMs - 86400000;
    const todays = (messages || []).filter((m) => m && Number(m.ts) >= since && String(m.text || '').trim());
    if (todays.length) {
      const speakers = [...new Set(todays.filter((m) => m.role !== 'assistant').map((m) => m.name || '群友'))].slice(0, 8);
      const highlights = todays.slice(-3).map((m) => ({
        speaker: m.role === 'assistant' ? '鲲鲲' : (m.name || '群友'),
        text: String(m.text).slice(0, 60),
      }));
      episode = { date: ymd, n: todays.length, speakers, highlights };
      const eps = Array.isArray(st.episodes) ? st.episodes.slice() : [];
      eps.push(episode);
      while (eps.length > 7) eps.shift();
      st.episodes = eps;
    }
  } catch (e) { /* ignore */ }

  st.consolidatedDay = ymd;
  const summary = `日巩固 ${ymd}：facts 降权 ${factsDone} 条，quotes 剩 ${quotesLeft} 条` + (episode ? `，episode ${episode.n} 条` : '，无新 episode');
  return { date: ymd, factsConsolidated: factsDone, quotesLeft, episode, summary };
}

module.exports = { consolidateDay, ymdLocal };

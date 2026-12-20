'use strict';

/**
 * 结构化人格事实记忆（记忆层 v2 的核心）。
 *
 * 为什么是 facts 而不是一段 notes 文本：
 *   - 每条事实带证据、置信度和有效期，能回答“以前是 X，后来改成 Y 了”；
 *   - 同 subject+predicate 出现不同值时不覆盖删掉，而是把旧的标成 superseded，
 *     保留“过时但曾经为真”的时间线，避免人格失忆或自相矛盾。
 *
 * 纯内存数据结构，不读写磁盘、不依赖其他模块；持久化交给调用方（toJSON / new FactStore({ data })）。
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_CONFIDENCE = 0.7;
// 检索时事实“新鲜度”的半衰期：30 天前的旧事实权重减半
const HALF_LIFE_DAYS = 30;
// 问句里出现这些说法，说明用户在问“过去的事”，检索时把 superseded 也带上
const HISTORY_CUE_RE = /以前|原来|之前|曾经|不是[^。？！?!\n]{0,20}了吗/;

let seq = 0;

function clamp01(n, fallback) {
  const v = typeof n === 'number' ? n : Number(n);
  if (!Number.isFinite(v)) return fallback;
  if (v < 0) return 0;
  if (v > 1) return 1;
  return v;
}

function toTime(v, fallback) {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function cleanStr(v) {
  if (v === null || v === undefined) return '';
  return typeof v === 'string' ? v.trim() : String(v).trim();
}

// value 允许是数字/布尔等，但比较时统一按字符串比，避免 1 与 '1' 被当成冲突
function valueKey(v) {
  return cleanStr(v);
}

// evidence 可传单个 msgId 或数组；统一成去重后的字符串数组（顺序保留）
function normalizeEvidence(evidence) {
  const list = Array.isArray(evidence) ? evidence : (evidence === undefined || evidence === null ? [] : [evidence]);
  const out = [];
  const seen = new Set();
  for (const item of list) {
    const id = cleanStr(item);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

function nextId(at) {
  seq += 1;
  return `f_${Math.max(0, Math.floor(at)).toString(36)}_${seq.toString(36)}`;
}

// 中文按 2-gram（单字片段就取单字），英文/数字按词，用于轻量相关度打分（不引入分词依赖）
function tokenize(text) {
  const raw = cleanStr(text).toLowerCase();
  if (!raw) return [];
  const tokens = new Set();
  const cjkRuns = raw.match(/[\u3400-\u9fff]+/g) || [];
  for (const run of cjkRuns) {
    if (run.length === 1) {
      tokens.add(run);
      continue;
    }
    for (let i = 0; i < run.length - 1; i += 1) tokens.add(run.slice(i, i + 2));
  }
  const words = raw.match(/[a-z0-9_]+/g) || [];
  for (const w of words) {
    if (w.length >= 2) tokens.add(w);
  }
  return Array.from(tokens);
}

function isHistoryQuestion(text) {
  return HISTORY_CUE_RE.test(cleanStr(text));
}

function normalizeFact(raw, fallbackNow) {
  if (!raw || typeof raw !== 'object') return null;
  const subject = cleanStr(raw.subject);
  const predicate = cleanStr(raw.predicate);
  if (!subject || !predicate) return null;
  const at = toTime(raw.validFrom, toTime(raw.lastSeen, fallbackNow));
  const status = raw.status === 'superseded' || raw.status === 'contradicted' ? 'superseded' : 'active';
  const validTo = status === 'active' ? null : toTime(raw.validTo, at);
  return {
    id: cleanStr(raw.id) || nextId(at),
    subject,
    predicate,
    value: raw.value === undefined || raw.value === null ? '' : raw.value,
    status,
    validFrom: at,
    validTo,
    confidence: clamp01(raw.confidence, DEFAULT_CONFIDENCE),
    evidence: normalizeEvidence(raw.evidence),
    by: raw.by === undefined || raw.by === null ? '' : String(raw.by),
    lastSeen: toTime(raw.lastSeen, at),
  };
}

class FactStore {
  /**
   * @param {{ data?: { facts?: Array } }} [options] data 可省略；结构必须是 { facts: [] }
   */
  constructor({ data } = {}) {
    this.facts = [];
    const list = data && Array.isArray(data.facts) ? data.facts : [];
    // 加载时整体拷贝，外部对象之后被改动不会污染内部状态
    for (const raw of list) {
      const fact = normalizeFact(raw, Date.now());
      if (fact) this.facts.push(fact);
    }
  }

  /**
   * 写入一条事实。
   *   - 同 subject+predicate 且 active 事实 value 相同 → 视为“又提到一次”：刷新 lastSeen、合并证据、置信度取大；
   *   - 同 subject+predicate 但 value 不同 → 旧事实标 superseded 并封口 validTo，新事实另起一条；
   *   - 否则直接新增。
   * 返回新增或被刷新的那条事实对象（引用）。
   */
  addFact({ subject, predicate, value, evidence, confidence, at, by } = {}) {
    const subj = cleanStr(subject);
    const pred = cleanStr(predicate);
    if (!subj || !pred) throw new TypeError('addFact 需要非空的 subject 和 predicate');
    if (value === undefined || value === null || cleanStr(value) === '') {
      throw new TypeError('addFact 需要非空的 value');
    }
    const ts = toTime(at, Date.now());
    const conf = clamp01(confidence, DEFAULT_CONFIDENCE);
    const ev = normalizeEvidence(evidence);
    const author = by === undefined || by === null ? '' : String(by);
    const key = valueKey(value);

    const actives = this.facts.filter((f) => f.status === 'active' && f.subject === subj && f.predicate === pred);
    const same = actives.find((f) => valueKey(f.value) === key);

    if (same) {
      // 同值重申：只增强不削弱（时间取较新、置信取最大、证据并集）
      same.lastSeen = Math.max(same.lastSeen, ts);
      same.confidence = Math.max(same.confidence, conf);
      if (ev.length) {
        const merged = new Set(same.evidence);
        for (const id of ev) merged.add(id);
        same.evidence = Array.from(merged);
      }
      if (author) same.by = author;
      return same;
    }

    // 值变了：旧记录不删除，封口后留作“以前是……”的依据
    for (const old of actives) {
      old.status = 'superseded';
      old.validTo = ts;
    }

    const fact = {
      id: nextId(ts),
      subject: subj,
      predicate: pred,
      value: typeof value === 'string' ? value.trim() : value,
      status: 'active',
      validFrom: ts,
      validTo: null,
      confidence: conf,
      evidence: ev,
      by: author,
      lastSeen: ts,
    };
    this.facts.push(fact);
    return fact;
  }

  /**
   * 检索最相关的事实。
   * 打分 = 文本匹配 + subjects 精确命中 + 时效衰减（半衰期 30 天，从 lastSeen 起）
   *        + confidence×0.5 + evidence.length×0.1；superseded 默认排除，被问及“以前/原来”时才纳入并降权。
   * 返回按分数降序排列的 facts 数组（不向外暴露 score，避免调用方依赖内部权重）。
   */
  search({ text, subjects, limit = 6, now, includeSuperseded = false } = {}) {
    const nowTs = toTime(now, Date.now());
    let cap = Number(limit);
    if (!Number.isFinite(cap) || cap <= 0) cap = 6;
    cap = Math.floor(cap);

    const subjSet = new Set(
      (Array.isArray(subjects) ? subjects : (subjects === undefined || subjects === null ? [] : [subjects]))
        .map(cleanStr)
        .filter(Boolean)
    );
    const query = cleanStr(text);
    const tokens = tokenize(query);
    const lowerQuery = query.toLowerCase();
    const wantHistory = includeSuperseded === true || isHistoryQuestion(query);

    const scored = [];
    for (const fact of this.facts) {
      const superseded = fact.status !== 'active';
      if (superseded && !wantHistory) continue;

      const haystack = `${fact.subject} ${fact.predicate} ${cleanStr(fact.value)}`.toLowerCase();

      let textScore = 0;
      for (const tk of tokens) {
        if (haystack.includes(tk)) textScore += 1;
      }
      // 整句子串命中通常比零散 2-gram 更能说明“就是问这个”
      if (lowerQuery.length >= 2 && haystack.includes(lowerQuery)) textScore += 3;

      const subjectScore = subjSet.has(fact.subject) ? 2.5 : 0;

      const ageMs = Math.max(0, nowTs - fact.lastSeen);
      const decay = Math.pow(0.5, ageMs / (HALF_LIFE_DAYS * DAY_MS));

      let score = textScore + subjectScore + 2 * decay + fact.confidence * 0.5 + fact.evidence.length * 0.1;

      // 有查询词却完全没命中事实本身 → 只能算兜底候选，压到后面
      if (tokens.length > 0 && textScore === 0 && subjectScore === 0) score *= 0.3;
      // 过时事实保留可追溯性，但排序靠后
      if (superseded) score *= 0.3;

      scored.push({ fact, score });
    }

    scored.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (b.fact.lastSeen !== a.fact.lastSeen) return b.fact.lastSeen - a.fact.lastSeen;
      return a.fact.id < b.fact.id ? -1 : (a.fact.id > b.fact.id ? 1 : 0);
    });

    return scored.slice(0, cap).map((s) => s.fact);
  }

  /**
   * 把事实转成可注入 prompt 的中文短句，一行一条。
   */
  toPromptLines(items) {
    if (!Array.isArray(items)) return [];
    const lines = [];
    for (const f of items) {
      if (!f || typeof f !== 'object') continue;
      const count = Array.isArray(f.evidence) ? f.evidence.length : 0;
      const state = f.status === 'active' ? '有效' : '已过时';
      lines.push(`- ${cleanStr(f.subject)} ${cleanStr(f.predicate)} ${cleanStr(f.value)}（${state}，证据${count}条）`);
    }
    return lines;
  }

  /**
   * 巩固/遗忘：长期没人再提（lastSeen 超过 maxAgeDays）且置信度低（< minConfidence）的 active 事实
   * 标为 superseded 并封口 validTo=now。不物理删除，留给备份和“以前”类问题。
   * 返回本次处理（标记过时）的条数。
   */
  consolidate({ now, maxAgeDays = 120, minConfidence = 0.5 } = {}) {
    const nowTs = toTime(now, Date.now());
    const maxAge = Number(maxAgeDays);
    const limitDays = Number.isFinite(maxAge) && maxAge >= 0 ? maxAge : 120;
    const minConf = Number.isFinite(Number(minConfidence)) ? Number(minConfidence) : 0.5;
    const cutoff = nowTs - limitDays * DAY_MS;

    let count = 0;
    for (const fact of this.facts) {
      if (fact.status !== 'active') continue;
      if (fact.lastSeen < cutoff && fact.confidence < minConf) {
        fact.status = 'superseded';
        fact.validTo = nowTs;
        count += 1;
      }
    }
    return count;
  }

  /**
   * 导出可持久化的纯数据（深拷贝，调用方随便改都不影响内部状态）。
   */
  toJSON() {
    return {
      facts: this.facts.map((f) => ({ ...f, evidence: f.evidence.slice() })),
    };
  }
}

module.exports = {
  FactStore,
  tokenize,
  normalizeEvidence,
  isHistoryQuestion,
  DEFAULT_CONFIDENCE,
  HALF_LIFE_DAYS,
};

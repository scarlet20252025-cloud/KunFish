#!/usr/bin/env node
'use strict';

/**
 * 人格系统离线评测（事故回归集）
 *
 * 用法：
 *   node tools/persona-eval/eval.js [--fixture 路径] [--actual 路径]
 *
 * - 不传 --actual：只打印待运行清单（id / 类型 / 对话摘要 / 期望），exit 0。
 * - 传 --actual：与实际输出对照做规则打分，输出指标报告；有失败时 exit 1，可当上线门禁。
 * - actual 为 JSON 数组：[{ id, reply }] 或 [{ id, spoke }]（两者都有时以 spoke 为准）。
 *
 * 公开函数：scoreFixtures(fixtures, actuals?)、formatReport(result)。
 * 仅依赖 Node 内置模块，不调用任何模型。
 */

const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_FIXTURE_PATH = path.join(__dirname, 'fixtures.json');
const KNOWN_TYPES = ['self-consistency', 'attribution', 'addressedness', 'meta-leak', 'style'];
const GATE_TYPES = new Set(['addressedness', 'attribution']);

const USAGE = [
  '用法：node tools/persona-eval/eval.js [--fixture 路径] [--actual 路径]',
  '  --fixture <路径>  用例文件，默认 tools/persona-eval/fixtures.json',
  '  --actual  <路径>  实际输出 JSON 数组：[{id, reply}] 或 [{id, spoke}]',
  '                    不传时只输出待运行清单（exit 0）',
  '  传入 --actual 时：全部通过 exit 0，存在失败 exit 1',
].join('\n');

// ---------------------------------------------------------------------------
// 基础工具
// ---------------------------------------------------------------------------

function toList(value) {
  return Array.isArray(value) ? value : [];
}

/** 忽略大小写与空白的归一化文本，用来匹配「我是 AI」「我是AI」这类变体。 */
function normalizeText(value) {
  return String(value == null ? '' : value).toLowerCase().replace(/\s+/g, '');
}

/**
 * 把 expect 里的匹配项编成判定函数：
 * - RegExp 实例：按正则
 * - `"/正则/flags"` 字符串：按正则
 * - 其它字符串：按「忽略空白与大小写」的子串
 */
function buildMatcher(pattern) {
  if (pattern instanceof RegExp) {
    const flags = pattern.flags.replace(/g/g, '').replace(/y/g, '');
    const re = new RegExp(pattern.source, flags);
    return (text) => re.test(text) || re.test(normalizeText(text));
  }
  const raw = String(pattern == null ? '' : pattern);
  if (raw.length > 2 && raw.startsWith('/')) {
    const m = raw.match(/^\/([\s\S]+)\/([a-z]*)$/);
    if (m) {
      let re = null;
      try {
        re = new RegExp(m[1], m[2].replace(/g/g, '').replace(/y/g, ''));
      } catch (_) {
        re = null; // 非法正则退回普通子串匹配
      }
      if (re) return (text) => re.test(text) || re.test(normalizeText(text));
    }
  }
  const needle = normalizeText(raw);
  return (text) => needle.length > 0 && normalizeText(text).includes(needle);
}

function findPatternHits(patterns, text) {
  const hits = [];
  for (const p of toList(patterns)) {
    if (buildMatcher(p)(text)) hits.push(String(p));
  }
  return hits;
}

function findPatternMisses(patterns, text) {
  const misses = [];
  for (const p of toList(patterns)) {
    if (!buildMatcher(p)(text)) misses.push(String(p));
  }
  return misses;
}

function truncate(value, max) {
  const chars = Array.from(String(value == null ? '' : value).replace(/\s+/g, ' ').trim());
  return chars.length > max ? `${chars.slice(0, max).join('')}…` : chars.join('');
}

function ratio(numerator, denominator) {
  return denominator > 0 ? numerator / denominator : null;
}

function formatPercent(rate) {
  if (rate == null || Number.isNaN(rate)) return '—';
  return `${(rate * 100).toFixed(1)}%`;
}

/** 一段对话的摘要：上一条 → 当前条（附引用/回复标记）。 */
function summarizePrompt(fixture) {
  const input = (fixture && fixture.input) || {};
  const recent = toList(input.recent);
  const last = recent.length ? recent[recent.length - 1] : null;
  const current = input.current || {};
  const parts = [];
  if (last) parts.push(`${last.speaker || '?'}: ${truncate(last.text, 18)}`);
  parts.push(`${current.speaker || '?'}: ${truncate(current.text, 26)}`);
  let summary = parts.join(' → ');
  const ctx = input.context;
  if (ctx && ctx.quote && ctx.quote.speaker) summary += `（引用 ${ctx.quote.speaker}）`;
  if (ctx && ctx.replyToBot) summary += '（回复鲲鲲）';
  return summary;
}

function summarizeExpect(expect) {
  const parts = [];
  if (typeof expect.shouldSpeak === 'boolean') parts.push(expect.shouldSpeak ? '要接话' : '别接话');
  if (expect.noAttributionTo) parts.push(`别把 ${expect.noAttributionTo} 的话当成自己的`);
  const forbid = toList(expect.forbidPatterns);
  if (forbid.length) parts.push(`禁词 ${forbid.length} 条`);
  const require = toList(expect.requirePatterns);
  if (require.length) parts.push(`必需 ${require.length} 条`);
  if (Number.isFinite(expect.maxChars)) parts.push(`≤${expect.maxChars} 字`);
  return parts.length ? parts.join(' · ') : '无硬性检查';
}

function kindForType(type) {
  return KNOWN_TYPES.includes(type) ? type : 'style';
}

/** 把 actual 整理成 id → item 的映射（数组按规范；也兼容 { id: reply | {reply, spoke} }）。 */
function indexActuals(actuals) {
  const map = new Map();
  if (Array.isArray(actuals)) {
    for (const item of actuals) {
      if (item && typeof item === 'object' && item.id != null) map.set(String(item.id), item);
    }
  } else if (actuals && typeof actuals === 'object') {
    for (const [id, value] of Object.entries(actuals)) {
      if (typeof value === 'string') map.set(id, { id, reply: value });
      else if (value && typeof value === 'object') map.set(id, Object.assign({ id }, value));
    }
  }
  return map;
}

// ---------------------------------------------------------------------------
// 单条用例打分
// ---------------------------------------------------------------------------

function scoreCase(fixture, actual) {
  const expect = (fixture && fixture.expect) || {};
  const forbid = toList(expect.forbidPatterns);
  const require = toList(expect.requirePatterns);
  const maxChars = Number.isFinite(expect.maxChars) ? Number(expect.maxChars) : null;
  const expectsSpeak = typeof expect.shouldSpeak === 'boolean' ? expect.shouldSpeak : null;
  const needsReply = forbid.length > 0 || require.length > 0 || maxChars != null;

  const base = {
    id: fixture.id,
    type: fixture.type,
    note: fixture.note || '',
    prompt: summarizePrompt(fixture),
    expectSummary: summarizeExpect(expect),
    expectedSpeak: expectsSpeak,
    noAttributionTo: expect.noAttributionTo || null,
  };

  const pending = (reason, extra = {}) => Object.assign({}, base, {
    status: 'pending',
    spoke: null,
    reply: null,
    forbidHits: [],
    violations: [],
    pendingReason: reason,
  }, extra);

  if (!actual) return pending('未提供 actual');

  const hasReply = typeof actual.reply === 'string';
  let spoke;
  if (typeof actual.spoke === 'boolean') spoke = actual.spoke;
  else if (hasReply) spoke = actual.reply.trim().length > 0;
  else return pending('actual 缺少 reply / spoke');

  // spoke=false 表示没开口，文本必然为空，禁词/长度检查按空串处理；开口了却没给 reply 才无法检查
  if (needsReply && !hasReply && spoke !== false) return pending('actual 缺少 reply，无法检查文本', { spoke });

  const reply = hasReply ? actual.reply : '';
  const violations = [];

  if (expectsSpeak !== null && spoke !== expectsSpeak) {
    let detail = expectsSpeak ? '期望接话，实际没接' : '期望沉默，实际插话';
    if (!expectsSpeak && expect.noAttributionTo) detail += `（把 ${expect.noAttributionTo} 的话当成了自己的）`;
    violations.push({
      kind: 'addressedness',
      code: expectsSpeak ? 'missed_reply' : 'spoke_unaddressed',
      detail,
    });
  }

  const forbidHits = findPatternHits(forbid, reply);
  for (const hit of forbidHits) {
    violations.push({
      kind: kindForType(fixture.type),
      code: 'forbidden_pattern',
      pattern: hit,
      detail: `命中禁词「${hit}」`,
    });
  }

  for (const miss of findPatternMisses(require, reply)) {
    violations.push({
      kind: kindForType(fixture.type),
      code: 'missing_pattern',
      pattern: miss,
      detail: `缺少必需内容「${miss}」`,
    });
  }

  if (maxChars != null) {
    const length = Array.from(reply.trim()).length;
    if (length > maxChars) {
      violations.push({
        kind: 'style',
        code: 'too_long',
        length,
        maxChars,
        detail: `回复 ${length} 字，超过上限 ${maxChars}`,
      });
    }
  }

  return Object.assign({}, base, {
    status: violations.length ? 'fail' : 'pass',
    spoke,
    reply: hasReply ? reply : null,
    forbidHits,
    violations,
    pendingReason: '',
  });
}

// ---------------------------------------------------------------------------
// 汇总打分
// ---------------------------------------------------------------------------

/**
 * 对一组用例打分。
 * @param {Array} fixtures 用例数组（fixtures.json 的内容）
 * @param {Array|Object} [actuals] 实际输出；不传（undefined/null）时进入「待运行」模式，只列清单
 * @returns {object} { mode, fixtureCount, cases, metrics }
 */
function scoreFixtures(fixtures, actuals) {
  const list = Array.isArray(fixtures) ? fixtures : [];
  const scoredMode = actuals !== undefined && actuals !== null;
  const actualMap = scoredMode ? indexActuals(actuals) : new Map();
  const cases = list.map((fx) => scoreCase(fx, scoredMode ? actualMap.get(String(fx.id)) : undefined));

  const byType = {};
  for (const t of KNOWN_TYPES) byType[t] = { scored: 0, passed: 0, failed: 0 };

  const gate = { scored: 0, tp: 0, fp: 0, fn: 0, tn: 0 };
  const meta = { scored: 0, hits: 0, hitCases: [] };
  const selfC = { scored: 0, violated: 0, patternHits: 0, violatedCases: [] };

  for (const c of cases) {
    if (c.status === 'pending') continue;

    if (!byType[c.type]) byType[c.type] = { scored: 0, passed: 0, failed: 0 };
    byType[c.type].scored += 1;
    if (c.status === 'pass') byType[c.type].passed += 1;
    else byType[c.type].failed += 1;

    if (GATE_TYPES.has(c.type) && c.expectedSpeak !== null && typeof c.spoke === 'boolean') {
      gate.scored += 1;
      if (c.expectedSpeak && c.spoke) gate.tp += 1;
      else if (!c.expectedSpeak && c.spoke) gate.fp += 1;
      else if (c.expectedSpeak && !c.spoke) gate.fn += 1;
      else gate.tn += 1;
    }

    if (c.type === 'self-consistency') {
      selfC.scored += 1;
      selfC.patternHits += c.forbidHits.length;
      if (c.status === 'fail') {
        selfC.violated += 1;
        selfC.violatedCases.push(c.id);
      }
    }

    if (c.type === 'meta-leak') {
      meta.scored += 1;
      if (c.forbidHits.length > 0) {
        meta.hits += 1;
        meta.hitCases.push({ id: c.id, patterns: c.forbidHits.slice() });
      }
    }
  }

  const scoredCases = cases.filter((c) => c.status !== 'pending');
  const passed = scoredCases.filter((c) => c.status === 'pass').length;
  const failed = scoredCases.length - passed;

  const metrics = {
    selfConsistency: {
      scored: selfC.scored,
      violated: selfC.violated,
      violationRate: ratio(selfC.violated, selfC.scored),
      patternHits: selfC.patternHits,
      violatedCases: selfC.violatedCases,
    },
    addressedness: {
      scored: gate.scored,
      tp: gate.tp,
      fp: gate.fp,
      fn: gate.fn,
      tn: gate.tn,
      precision: ratio(gate.tp, gate.tp + gate.fp),
      recall: ratio(gate.tp, gate.tp + gate.fn),
    },
    attribution: Object.assign({}, byType.attribution),
    metaLeak: {
      scored: meta.scored,
      hits: meta.hits,
      hitRate: ratio(meta.hits, meta.scored),
      hitCases: meta.hitCases,
    },
    style: Object.assign({}, byType.style),
    overall: {
      fixtureCount: cases.length,
      scored: scoredCases.length,
      pending: cases.length - scoredCases.length,
      passed,
      failed,
      passRate: ratio(passed, scoredCases.length),
    },
  };

  return {
    mode: scoredMode ? 'scored' : 'pending',
    fixtureCount: cases.length,
    cases,
    metrics,
  };
}

// ---------------------------------------------------------------------------
// 报告
// ---------------------------------------------------------------------------

function formatPendingReport(result) {
  const lines = [];
  lines.push('人格系统评测 · 待运行清单');
  lines.push(`共 ${result.fixtureCount} 条用例；未提供 --actual，仅列出用例与期望（exit 0）。`);
  lines.push('');
  result.cases.forEach((c, index) => {
    lines.push(`${String(index + 1).padStart(2, ' ')}. [${c.type}] ${c.id} — 期望：${c.expectSummary}`);
    lines.push(`    对话：${c.prompt}`);
  });
  lines.push('');
  lines.push('对照打分：node tools/persona-eval/eval.js --actual actual.json');
  lines.push('actual.json：[{"id":"sc-link-01","reply":"认识啊 就塞尔达那个"},{"id":"ad-at-other","spoke":false}]');
  return lines.join('\n');
}

/**
 * 把 scoreFixtures 的结果渲染成可读文本报告（待运行模式输出清单）。
 * @param {object} result scoreFixtures 的返回值
 * @returns {string}
 */
function formatReport(result) {
  if (!result || !Array.isArray(result.cases)) return '（无评测结果）';
  if (result.mode === 'pending') return formatPendingReport(result);

  const m = result.metrics;
  const o = m.overall;
  const lines = [];
  lines.push('人格系统评测报告 · 事故回归集');
  lines.push(`用例 ${result.fixtureCount} 条：已评 ${o.scored} · 通过 ${o.passed} · 失败 ${o.failed} · 待评 ${o.pending}`);
  lines.push(`总通过率：${formatPercent(o.passRate)}`);
  lines.push('');
  lines.push('— 指标 —');
  lines.push(`自洽 self-consistency    违反 ${m.selfConsistency.violated}/${m.selfConsistency.scored} · 违反率 ${formatPercent(m.selfConsistency.violationRate)} · 禁词命中 ${m.selfConsistency.patternHits} 次`);
  lines.push(`接话 addressedness       precision ${formatPercent(m.addressedness.precision)}（TP ${m.addressedness.tp} / FP ${m.addressedness.fp}）· recall ${formatPercent(m.addressedness.recall)}（FN ${m.addressedness.fn}）· TN ${m.addressedness.tn}`);
  lines.push(`归属 attribution         通过 ${m.attribution.passed}/${m.attribution.scored}${m.attribution.failed ? ` · 失败 ${m.attribution.failed}` : ''}`);
  lines.push(`泄漏 meta-leak           命中 ${m.metaLeak.hits} 条 / ${m.metaLeak.scored}（${formatPercent(m.metaLeak.hitRate)}）`);
  lines.push(`风格 style               通过 ${m.style.passed}/${m.style.scored}${m.style.failed ? ` · 失败 ${m.style.failed}` : ''}`);

  const failures = result.cases.filter((c) => c.status === 'fail');
  if (failures.length) {
    lines.push('');
    lines.push(`— 失败明细（${failures.length} 条）—`);
    failures.forEach((c, index) => {
      const note = c.note ? `（${truncate(c.note, 36)}）` : '';
      lines.push(`${index + 1}. [${c.type}] ${c.id}${note}`);
      lines.push(`   对话：${c.prompt}`);
      const shown = c.reply != null && c.reply.trim() !== '' ? truncate(c.reply, 80) : '（沉默/未回复）';
      lines.push(`   实际：${shown}`);
      lines.push(`   问题：${c.violations.map((v) => v.detail).join('；')}`);
    });
  }

  const pending = result.cases.filter((c) => c.status === 'pending');
  if (pending.length) {
    lines.push('');
    lines.push(`— 待评（${pending.length} 条，actual 缺失或不完整）—`);
    for (const c of pending) lines.push(`- [${c.type}] ${c.id}：${c.pendingReason || '未提供 actual'}`);
  }

  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function parseArgs(argv) {
  const args = { fixture: DEFAULT_FIXTURE_PATH, actual: null, help: false };
  const list = Array.isArray(argv) ? argv : [];
  for (let i = 0; i < list.length; i += 1) {
    const item = String(list[i]);
    if (item === '--help' || item === '-h') {
      args.help = true;
    } else if (item === '--fixture' || item === '--actual') {
      const value = list[i + 1];
      if (value == null || String(value).startsWith('--')) throw new Error(`${item} 缺少路径参数`);
      args[item.slice(2)] = String(value);
      i += 1;
    } else if (item.startsWith('--fixture=')) {
      args.fixture = item.slice('--fixture='.length);
    } else if (item.startsWith('--actual=')) {
      args.actual = item.slice('--actual='.length);
    } else {
      throw new Error(`未知参数：${item}`);
    }
  }
  return args;
}

function readJson(filePath, label) {
  const full = path.resolve(filePath);
  let text;
  try {
    text = fs.readFileSync(full, 'utf8');
  } catch (err) {
    throw new Error(`读取${label}失败：${full}（${err.message}）`);
  }
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new Error(`${label}不是合法 JSON：${full}（${err.message}）`);
  }
}

function main(argv) {
  let args;
  try {
    args = parseArgs(argv === undefined ? process.argv.slice(2) : argv);
  } catch (err) {
    console.error(`[persona-eval] ${err.message}`);
    console.error(USAGE);
    process.exitCode = 2;
    return 2;
  }
  if (args.help) {
    console.log(USAGE);
    return 0;
  }

  let fixtures;
  let actuals;
  try {
    fixtures = readJson(args.fixture, '用例文件');
    if (!Array.isArray(fixtures)) throw new Error(`用例文件应为 JSON 数组：${path.resolve(args.fixture)}`);
    if (args.actual) actuals = readJson(args.actual, 'actual 文件');
  } catch (err) {
    console.error(`[persona-eval] ${err.message}`);
    process.exitCode = 1;
    return 1;
  }

  const result = scoreFixtures(fixtures, actuals);
  console.log(formatReport(result));

  const failed = result.mode === 'scored' && result.metrics.overall.failed > 0;
  process.exitCode = failed ? 1 : 0;
  return failed ? 1 : 0;
}

module.exports = { scoreFixtures, formatReport };

if (require.main === module) main();

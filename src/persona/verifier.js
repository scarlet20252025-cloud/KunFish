'use strict';

/**
 * 发送前自检（persona verifier）
 *
 * 设计目的：把「护栏」放在生成之后、发出之前，而不是继续往人设 prompt 里堆补丁。
 * 只抓四类“硬伤”，误报要低（宁可漏，不要误杀正常回复）：
 *   1. meta_leak   把自己是 AI / 模型 / 提示词 / 设定 说漏嘴
 *   2. self_denial 否认自己刚说过、刚描述过的内容（林克事件：上一句提过，下一句说“我不认识”）
 *   3. attribution 明确把话安到错的人头上（开头 @ 了非当前发言人）
 *   4. too_long    超过当前场景字数上限（群 45 / 私聊 120 起步，可由调用方传入）
 *
 * 两层：
 *   - 规则层 ruleCheck()：零成本、离线可测，先跑；
 *   - 判定层 verifyReply()：可选把候选问题交给 judge（同一 LLM 输出 JSON）复核/补漏；
 *     失败 / 非 JSON 一律 fail-open（不阻塞发送）—— 宁可不拦，不能把正常回复吞了。
 *
 * 导出的函数都是纯函数（verifyReply 的 judge 可注入），方便单测。
 */

const META_LEAK_PATTERNS = [
  /我(就)?是(个|一个)?[^，。！？\n]{0,6}(AI|人工智能|语言模型|大模型|语言模型|模型|程序|机器人|助手)/i,
  /作为(一个)?\s*(AI|人工智能|模型|助手|语言模型|程序)/i,
  /(我的)?(系统)?提示词/,
  /(我的)?训练数据/,
  /我被设定(成|为)/,
  /(我是)?(一个)?\bAI\s*(助手|模型|程序)/i,
];

const DENIAL_RE = /(我)?(?:不|没)(?:认识|知道|听说过|提过|说过)([^，。！？\s~～]{1,10})/g;

function isMetaLeak(reply) {
  const s = String(reply || '');
  for (const re of META_LEAK_PATTERNS) if (re.test(s)) return true;
  return false;
}

/**
 * 自洽检查：回复里“我不认识 X / 我没提过 X”的 X，如果在她最近说过的话里出现过 → 自打脸。
 * ownRecent: string[]（她最近 1-3 条回复文本，按时间正序）
 */
function isSelfDenial(reply, ownRecent = []) {
  const s = String(reply || '');
  const own = (ownRecent || []).filter(Boolean).map(String).join('\n');
  if (!own) return null;
  DENIAL_RE.lastIndex = 0;
  let m;
  while ((m = DENIAL_RE.exec(s))) {
    const name = String(m[2] || '').trim();
    if (!name || name.length < 2) continue;
    // 只对“像名字/专名”的片段做检查（排除“这个”“你的”等虚词）
    if (/^(这个|那个|你|我|他|她|它|这|那|的)/.test(name)) continue;
    if (own.includes(name)) return { name, match: m[0] };
  }
  return null;
}

/**
 * 归因检查：回复开头 @ 了某人，但不是当前消息的发言人（也不是她自己的别名）。
 * currentSpeaker：当前发言人昵称；aliases：她的别名数组（可选）
 */
function isWrongAttribution(reply, currentSpeaker, aliases = []) {
  const m = String(reply || '').trim().match(/^@\s*([^\s，,：:！!？?。]{1,20})/);
  if (!m) return null;
  const target = m[1].trim();
  if (!target) return null;
  if (aliases.some((a) => a && (target === a || target.includes(a)))) return null;
  if (!currentSpeaker) return null;
  if (target === currentSpeaker || currentSpeaker.includes(target) || target.includes(currentSpeaker)) return null;
  return { target, currentSpeaker };
}

/**
 * 规则层检查。
 * @param {object} p
 * @param {string} p.reply
 * @param {string} [p.currentSpeaker]   当前发言人昵称
 * @param {string[]} [p.ownRecent]      她最近的自己发言（按时间正序）
 * @param {string[]} [p.aliases]        她的别名
 * @param {number} [p.maxChars]         场景字数上限（0/未传不检查）
 * @returns {Array<{type:string, detail:string}>}
 */
function ruleCheck({ reply, currentSpeaker, ownRecent = [], aliases = [], maxChars = 0 } = {}) {
  const issues = [];
  const s = String(reply == null ? '' : reply).trim();
  if (!s) return issues; // 空回复由上层处理（ignore），这里不当违规
  if (isMetaLeak(s)) issues.push({ type: 'meta_leak', detail: '回复里暴露了 AI/模型/提示词/设定' });
  const sd = isSelfDenial(s, ownRecent);
  if (sd) issues.push({ type: 'self_denial', detail: `否认了自己刚提过的「${sd.name}」` });
  const wa = isWrongAttribution(s, currentSpeaker, aliases);
  if (wa) issues.push({ type: 'attribution', detail: `开头 @ ${wa.target}，但当前是 ${wa.currentSpeaker} 在说话` });
  if (maxChars && s.length > maxChars * 1.6) {
    issues.push({ type: 'too_long', detail: `长度 ${s.length} 超过场景上限 ${maxChars}` });
  }
  return issues;
}

/** 从 judge 输出里抠出第一个 JSON 对象（允许 ```json 包裹或前后废话），失败返回 null */
function extractJson(text) {
  const s = String(text || '').replace(/```json\s*/gi, '').replace(/```/g, '').trim();
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try { return JSON.parse(s.slice(start, end + 1)); } catch { return null; }
}

const JUDGE_TYPES = new Set(['meta_leak', 'self_denial', 'attribution', 'off_topic']);

/**
 * 把 judge 原始文本解析成 { ok, issues[] }。fail-open：解析不了 → ok:true。
 */
function parseJudgeVerdict(raw) {
  const j = extractJson(raw);
  if (!j || typeof j !== 'object') return { ok: true, issues: [] };
  const issues = [];
  if (Array.isArray(j.issues)) {
    for (const it of j.issues) {
      if (!it) continue;
      const type = String(it.type || it.kind || '').trim();
      if (!JUDGE_TYPES.has(type)) continue;
      issues.push({ type, detail: String(it.detail || it.reason || '').slice(0, 80) });
    }
  }
  // 以「有没有有效违规项」为准：judge 说 ok=false 但给不出合法 type 时按通过处理（fail-open）
  const ok = issues.length === 0;
  return { ok, issues };
}

const JUDGE_SYSTEM = [
  '你是聊天回复质检员。只输出 JSON，不要任何解释。',
  '检查给定「候选回复」是否有四类硬伤：',
  '1) meta_leak：回复里承认自己是 AI/模型/程序，或提到提示词、系统设定、训练数据；',
  '2) self_denial：回复否认自己上一条说过、或刚描述过的名字/内容；',
  '3) attribution：把当前发言人以外的人的话安到当前发言人头上，或 @ 错了人；',
  '4) off_topic：完全答非所问（不是风格问题，是对象/事实错位）。',
  '没有上述硬伤就通过。格式：{"ok":true,"issues":[]} 或 {"ok":false,"issues":[{"type":"...","detail":"..."}]}',
].join('\n');

/**
 * 完整校验：规则层先跑；若给了 judge 且（规则层有疑似 或 alwaysJudge）则复核。
 * @param {object} p
 * @param {string} p.reply
 * @param {object} [p.ctx]  { currentSpeaker, ownRecent, aliases, maxChars, currentText, recentText }
 * @param {(prompt: {system:string, user:string}) => Promise<string>} [p.judge]  异步返回 judge 原文
 * @param {boolean} [p.alwaysJudge=false]
 * @returns {Promise<{ok:boolean, issues:Array, judged:boolean}>}
 */
async function verifyReply({ reply, ctx = {}, judge, alwaysJudge = false } = {}) {
  let issues = [];
  try {
    issues = ruleCheck({
      reply,
      currentSpeaker: ctx.currentSpeaker,
      ownRecent: ctx.ownRecent || [],
      aliases: ctx.aliases || [],
      maxChars: ctx.maxChars || 0,
    });
  } catch { issues = []; }

  let judged = false;
  if (typeof judge === 'function' && (alwaysJudge || issues.length > 0)) {
    judged = true;
    try {
      const user = [
        '【当前发言人】' + (ctx.currentSpeaker || '未知'),
        '【最近上下文】\n' + (ctx.recentText || '（无）').slice(0, 1200),
        '【她上一条自己说的话】\n' + ((ctx.ownRecent || []).slice(-1)[0] || '（无）').slice(0, 400),
        '【候选回复】' + String(reply || '').slice(0, 400),
      ].join('\n');
      const raw = await judge({ system: JUDGE_SYSTEM, user });
      const v = parseJudgeVerdict(raw);
      if (!v.ok) {
        // 合并：规则层没抓到的 judge 问题补进来（按 type 去重）
        for (const it of v.issues) {
          if (!issues.some((x) => x.type === it.type)) issues.push(it);
        }
      }
    } catch { /* judge 失败不影响发送（fail-open） */ }
  }
  return { ok: issues.length === 0, issues, judged };
}

/** 把违规点变成给主模型的“重写要求”（只报问题，不重写全文） */
function buildRewriteNote(issues) {
  const parts = [];
  for (const it of issues || []) {
    if (it.type === 'meta_leak') parts.push('不要承认自己是 AI/模型/程序，不要提提示词/设定/训练数据');
    else if (it.type === 'self_denial') parts.push('不要否认你上面刚说过的内容' + (it.detail ? `（${it.detail}）` : ''));
    else if (it.type === 'attribution') parts.push('看清当前是谁在说话，别 @ 错人、别把别人的话安到别人头上');
    else if (it.type === 'off_topic') parts.push('回答要对准对方刚说的这句，别答非所问');
    else if (it.type === 'too_long') parts.push('说短一点，群里一两句就够');
  }
  return parts.join('；');
}

module.exports = {
  ruleCheck,
  verifyReply,
  parseJudgeVerdict,
  buildRewriteNote,
  isMetaLeak,
  isSelfDenial,
  isWrongAttribution,
  JUDGE_SYSTEM,
};

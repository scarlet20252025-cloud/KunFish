'use strict';

/**
 * 群聊「这句是不是在跟她说话」两级判定（addressedness）
 *
 * 背景（2026-12-14 审计）：一周 104 条群回复里 0 条真被点名，80% 来自 freeChat 随机插话。
 * 外部实证（ChinaXiv 2026《Deciding When a Group-Chat Bot Should Speak》）：
 *   纯规则精确率 94% 但召回只有 50.4%；7B judge 模型 96.5% 准确 / 92.9% 召回（CPU 0.46s）。
 * 做法：规则层先做「硬判定」，模糊消息（有“你/你们”、无点名、不是明显对别人）交给 judge。
 *
 * 约定：judge 只做「建议」，最终是否说话由调用方（bot.decide）结合冷却/上限/随机兜底决定。
 * fail-open：judge 解析失败 → { addressedTo: 'unknown', confidence: 0 }，不影响旧逻辑。
 */

const QUESTION_RE = /[?？]|吗|呢|怎么|为什么|啥|多少|几点|谁|哪|是不是|能不能|要不要/;
const YOU_RE = /你|你们|咱|咱们/;

function norm(s) { return String(s == null ? '' : s).trim(); }

/**
 * 规则层。
 * @param {object} p
 * @param {string} p.text                 当前消息文本
 * @param {boolean} [p.atMe]              @ 了她 / 桥接判定 atMe
 * @param {string[]} [p.mentionedNames]   这条 @ 了谁
 * @param {boolean} [p.replyToBot]        引用的是她的消息
 * @param {string} [p.replyToName]        引用的是谁的昵称（可空）
 * @param {boolean} [p.nameAddressed]     文本里直接叫了她的名字/别名
 * @param {string[]} [p.aliases]          她的别名
 * @returns {{ decided: 'speak'|'silent'|'unknown', reason: string }}
 */
function ruleGate({ text, atMe, mentionedNames, replyToBot, replyToName, nameAddressed, aliases } = {}) {
  const t = norm(text);
  const al = (aliases || []).map((x) => norm(x)).filter(Boolean);
  if (atMe || replyToBot || nameAddressed) return { decided: 'speak', reason: 'explicit_me' };
  if (al.some((a) => a.length >= 2 && t.includes(a))) return { decided: 'speak', reason: 'named_me' };
  const mentions = (mentionedNames || []).map((x) => norm(x)).filter(Boolean);
  if (mentions.length) return { decided: 'silent', reason: 'at_others' };
  const rName = norm(replyToName);
  if (rName && al.some((a) => rName.includes(a))) return { decided: 'speak', reason: 'reply_me' };
  if (rName) return { decided: 'silent', reason: 'reply_others' };
  if (YOU_RE.test(t) || QUESTION_RE.test(t)) return { decided: 'unknown', reason: 'has_you_or_question' };
  return { decided: 'unknown', reason: 'chatter' };
}

/** 从 judge 输出里抠 JSON（允许 ```json 包裹） */
function extractJson(text) {
  const s = String(text || '').replace(/```json\s*/gi, '').replace(/```/g, '').trim();
  const a = s.indexOf('{'); const b = s.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(s.slice(a, b + 1)); } catch { return null; }
}

/** 解析 judge 输出：{ addressedTo: 'me'|'other'|'group'|'unknown', confidence: 0..1 } */
function parseJudge(raw) {
  const j = extractJson(raw);
  if (!j || typeof j !== 'object') return { addressedTo: 'unknown', confidence: 0, raw: null };
  let to = String(j.addressed_to || j.addressedTo || '').toLowerCase();
  if (!['me', 'other', 'group'].includes(to)) to = 'unknown';
  let conf = Number(j.confidence);
  if (!Number.isFinite(conf)) conf = 0;
  conf = Math.min(1, Math.max(0, conf));
  return { addressedTo: to, confidence: conf, raw: j };
}

const JUDGE_SYSTEM = [
  '你是群聊主持人，判断最后这条消息是不是在跟「她」(机器人，群里的熟人) 说话。',
  '只输出 JSON：{"addressed_to":"me"|"other"|"group","confidence":0到1的小数}',
  '- me：明确对她说/叫她的名字/顺着她上一句问她/她在被要求回答或表态',
  '- other：在跟群里某个具体的人说话（哪怕有“你”字）',
  '- group：面向全群、没人特指（通知、感慨、自言自语、接梗）',
  '拿不准就 given addressed_to="group" 并给较低 confidence。不要解释。',
].join('\n');

/**
 * 调 judge 判定。judge 是 async ({system, user}) => string（可直接包 LLM.complete）。
 * @returns {Promise<{addressedTo:string, confidence:number, speak:boolean, reason:string}>}
 */
async function judgeAddressedness({ text, context = '', speakers = [], judge, threshold = 0.7 } = {}) {
  if (typeof judge !== 'function') return { addressedTo: 'unknown', confidence: 0, speak: false, reason: 'no_judge' };
  const user = [
    '【最近对话】\n' + (context || '（无）').slice(-1000),
    '【群成员】' + (speakers || []).slice(0, 12).join('、'),
    '【最后一条消息】' + norm(text).slice(0, 200),
  ].join('\n');
  try {
    const raw = await judge({ system: JUDGE_SYSTEM, user });
    const v = parseJudge(raw);
    const speak = v.addressedTo === 'me' && v.confidence >= threshold;
    return { ...v, speak, reason: speak ? 'judge_me' : ('judge_' + v.addressedTo) };
  } catch {
    return { addressedTo: 'unknown', confidence: 0, speak: false, reason: 'judge_error' };
  }
}

/** 生成给 prompt 的轻量关系提示（只列名字，不编关系） */
function buildMembersHint({ speakers = [], masterNames = [], botName = '鲲鲲' } = {}) {
  const uniq = [...new Set((speakers || []).map(norm).filter(Boolean))].slice(0, 12);
  if (!uniq.length) return '';
  const masters = new Set((masterNames || []).map(norm).filter(Boolean));
  const parts = uniq.map((n) => (masters.has(n) || n === botName ? n : n));
  return '群里当前说话的人：' + parts.join('、');
}

module.exports = {
  ruleGate,
  parseJudge,
  judgeAddressedness,
  buildMembersHint,
  JUDGE_SYSTEM,
  _internal: { extractJson, QUESTION_RE, YOU_RE },
};

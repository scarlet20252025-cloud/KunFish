'use strict';

/**
 * 人格规则分层（S3，2026-12-20）：把 CORE_TEMPER 这类平铺规则按「核心 / 场景 / 风格」三类重排再拼。
 *
 * 背景：旧框架把每条规则都平铺进一段，出一次事故加一条，规则之间没有作用域、也没有优先级。
 * v2 只做三件事（在不推翻原文内容的前提下，先让结构可控）：
 *   1) 分类（core 永远生效 / scene 只在相应场合生效 / quirk 语气与口癖）
 *   2) 去重（完全相同的规则只留一条；带【标题】行的段落整体保留）
 *   3) 带节标题输出，让模型知道哪类规则管哪类场景
 * 默认关闭（features.personaRulesV2），关闭时 persona.js 原样使用 CORE_TEMPER。
 */

const SECTION_TITLES = {
  core: '【永久底色：任何时候都成立】',
  scene: '【场合规则：只在对应场合生效】',
  quirk: '【说话习惯：可随气氛松紧】',
};

const SCENE_RE = /群里|群聊|点名|接话|发言人|主人|私聊|对方问|被问|求助|吵架|争执/;
const QUIRK_RE = /口癖|语气|别用|不要用|别把|别一直|别每句|短句|太长|一长串|颜文字|表情|梗|吐槽|起哄|撒娇|称呼|开头|结尾|重复|别端着|阴阳|处处|每句|动不动/;

/**
 * 把规则条目分三类（纯函数，顺序稳定）：
 * - 带【…】小标题的条目算该段落起点，按标题语义归类（默认 core）
 * - 其他按关键词 → scene / quirk / core
 */
function classifyRule(rule) {
  const s = String(rule == null ? '' : rule).trim();
  if (!s) return null;
  const head = s.match(/^【([^】]+)】/);
  if (head) {
    const t = head[1];
    if (/群|场合|场景|接话/.test(t)) return 'scene';
    if (/说话|幽默|抽象|风格|语气|习惯/.test(t)) return 'quirk';
    return 'core';
  }
  if (SCENE_RE.test(s)) return 'scene';
  if (QUIRK_RE.test(s)) return 'quirk';
  return 'core';
}

/**
 * 分类 + 去重，返回 { core: string[], scene: string[], quirk: string[] }
 * @param {string[]|string} items CORE_TEMPER 数组或已 join 的文本（按行切）
 */
function groupRules(items) {
  const list = Array.isArray(items) ? items : String(items || '').split('\n');
  const out = { core: [], scene: [], quirk: [] };
  const seen = new Set();
  for (const raw of list) {
    const s = String(raw == null ? '' : raw).trim();
    if (!s) continue;
    if (seen.has(s)) continue;
    seen.add(s);
    const kind = classifyRule(s) || 'core';
    out[kind].push(s);
  }
  return out;
}

/**
 * 渲染 v2 规则块。任何异常由调用方兜底回原版字符串。
 * @param {string[]|string} items
 * @returns {string}
 */
function renderRulesV2(items) {
  const g = groupRules(items);
  const parts = [];
  for (const kind of ['core', 'scene', 'quirk']) {
    if (!g[kind].length) continue;
    parts.push(SECTION_TITLES[kind] + '\n' + g[kind].join('\n'));
  }
  return parts.join('\n\n');
}

/** 统计每类条数（供自检/测试/日志） */
function countRules(items) {
  const g = groupRules(items);
  return { core: g.core.length, scene: g.scene.length, quirk: g.quirk.length };
}

module.exports = { classifyRule, groupRules, renderRulesV2, countRules, SECTION_TITLES, SCENE_RE, QUIRK_RE };

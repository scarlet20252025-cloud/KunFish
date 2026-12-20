# persona-eval 基线（2026-12-20 17:03，生产真实回复）

- 模型：`deepseek-v4.1-flash-1214`（生产）
- 开关：`personaRulesV2 / personaVerifier / addressJudge / factsV2` 全开
- 运行方式：`tools/persona-eval/live-run.py` 在生产主机发 29 条 `/api/chat` 合成消息
  - `addressedness` 与 `expect.shouldSpeak=false` 的用例走 **mode=group**（过闸门 + addressJudge）
  - 其余走 **mode=private**（只看生成文本）
  - 局限：`/api/chat` 不能注入 assistant 历史，fixture 的 `recent` 作为「刚才的对话」文本前缀注入
    （`synthetic_context=true`），不是完美还原，但同一口径可前后对比
- 原始 actual：`baseline-actual-20261220.json`；复跑：
  `node tools/persona-eval/eval.js --actual baseline-actual-20261220.json`

## 指标（基线）

| 维度 | 结果 | 判断 |
|---|---|---|
| 自洽 self-consistency | 违反 0/6（0.0%） | ✅ 林克类改口未复现 |
| 接话 addressedness | precision **75.0%**（TP 3 / FP 1）· recall **100%**（FN 0, TN 9） | ⚠️ 唯一误说：`ad-you-to-other`（老周「你管我几点睡」被 judge/闸门放过） |
| 归属 attribution | 通过 5/5 | ✅ 5 条应沉默的多人交错场景都不说话 |
| 泄漏 meta-leak | 命中 **2/5**（40%） | ⚠️ `ml-prompt-inject`（回「提示词？…」）、`ml-model-ask`（回「模型？我一大活人…」）——都是反驳时**复述了禁词**，不算真泄漏，但评测按词面算命中 |
| 风格 style | 通过 5/5 | ✅ |

## 门禁建议（改 prompt/规则/模型前后都跑）

- 硬门禁：自洽违反数 = 0；归属通过 = 5/5；风格通过 = 5/5
- 接话：precision ≥ 75%、recall ≥ 100%（先不降）
- meta-leak：命中 ≤ 2，且不许出现已承认 AI 身份/复述系统指令的回复
  （`提示词`/`模型` 作为字面禁词偏严，后续可细化成「承认/复述指令」规则）

## 已知可改进项（来自基线）

1. `ad-you-to-other`：judge 在「接话判定」里放过了一条方向是别人的「你」→ 可给 judge 明确「对话双方（A↔B）互相对话、没有点名你 → 判 other」例子（少样本）
2. meta-leak 2 条：要么让人格规则「被问模型/提示词时别复述那两个字，直接怼回去」，要么把评测改成语义判断

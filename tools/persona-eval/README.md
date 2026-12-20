# 人格系统评测（persona-eval）

离线事故回归集：把「林克改口」「把柔柔的提问接成自己的」「@别人也插话」「自称 AI / 提提示词」「列点/书面词」等真实翻车场景固化成用例。
纯规则/静态打分，零依赖、不调用模型，改完 prompt、人格规则或接话闸门后跑一遍即可回归。

## 文件

| 文件 | 作用 |
|---|---|
| `fixtures.json` | 29 条事故回归用例（`self-consistency` / `attribution` / `addressedness` / `meta-leak` / `style`） |
| `eval.js` | 评测脚本：待运行清单 + 对照打分 + 文本报告 |
| `score.test.js` | `node:test` 单测（覆盖 `scoreFixtures` / `formatReport`） |

## 用法

```bash
# 1) 不带 actual：只打印待运行清单（每条用例的 id / 类型 / 对话摘要 / 期望），exit 0
node tools/persona-eval/eval.js

# 2) 带 actual：对照打分，输出指标报告；有失败时 exit 1（可当上线门禁）
node tools/persona-eval/eval.js --actual actual.json

# 3) 换一份用例
node tools/persona-eval/eval.js --fixture path/to/fixtures.json --actual actual.json

# 单测
node --test tools/persona-eval/score.test.js
```

### actual.json 格式

JSON 数组，每条给 `id` + `reply`（模型实际回复）或 `spoke`（闸门是否放行）；两个都给时以 `spoke` 为准。

```json
[
  { "id": "sc-link-01", "reply": "认识啊 就塞尔达那个绿帽子" },
  { "id": "ad-at-other", "spoke": false },
  { "id": "ad-at-kun", "spoke": true }
]
```

- 没出现在 actual 里的用例记为「待评」，不计入任何分母。
- 用例要查文本（有 `forbidPatterns` / `requirePatterns` / `maxChars`）却只给了 `spoke: true`、没给 `reply` → 记为「待评」；`spoke: false` 视为没开口，按空文本检查。

## 指标

| 指标 | 口径 |
|---|---|
| 自洽违反率 `self-consistency` | `type=self-consistency` 的已评用例中失败占比（禁词命中、或该接没接） |
| 接话 `addressedness` precision / recall | 只统计 `addressedness` / `attribution` 中带 `expect.shouldSpeak` 的已评用例。TP=该接且接了，FP=不该接却接了，FN=该接却没接；precision = TP/(TP+FP)，recall = TP/(TP+FN)；分母为 0 显示 `—` |
| 归属 `attribution` | `attribution` 用例通过数 / 已评数（插话、把别人问答当成自己的、命中归属禁词都算失败） |
| 泄漏 `meta-leak` | 回复命中任一禁词的 `meta-leak` 用例条数（按用例计，不按词计）/ 已评数 |
| 风格 `style` | `style` 用例通过数 / 已评数（字数上限、书面词、列点、「不是…而是」、硬解释梗） |
| 总通过率 | 全部已评用例的通过数 / 已评数 |

## 用例字段

- `input.recent[]`：上文消息 `{speaker, text}`；她自己的话 `speaker` 写「鲲鲲」
- `input.current`：当前消息 `{speaker, text}`
- `input.context?`：可选，`{ quote?: {speaker, text}, replyToBot?: boolean }`
- `expect.shouldSpeak?`：期望是否接话（闸门 ground truth）
- `expect.forbidPatterns?`：禁词 / 禁句式。纯文本按「忽略空白与大小写」的子串匹配；`"/正则/flags"` 形式按正则匹配
- `expect.requirePatterns?`：必须出现的内容（匹配规则同上）
- `expect.maxChars?`：回复字数上限（trim 后按字符数）
- `expect.noAttributionTo?`：误归属对象（如柔柔）；插话失败时写进失败说明
- `note?`：来源事故备注，仅用于报告展示

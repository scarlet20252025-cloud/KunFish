# 生产分叉快照（2026-12-14）

生产 `D:\whale-girl` 与本地仓库 `src/` 不是同一份代码（生产缺 `memeResolver`、`memeContext` 等新模块，
但有自己独有的逻辑）。这一目录存放**从生产拉回来、准备打补丁或已打补丁的文件**，供 diff 与回滚用。

| 文件 | 说明 |
|---|---|
| `bot-prod-original.js` | 生产 `src/bot.js` 原样（打补丁前） |
| `bot-prod-patched.js` | 打上「群聊闸门」补丁后的版本（`speakingToOthers` / `engaged` / `followup` / `freeChat` / 群里失败静默） |
| `persona-prod.js` | 生产 `src/persona.js`（含 12-11 自洽规则 + 12-14「没叫你别接话」） |
| `bridge-prod-now.py` | 生产 `examples/wechatauto_bridge.py`（心跳锁超时 + 占位符去「对方」+ 引用 null 归一） |
| `llm-from-prod.js` / `logger-prod.js` / `server-prod.js` | 生产对应文件快照（server 含局域网只读放行） |
| `src/`、`examples/` | 生产目录结构下被改过的文件副本 |
| `web-*.prod` | 生产前端快照（advanced / app / logs） |
| `bridge-start-prod.bat` | 生产桥接启动脚本 |
| `shadow_test.py` / `shadow_verify_cfg.py` | 影子加载校验脚本（改完先验，不动线上） |

**规则**：改生产一律「拉原文件 → 最小补丁 → 语法检查 → 备份 → 替换 → 重启 → 验证」；
禁止把本地 `src/bot.js` / `src/persona.js` 整份上传。

**注意**：`bot-prod-patched.js`、`persona-prod.js` 的哈希与线上一致性见
`docs/运行现状-连接与待办-20261214.md` 第 2.6 节；若线上又有新改动，先重新拉一份再 patch。

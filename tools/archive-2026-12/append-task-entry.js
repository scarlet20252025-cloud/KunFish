const fs = require('node:fs');
const p = 'E:/肥鱼不乐园/astrabot-deploy/AstrBot-虚拟伴侣-任务清单.md';
let s = fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, '');
const needle = '\n---\n';
const entry = '\n  27. **微信图片新证据与安全原图补丁（2026-11-10 22:35）** —— 生产 `wxid_o8kbgl7wfjsy12/74` 在 22:16:35–22:16:37 连续记录“本机只有预览图”，微信界面可见不等于 bridge 已拿到图片；当前生产进程仍未加载本地新补丁。已在本地 `examples/wechatauto_bridge.py` 增加安全路径：`full` 缺失时调用 `download_image_original()` 的“查看原图”阶段，并临时把实例 `_save_via_button` 替换为阻断函数，等待 `_h.dat`，绝不触发 Explorer 保存回退；拿不到仍返回诚实占位。更新 `tests/vision.test.js` 后定向回归 **78 tests / 77 pass / 0 fail / 1 skipped**。生产桥接尚未重载，需单独授权后才能让该 Python 补丁生效；Node/bridge 当前未因本补丁重启。\n\n---\n';
if ((s.match(/\n---\n/g) || []).length !== 1) throw new Error('separator count mismatch');
if (s.includes('微信图片新证据与安全原图补丁')) throw new Error('entry already present');
fs.writeFileSync(p, '\uFEFF' + s.replace(needle, entry, 1), 'utf8');
console.log('task entry appended');

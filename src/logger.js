'use strict';

/**
 * 控制台日志：分级配色 + 标签配色 + 微信 ID 脱敏 + 多行完整输出。
 * 文件日志始终写纯文本（不带 ANSI 转义），只有真终端才上色。
 */
const fs = require('node:fs');
const path = require('node:path');
const util = require('node:util');

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40, silent: 99 };

const C = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[90m',
  red: '\x1b[91m',
  green: '\x1b[92m',
  yellow: '\x1b[93m',
  blue: '\x1b[94m',
  magenta: '\x1b[95m',
  cyan: '\x1b[96m',
  white: '\x1b[97m',
};

const LEVEL_STYLE = {
  debug: { label: 'DEBUG', color: C.dim },
  info: { label: 'INFO', color: C.green },
  warn: { label: 'WARN', color: C.yellow },
  error: { label: 'ERROR', color: C.red + C.bold },
};

const TAG_COLORS = {
  wechat: C.cyan,
  reply: C.green,
  master: C.magenta,
  retry: C.yellow,
  config: C.blue,
  bridge: C.blue,
  sticker: C.magenta,
  vision: C.blue,
  web: C.blue,
};

/**
 * 不把用户的微信 ID 写进日志：
 * - `wxid_xxx:` 这种前缀直接去掉（消息正文里常见）；
 * - 正文里剩余的一律打码成 `wxid_***`。
 */
function maskWechatIds(text) {
  return String(text == null ? '' : text)
    .replace(/^\s*wxid_[A-Za-z0-9_-]+:\s*/i, '')
    .replace(/([：:]\s*)wxid_[A-Za-z0-9_-]+:\s*/gi, '$1')
    .replace(/wxid_[A-Za-z0-9_-]+/gi, 'wxid_***');
}

/** 多行内容续行缩进，避免第二行看起来像另一条日志。 */
function indentContinuation(text, width = 4) {
  const pad = ' '.repeat(width);
  return String(text).split('\n').map((line, i) => (i === 0 ? line : pad + line)).join('\n');
}

function splitTag(text) {
  const m = /^\[([A-Za-z0-9_\u4e00-\u9fa5-]+)\]\s*([\s\S]*)$/.exec(text);
  if (!m) return { tag: '', tagLabel: '', body: text };
  return { tag: m[1].toLowerCase(), tagLabel: m[1], body: m[2] };
}

/** `收到 群消息 阿螈：正文` / `回复 鲲鲲 → 阿螈：正文` 里把正文提亮 */
function highlightBody(tag, body) {
  const m = /^((?:收到|回复)[^：]{0,80}：)([\s\S]*)$/.exec(body);
  if (!m) return tag === 'reply' ? C.green + body + C.reset : body;
  const headColor = tag === 'reply' ? C.green : C.cyan;
  const bodyColor = tag === 'reply' ? C.green : C.white;
  return headColor + m[1] + C.reset + bodyColor + m[2] + C.reset;
}

/** 纯函数式格式化，方便测试；color=false 时输出可直接写文件。 */
function formatLine({ lv = 'info', text = '', ts = '', color = false }) {
  const clean = indentContinuation(maskWechatIds(text));
  const { tag, tagLabel, body } = splitTag(clean);
  const level = LEVEL_STYLE[lv] || LEVEL_STYLE.info;
  const label = level.label.padEnd(5);
  const tagPartPlain = tagLabel ? ` [${tagLabel}]` : '';
  if (!color) return `[${ts}] ${label}${tagPartPlain} ${body}`;
  const tagColor = TAG_COLORS[tag] || C.dim;
  const tagPart = tagLabel ? ` ${tagColor}[${tagLabel}]${C.reset}` : '';
  return `${C.dim}[${ts}]${C.reset} ${level.color}${label}${C.reset}${tagPart} ${highlightBody(tag, body)}`;
}

function createLogger({ level = 'info', file = null } = {}) {
  let stream = null;
  if (file) {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      // 常驻服务不轮转会一直长（桥接侧 bridge-hang.log 就堆到过 90MB）。
      // 启动时超过 8MB 先转一份 .1，保留最近一轮，够排查就行。
      try {
        const st = fs.statSync(file);
        if (st.size > 8 * 1024 * 1024) fs.renameSync(file, file + '.1');
      } catch { /* 文件不存在或被占用都不影响继续写 */ }
      stream = fs.createWriteStream(file, { flags: 'a' });
      stream.on('error', () => { stream = null; });
    } catch {
      stream = null;
    }
  }
  const threshold = LEVELS[level] ?? LEVELS.info;
  const useColor = Boolean(process.stdout.isTTY) && !process.env.NO_COLOR;

  function emit(lv, args) {
    if ((LEVELS[lv] ?? 0) < threshold) return;
    const ts = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(new Date());
    const text = args
      .map((a) => (typeof a === 'string' ? a : util.inspect(a, { depth: 3, colors: false, breakLength: 120 })))
      .join(' ');
    const plain = formatLine({ lv, text, ts, color: false });
    if (useColor) process.stdout.write(formatLine({ lv, text, ts, color: true }) + '\n');
    else console.log(plain);
    if (stream) stream.write(plain + '\n');
  }

  return {
    debug: (...a) => emit('debug', a),
    info: (...a) => emit('info', a),
    warn: (...a) => emit('warn', a),
    error: (...a) => emit('error', a),
    level,
    close() {
      if (stream) { stream.end(); stream = null; }
    },
  };
}

module.exports = { createLogger, LEVELS, formatLine, maskWechatIds, indentContinuation };

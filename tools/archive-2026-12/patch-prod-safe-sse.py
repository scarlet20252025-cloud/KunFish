from pathlib import Path
p=Path(r'D:\\whale-girl\\server.js')
s=p.read_text(encoding='utf-8-sig')
if 'const safeText = bubbles.join' in s:
    print('already has safe SSE')
else:
    old="""  if (decision.action === 'command' || decision.canned) {
    const full = decision.text || decision.canned || '';
    for (let i = 0; i < full.length; i += 3) {
      if (closed) return res.end();
      sseSend(res, { type: 'delta', text: full.slice(i, i + 3) });
    }
    const bubbles = bot.finalize(decision, full);
    sseSend(res, { type: 'done', text: full, bubbles, reason: decision.reason, commandType: decision.commandType || '' });
    return res.end();
  }"""
    new="""  if (decision.action === 'command' || decision.canned) {
    const full = decision.text || decision.canned || '';
    const bubbles = bot.finalize(decision, full);
    const safeText = bubbles.join('\\n');
    for (let i = 0; i < safeText.length; i += 3) {
      if (closed) return res.end();
      sseSend(res, { type: 'delta', text: safeText.slice(i, i + 3) });
    }
    sseSend(res, { type: 'done', text: safeText, bubbles, reason: decision.reason, commandType: decision.commandType || '' });
    return res.end();
  }"""
    if old not in s: raise SystemExit('command SSE block not found')
    s=s.replace(old,new,1)
    s=s.replace("      full += piece;\n      sseSend(res, { type: 'delta', text: piece });","      full += piece;",1)
    old2="""  if (failed) {
    const friendly = failed instanceof LlmError ? failed.userMessage : '呜…深海线路打结了，等会儿再来找人家嘛 (｡•́︿•̀｡)';
    logger.error('生成失败：' + (failed.message || failed));
    bot.finalize(decision, friendly, { error: true });
    sseSend(res, { type: 'delta', text: full ? '\\n' + friendly : friendly });
    sseSend(res, { type: 'done', text: (full + (full ? '\\n' : '') + friendly).trim(), bubbles: [friendly], error: true, reason: 'llm_error' });
    return res.end();
  }

  const clean = String(full || '').trim();
  const bubbles = bot.finalize(decision, clean);
  sseSend(res, { type: 'done', text: clean, bubbles, reason: decision.reason, mock: Boolean(decision.mock) });
  res.end();"""
    new2="""  if (failed) {
    const friendly = failed instanceof LlmError ? failed.userMessage : '呜…深海线路打结了，等会儿再来找人家嘛 (｡•́︿•̀｡)';
    logger.error('生成失败：' + (failed.message || failed));
    const bubbles = bot.finalize(decision, friendly, { error: true });
    const safeText = bubbles.join('\\n');
    for (let i = 0; i < safeText.length; i += 3) {
      if (closed) return res.end();
      sseSend(res, { type: 'delta', text: safeText.slice(i, i + 3) });
    }
    sseSend(res, { type: 'done', text: safeText, bubbles, error: true, reason: 'llm_error' });
    return res.end();
  }

  const clean = String(full || '').trim();
  const bubbles = bot.finalize(decision, clean);
  const safeText = bubbles.join('\\n');
  for (let i = 0; i < safeText.length; i += 3) {
    if (closed) return res.end();
    sseSend(res, { type: 'delta', text: safeText.slice(i, i + 3) });
  }
  sseSend(res, { type: 'done', text: safeText, bubbles, reason: decision.reason, mock: Boolean(decision.mock) });
  res.end();"""
    if old2 not in s: raise SystemExit('normal SSE block not found')
    s=s.replace(old2,new2,1)
    p.write_text(s,encoding='utf-8')
    print('patched production safe SSE')

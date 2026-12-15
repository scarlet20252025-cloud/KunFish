from pathlib import Path
p=Path(r'D:\\whale-girl\\src\\bot.js')
s=p.read_text(encoding='utf-8-sig')
if 'function cleanModelReply' in s:
    print('already present')
else:
    marker='/** 群名匹配：忽略大小写/空格，允许「鼠标」匹配「鼠标那个群」这种写法 */'
    if marker not in s: raise SystemExit('marker not found')
    helper=r'''function cleanModelReply(text, context = '') {
  let s = String(text == null ? '' : text).trim();
  s = s.replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/<analysis>[\s\S]*?<\/analysis>/gi, '').trim();
  const draft = /^\s*[（(【\[][^\n]{0,600}(?:这是在演我|这人在逗我|对方在逗|用户在逗|就顺着|别整多|别多说|先判断|回复策略|内部分析|思考过程|决策草稿|不要把这段|应该顺着)[^\n]*[）)】\]]\s*$/;
  if (draft.test(s)) return { text: '我刚才回偏了，你再说一遍', blocked: true };
  return { text: s, blocked: false };
}

'''
    s=s.replace(marker,helper+marker,1)
old="""  finalize(decision, text, { error = false } = {}) {
    text = String(text == null ? '' : text).trim();"""
new="""  finalize(decision, text, { error = false } = {}) {
    const cleanedReply = cleanModelReply(text, (decision && decision.msg && (decision.msg.cleanText || decision.msg.text)) || '');
    text = cleanedReply.text;
    if (cleanedReply.blocked && this.logger) this.logger.warn('拦截模型内部分析草稿，改用安全回退回复');
    text = String(text == null ? '' : text).trim();"""
if old not in s: raise SystemExit('finalize marker not found')
s=s.replace(old,new,1)
oldexp='module.exports = { Bot, extractCommand, COMMAND_HELP };'
if oldexp in s: s=s.replace(oldexp,'module.exports = { Bot, extractCommand, COMMAND_HELP, cleanModelReply };',1)
p.write_text(s,encoding='utf-8')
print('patched production bot reply safety gate')

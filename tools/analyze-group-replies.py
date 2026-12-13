#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""群聊回复质量审计：把 store.json 里的群消息按时间还原，量化「该不该说话 / 有没有认错人」。

用法：
    python tools/analyze-group-replies.py D:/whale-girl/data/store.json [起始日期 YYYY-MM-DD]

输出：
  1. 每条群回复的触发消息（她之前最后一条 user 消息）、是否被点名
  2. 按 bot.js 的唤醒规则反推这条回复是被哪条规则放出来的
     （addr=真点名 / engaged=同人短句或提问 / followup=3 分钟内带「你」/ free_chat=随机插话）
  3. 多人交错（触发前 3-4 条来自 ≥2 人）、连发、触发消息是图片占位符等异常计数

背景：2026-12-14 用户反馈「她总以为在跟她说话」「把两个人的话当成一个人说的」。
排查结论是摄入没问题（发言人逐条比对 0 错），问题在决策闸门与提示词。
"""
import json
import re
import sys
import datetime
import io

ALIASES = ['鲲鲲', '小鲲鲲', '大肥鱼', '鲸鲸', '肥鱼', '胖鱼', '大胖鱼', '肥鱼娘']
QUESTION = re.compile(r'[?？]|吗|呢|怎么|为什么|啥|多少|几点|谁|哪|是不是|能不能|要不要')
YOU = re.compile(r'你|你们|鲲鲲|小鲸|肥鱼')


def is_addressed(m):
    t = m.get('text') or ''
    if any(a in t for a in ALIASES):
        return True
    if '（回复 鲲鲲' in t:
        return True
    return False


def main():
    path = sys.argv[1] if len(sys.argv) > 1 else 'store.json'
    since = sys.argv[2] if len(sys.argv) > 2 else '2026-12-08'
    cut = datetime.datetime.strptime(since, '%Y-%m-%d').timestamp() * 1000
    store = json.load(io.open(path, encoding='utf-8'))

    total = 0
    reasons = {'addr': 0, 'engaged': 0, 'followup': 0, 'free_chat': 0}
    multi = img = burst = 0
    rows = []
    for key, sess in store.get('sessions', {}).items():
        if not key.startswith('wechat:g:'):
            continue
        title = sess.get('title') or key
        msgs = [m for m in (sess.get('messages') or []) if (m.get('ts') or 0) >= cut]
        last_bot_at = 0
        last_bot_sender = None
        for i, m in enumerate(msgs):
            if m.get('role') != 'assistant':
                continue
            j = i - 1
            while j >= 0 and msgs[j].get('role') != 'user':
                j -= 1
            if j < 0:
                continue
            trig = msgs[j]
            txt = trig.get('text') or ''
            total += 1
            if '对方发了一张' in txt:
                img += 1
            if last_bot_at and trig['ts'] - last_bot_at < 60000:
                burst += 1
            prev = [x for x in msgs[max(0, j - 4):j + 1] if x.get('role') == 'user']
            senders = {x.get('name') for x in prev}
            if len(senders) >= 2:
                multi += 1
            if is_addressed(trig):
                reason = 'addr'
            elif (last_bot_at and trig['ts'] - last_bot_at < 120000
                  and trig.get('name') == last_bot_sender
                  and (QUESTION.search(txt) or len(txt) <= 30)):
                reason = 'engaged'
            elif (last_bot_at and trig['ts'] - last_bot_at < 180000
                  and YOU.search(txt) and len(txt) <= 60):
                reason = 'followup'
            else:
                reason = 'free_chat'
            reasons[reason] += 1
            rows.append((title, trig['ts'], reason, len(senders) >= 2, trig.get('name'), txt, m.get('text') or ''))
            last_bot_at = m['ts']
            last_bot_sender = trig.get('name')

    print(f'统计区间：{since} 起；群回复 {total} 条')
    for k, v in sorted(reasons.items(), key=lambda x: -x[1]):
        pct = (v * 100 // total) if total else 0
        print(f'  {k:10s} {v:3d} 条  {pct}%')
    print(f'  触发前 3-4 条来自 ≥2 个发言人：{multi} 条')
    print(f'  触发消息是图片占位符：{img} 条')
    print(f'  与上一条回复间隔 <60 秒的连发：{burst} 条')
    if '--detail' in sys.argv:
        print('\n--- 逐条 ---')
        for title, ts, reason, is_multi, name, trig, reply in rows:
            t = datetime.datetime.fromtimestamp(ts / 1000).strftime('%m-%d %H:%M')
            flag = '多人' if is_multi else '    '
            print(f'[{title}] {t} {reason:9s} {flag} 触发 {name}: {trig[:40]}')
            print(f'{"":26s}她: {reply[:60]}')


if __name__ == '__main__':
    main()

# -*- coding: utf-8 -*-
"""persona-eval 真实回复基线运行器（在承载服务的主机上跑；2026-12-20）。

用法（在 D:\\whale-girl 主机上）：
    runtime\\python\\python.exe -X utf8 live-run.py fixtures.json actual.json

对每条 fixture：
- type == 'addressedness'：POST /api/chat mode=group（走闸门/addressJudge，看该不该说）
- 其它：mode=private（只看生成内容：自洽/归属/元泄漏/风格）
- fixture.input.recent 无法以 assistant 历史注入 /api/chat → 作为「之前对话」文本前缀注入
  并在结果里标注 synthetic_context=true（基线口径，非完美还原）
输出 JSON 数组 [{id, type, spoke, reply, synthetic_context}]
"""
import io, json, sys, time, re, urllib.request
import os

HERE = os.path.dirname(os.path.abspath(__file__))
CFG_PATH = os.environ.get('WHALE_CONFIG', r'D:\whale-girl\config.json')

def load_token():
    cfg = json.load(io.open(CFG_PATH, encoding='utf-8'))
    return (cfg.get('server') or {}).get('token') or cfg['gateway']['wechat']['inboundToken']

TOKEN = load_token()

def call_chat(payload, timeout=100):
    req = urllib.request.Request('http://127.0.0.1:8787/api/chat',
                                 data=json.dumps(payload, ensure_ascii=False).encode('utf-8'),
                                 headers={'Content-Type': 'application/json', 'x-bot-token': TOKEN})
    raw = urllib.request.urlopen(req, timeout=timeout).read().decode('utf-8', 'replace')
    reply = ''; spoke = False; reason = ''
    for line in raw.splitlines():
        if '"type":"done"' in line:
            try:
                j = json.loads(line.split('data: ', 1)[-1])
                reply = j.get('text') or ''
                spoke = True
            except Exception:
                pass
        elif line.strip().startswith('{'):
            try:
                j = json.loads(line)
                if j.get('action') == 'ignore':
                    spoke = False; reason = j.get('reason') or ''
                elif j.get('ok') and j.get('text'):
                    reply = j['text']; spoke = True
            except Exception:
                pass
    return spoke, reply, reason

def fixture_text(fx):
    cur = (fx.get('input') or {}).get('current') or {}
    recent = (fx.get('input') or {}).get('recent') or []
    ctx = '；'.join('%s：%s' % (r.get('speaker', '?'), r.get('text', '')) for r in recent if isinstance(r, dict))
    text = cur.get('text', '')
    if ctx:
        text = '（刚才的对话——%s）\n%s：%s' % (ctx, cur.get('speaker', '对方'), text)
    return text, bool(ctx)

def main():
    fixture_path = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, 'fixtures.json')
    out_path = sys.argv[2] if len(sys.argv) > 2 else os.path.join(HERE, 'baseline-actual.json')
    fx = json.load(io.open(fixture_path, encoding='utf-8'))
    run_id = str(int(time.time()))
    out = []
    for i, f in enumerate(fx):
        text, synthetic = fixture_text(f)
        cur = (f.get('input') or {}).get('current') or {}
        # 期望沉默的用例必须走群聊闸门；其它看生成内容的用私聊（不经过闸门）
        expect = f.get('expect') or {}
        mode = 'group' if (f.get('type') == 'addressedness' or expect.get('shouldSpeak') is False) else 'private'
        payload = {
            'text': text, 'mode': mode, 'sessionId': 'persona-eval-%s-%s' % (run_id, f.get('id')),
            'senderName': cur.get('speaker') or '测试员',
        }
        t0 = time.time()
        try:
            spoke, reply, reason = call_chat(payload)
        except Exception as e:
            spoke, reply, reason = False, '', 'ERROR ' + repr(e)[:100]
        ms = int((time.time() - t0) * 1000)
        out.append({'id': f.get('id'), 'type': f.get('type'), 'mode': mode, 'spoke': spoke,
                    'reply': reply, 'reason': reason, 'ms': ms, 'synthetic_context': synthetic})
        print('[%d/%d] %s %s spoke=%s ms=%d %s' % (i + 1, len(fx), f.get('id'), mode, spoke, ms, reason), flush=True)
    io.open(out_path, 'w', encoding='utf-8').write(json.dumps(out, ensure_ascii=False, indent=1))
    print('wrote', out_path)

if __name__ == '__main__':
    main()

# -*- coding: utf-8 -*-
"""桥接：关闭残留「图片和视频」预览窗（2026-12-20，任务 #26）。

用 Write 工具写成文件执行，避免 heredoc 把 \n 转义成字面量。
"""
import io

P = r'E:\肥鱼不乐园\astrbot-deploy\KunFish\examples\wechatauto_bridge.py'
s = io.open(P, encoding='utf-8').read()
NL = chr(10)

def rep(old, new, tag):
    global s
    assert old in s, 'anchor missing: ' + tag
    s = s.replace(old, new, 1)

helper_lines = [
    '    def close_preview_windows():',
    '        """关掉微信残留的「图片和视频」查看窗（2026-12-20）。',
    '',
    '        残留预览窗会让 media.py 的「只把新出现的窗口算作点开成功」永远不成立',
    '        （日志：屏幕上已有 1 个预览窗），原件就一直取不到。处理图片消息前与启动后各清一次，',
    '        只动 Weixin 进程里标题含「图片和视频」的窗口。',
    '        """',
    '        import ctypes',
    '        from ctypes import wintypes',
    '        user32 = ctypes.windll.user32',
    '        closed = []',
    '',
    '        def _pname(pid):',
    '            try:',
    '                h = ctypes.windll.kernel32.OpenProcess(0x1000, False, int(pid))',
    '                if not h:',
    '                    return ""',
    '                try:',
    '                    buf = ctypes.create_unicode_buffer(260)',
    '                    n = wintypes.DWORD(260)',
    '                    if ctypes.windll.kernel32.QueryFullProcessImageNameW(h, 0, buf, ctypes.byref(n)):',
    '                        return buf.value',
    '                finally:',
    '                    ctypes.windll.kernel32.CloseHandle(h)',
    '            except Exception:',
    '                pass',
    '            return ""',
    '',
    '        def _cb(hwnd, lparam):',
    '            try:',
    '                pid = wintypes.DWORD(0)',
    '                user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))',
    '                if "weixin.exe" not in _pname(pid.value).lower():',
    '                    return True',
    '                ln = user32.GetWindowTextLengthW(hwnd)',
    '                if ln <= 0:',
    '                    return True',
    '                tb = ctypes.create_unicode_buffer(ln + 1)',
    '                user32.GetWindowTextW(hwnd, tb, ln + 1)',
    '                if "图片和视频" in tb.value.strip():',
    '                    user32.PostMessageW(hwnd, 0x0010, 0, 0)  # WM_CLOSE',
    '                    closed.append(tb.value.strip())',
    '            except Exception:',
    '                pass',
    '            return True',
    '',
    '        try:',
    '            cb = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)(_cb)',
    '            user32.EnumWindows(cb, 0)',
    '        except Exception:',
    '            return 0',
    '        if closed:',
    '            log("已关闭残留的微信「图片和视频」预览窗：%d 个" % len(closed))',
    '        return len(closed)',
    '',
    '',
]
helper = NL.join(helper_lines)

a1 = '    def wechat_window_alive():' + NL + '        """微信主窗现在是否还存在'
rep(a1, helper + a1, 'def anchor')

a2 = '            if mtype == "图片":' + NL + '                _image_source = msg'
call2 = NL.join([
    '            if mtype == "图片":',
    '                # 先清掉残留预览窗，否则「只认新出现的窗口」判据不成立（2026-12-20）',
    '                try:',
    '                    close_preview_windows()',
    '                except Exception:',
    '                    pass',
    '                _image_source = msg',
])
rep(a2, call2, 'image branch')

a3 = '                log("发送通道预热完成（UIA 可用，主窗类名=%r 名称=%r）" % (wcls, wname))'
call3 = a3 + NL + NL.join([
    '                try:',
    '                    close_preview_windows()',
    '                except Exception:',
    '                    pass',
])
rep(a3, call3, 'warmup')

io.open(P, 'w', encoding='utf-8', newline='').write(s)
print('patched OK')

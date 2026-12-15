from pathlib import Path
p=Path(r'D:\\whale-girl\\examples\\wechatauto_bridge.py')
s=p.read_text(encoding='utf-8-sig')
old='''                img = Image.open(_io.BytesIO(raw))
                img.load()
                w, h = img.size
                log("图片载荷：msg_id=%s bytes=%d mime=%s size=%dx%d" % (_image_tag, len(raw), mime, w, h))'''
new='''                img = Image.open(_io.BytesIO(raw))
                img.load()
                w, h = img.size
                _rgb = img.convert("RGB")
                _extrema = _rgb.getextrema()
                _has_visible_pixels = any((hi - lo) > 12 or lo < 235 for lo, hi in _extrema)
                log("图片载荷：msg_id=%s bytes=%d mime=%s size=%dx%d visible=%s" % (_image_tag, len(raw), mime, w, h, _has_visible_pixels))'''
if old not in s: raise SystemExit('pixel log anchor missing')
s=s.replace(old,new,1)
old2='''                        if token:
                            _vision_headers["x-bot-token"] = token
                        log("图片视觉请求：msg_id=%s part=%d/%d bytes=%d mime=%s prompt_chars=%d" % (_image_tag, idx + 1, len(parts), len(part), mime, len(prompt)))'''
new2=r'''                        if token:
                            _vision_headers["x-bot-token"] = token
                        if _attempt == 2 and '_has_visible_pixels' in locals() and _has_visible_pixels:
                            prompt = "上一次把这张图误判成纯白。请重新检查像素和颜色：只要看到任何非白色区域、边框、文字、图标或界面，就必须描述实际颜色、位置和内容；不要再写纯白、空白或白纸。看不清的地方写模糊。"
                        log("图片视觉请求：msg_id=%s part=%d/%d bytes=%d mime=%s prompt_chars=%d attempt=%d" % (_image_tag, idx + 1, len(parts), len(part), mime, len(prompt), _attempt))'''
if old2 not in s: raise SystemExit('vision request anchor missing')
s=s.replace(old2,new2,1)
old3='''                        piece = str(data.get("text") or "").strip()
                        if piece:
                            break'''
new3=r'''                        piece = str(data.get("text") or "").strip()
                        if (piece and _attempt == 1 and '_has_visible_pixels' in locals() and _has_visible_pixels
                                and re.search(r"纯白|空白|白纸|没有任何可见|没有内容", piece)):
                            log("图片视觉疑似误判空白：msg_id=%s，准备纠偏重试" % _image_tag)
                            continue
                        if piece:
                            break'''
if old3 not in s: raise SystemExit('piece anchor missing')
s=s.replace(old3,new3,1)
p.write_text(s,encoding='utf-8')
print('patched production image misclassification retry')

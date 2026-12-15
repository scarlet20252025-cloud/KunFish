# -*- coding: utf-8 -*-
import importlib.util
import sys
from importlib.machinery import SourceFileLoader

NEW = r"D:\whale-girl\examples\wechatauto_bridge.py.new"
sys.path.insert(0, r"D:\whale-girl\examples")
loader = SourceFileLoader("bridge_shadow", NEW)
spec = importlib.util.spec_from_loader("bridge_shadow", loader)
mod = importlib.util.module_from_spec(spec)
loader.exec_module(mod)
print("AUTO_PLAY_VIDEO =", mod.AUTO_PLAY_VIDEO)
print("DIRECT_IMAGE_ENABLED =", mod.DIRECT_IMAGE_ENABLED)
print("DIRECT_IMAGE_MAX_SIDE =", mod.DIRECT_IMAGE_MAX_SIDE)
print("DUP_REPLY_WINDOW =", mod.DUP_REPLY_WINDOW)

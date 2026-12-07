"""全局快捷键（Windows RegisterHotKey）：在任何窗口都能触发“记想法”。

首选的组合被别的程序占用时，自动换成备选里第一个可用的；设置里可以随时改，立即生效。
"""
import ctypes
import sys
import threading

SUPPORTED = sys.platform == "win32"
if SUPPORTED:
    from ctypes import wintypes

WM_HOTKEY, WM_APP = 0x0312, 0x8000
MODS = {"Ctrl": 0x0002, "Alt": 0x0001, "Shift": 0x0004, "Win": 0x0008}
NOREPEAT = 0x4000
CHOICES = ["Ctrl+Alt+Space", "Ctrl+Alt+N", "Ctrl+Shift+Space", "Alt+Shift+N", "Ctrl+Alt+J", "F9"] if SUPPORTED else []
VKS = {"Space": 0x20, **{f"F{i}": 0x6F + i for i in range(1, 13)}}

state = {"label": "", "ok": None, "error": "", "wanted": ""}
_thread = {"id": None, "want": None}


def _parse(label):
    *mods, key = label.split("+")
    vk = VKS.get(key) or (ord(key.upper()) if len(key) == 1 else None)
    if vk is None or any(m not in MODS for m in mods):
        raise ValueError(f"不认识的快捷键：{label}")
    return sum(MODS[m] for m in mods) | NOREPEAT, vk


def _register(user32, wanted):
    """先试想要的，不行就试备选。返回实际用上的组合或 None。"""
    user32.UnregisterHotKey(None, 1)
    for label in [wanted] + [c for c in CHOICES if c != wanted]:
        mods, vk = _parse(label)
        if user32.RegisterHotKey(None, 1, mods, vk):
            return label
    return None


def _apply(user32, wanted):
    got = _register(user32, wanted)
    state["wanted"] = wanted
    if got is None:
        state.update(label=wanted, ok=False, error="几个常用组合都被别的程序占用了")
    elif got != wanted:
        state.update(label=got, ok=True, error=f"{wanted} 被别的程序占用，已改用 {got}")
    else:
        state.update(label=got, ok=True, error="")


def start(callback, wanted="Ctrl+Alt+Space"):
    if not SUPPORTED:
        state.update(label="", ok=False, wanted=wanted, error="macOS 版暂时没有全局快捷键，可以在「想法」页点按钮开始记")
        return
    def loop():
        user32 = ctypes.windll.user32
        _thread["id"] = ctypes.windll.kernel32.GetCurrentThreadId()
        _apply(user32, wanted)
        msg = wintypes.MSG()
        while user32.GetMessageW(ctypes.byref(msg), None, 0, 0) != 0:
            if msg.message == WM_HOTKEY:
                try:
                    callback()
                except Exception:  # noqa: BLE001
                    import traceback
                    traceback.print_exc()
            elif msg.message == WM_APP + 1 and _thread["want"]:
                _apply(user32, _thread["want"])
                _thread["want"] = None
        user32.UnregisterHotKey(None, 1)

    threading.Thread(target=loop, daemon=True, name="hotkey").start()


def change(label, timeout=2.0):
    """换快捷键（在快捷键线程里重新注册），返回最新状态。"""
    if not SUPPORTED:
        raise RuntimeError("macOS 版暂时没有全局快捷键")
    _parse(label)
    if not _thread["id"]:
        raise RuntimeError("快捷键还没启动")
    _thread["want"] = label
    ctypes.windll.user32.PostThreadMessageW(_thread["id"], WM_APP + 1, 0, 0)
    import time
    t = time.time()
    while _thread["want"] and time.time() - t < timeout:
        time.sleep(0.02)
    return dict(state)

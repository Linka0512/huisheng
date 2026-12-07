"""和操作系统打交道的小工具：Windows 和 macOS 各走各的。"""
import subprocess
import sys
import threading
from pathlib import Path

IS_WIN = sys.platform == "win32"
IS_MAC = sys.platform == "darwin"
NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)     # Windows 上不弹黑框；其他系统是 0


def open_path(p):
    """用系统默认程序打开文件或文件夹。"""
    if IS_WIN:
        import os
        os.startfile(str(p))  # noqa: S606
    elif IS_MAC:
        subprocess.Popen(["open", str(p)])
    else:
        subprocess.Popen(["xdg-open", str(p)])


def reveal(p):
    """在资源管理器 / 访达里打开所在文件夹并选中它。"""
    if IS_WIN:
        subprocess.Popen(["explorer", "/select,", str(p)])
    elif IS_MAC:
        subprocess.Popen(["open", "-R", str(p)])
    else:
        subprocess.Popen(["xdg-open", str(Path(p).parent)])


def beep(freqs):
    """录想法开始 / 结束的提示音。"""
    def run():
        try:
            if IS_WIN:
                import winsound
                for f in freqs:
                    winsound.Beep(f, 110)
            elif IS_MAC:
                sound = "Tink" if freqs and freqs[-1] >= freqs[0] else "Pop"
                subprocess.run(["afplay", f"/System/Library/Sounds/{sound}.aiff"], timeout=5)
        except Exception:  # noqa: BLE001
            pass
    threading.Thread(target=run, daemon=True).start()


def chime():
    """日程提醒的提示音。"""
    try:
        if IS_WIN:
            import winsound
            winsound.MessageBeep(0x40)
        elif IS_MAC:
            subprocess.Popen(["afplay", "/System/Library/Sounds/Glass.aiff"])
    except Exception:  # noqa: BLE001
        pass


def alert(title, text):
    """启动失败时弹个框（没有控制台时只能这样告诉用户）。"""
    try:
        if IS_WIN:
            import ctypes
            ctypes.windll.user32.MessageBoxW(None, text, title, 0x10)
        elif IS_MAC:
            esc = text.replace("\\", "\\\\").replace('"', '\\"')
            subprocess.run(["osascript", "-e", f'display alert "{title}" message "{esc}" as critical'], timeout=600)
    except Exception:  # noqa: BLE001
        pass


def venv_python():
    """当前环境里带控制台的 python（Windows 上把 pythonw 换成 python）。"""
    exe = Path(sys.executable)
    if IS_WIN and exe.name.lower() == "pythonw.exe":
        exe = exe.with_name("python.exe")
    return str(exe)

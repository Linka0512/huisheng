"""会声 启动入口：本地服务 + 桌面窗口（pywebview）。

python main.py            打开桌面窗口
python main.py --browser  用浏览器打开（窗口组件不可用时的备选）
"""
import sys
from pathlib import Path

# A windowless console is inherited by command-line helpers such as FunASR's
# ffmpeg probe. With pythonw alone Windows can open a new console for each probe.
if __name__ == "__main__" and sys.platform == "win32" and Path(sys.executable).name.lower() == "pythonw.exe":
    import subprocess
    from config import LOG_DIR

    LOG_DIR.mkdir(parents=True, exist_ok=True)
    with (LOG_DIR / "app.log").open("a", encoding="utf-8") as log:
        subprocess.Popen([str(Path(sys.executable).with_name("python.exe")), "-X", "utf8", "-u", *sys.argv],
                         stdin=subprocess.DEVNULL, stdout=log, stderr=log,
                         creationflags=subprocess.CREATE_NO_WINDOW)
    sys.exit(0)

# 双击启动时用 pythonw，没有控制台：sys.stdout/stderr 是 None，
# 模型加载的进度条、日志一写就会让程序直接退出。必须在导入其他模块前接到日志文件上。
import config  # noqa: E402  只有路径，不会输出东西；顺便把旧数据挪进 data 文件夹
_LOG_DIR = config.LOG_DIR
if sys.stdout is None or sys.stderr is None:
    _LOG_DIR.mkdir(exist_ok=True)
    _log = open(_LOG_DIR / "app.log", "a", encoding="utf-8", buffering=1)
    sys.stdout = sys.stdout or _log
    sys.stderr = sys.stderr or _log

import socket  # noqa: E402
import threading  # noqa: E402
import time  # noqa: E402
import traceback  # noqa: E402
import urllib.request  # noqa: E402
import webbrowser  # noqa: E402

import uvicorn  # noqa: E402

import server  # noqa: E402


def free_port():
    for port in (41730, 41731, 41732, 0):
        try:
            with socket.socket() as s:
                s.bind(("127.0.0.1", port))
                return s.getsockname()[1]
        except OSError:
            continue
    raise RuntimeError("找不到可用端口")


LOGIN_BAR = """(function(){if(document.getElementById('hs-login-bar'))return;
var b=document.createElement('div');b.id='hs-login-bar';
b.style.cssText='position:fixed;z-index:2147483647;right:16px;bottom:16px;display:flex;gap:10px;align-items:center;padding:10px 14px;border-radius:12px;background:#161614;color:#EDEAE3;font:13px/1.4 "Microsoft YaHei",sans-serif;box-shadow:0 8px 30px rgba(0,0,0,.35)';
b.innerHTML='<span id="hs-login-text">登录好以后点右边，会声会记住登录状态</span><button style="all:unset;cursor:pointer;background:#EDEAE3;color:#0F0F0D;padding:6px 12px;border-radius:8px;font-weight:600">登录好了</button>';
b.querySelector('button').onclick=function(){document.getElementById('hs-login-text').textContent='正在保存…';window.pywebview.api.done();};
document.body.appendChild(b);})();"""


class LoginApi:
    def __init__(self, site):
        self._site = site

    def done(self):
        threading.Thread(target=LOGINS.finish, args=(self._site,), daemon=True).start()


class Logins:
    """在会声里打开网站登录窗口；检测到已登录就保存 cookies（给 yt-dlp 下载用）并关掉窗口。"""

    def __init__(self):
        self.windows = {}

    def open(self, site):
        import webview
        import video
        if site in self.windows:
            try:
                self.windows[site].show()
                return
            except Exception:  # noqa: BLE001
                self.windows.pop(site, None)
        s = video.SITES[site]
        w = webview.create_window(f"登录 {s['name']} · 会声", s["login"], js_api=LoginApi(site), width=1100, height=820)
        self.windows[site] = w
        w.events.loaded += lambda: self._bar(w)
        w.events.closed += lambda: self.windows.pop(site, None)
        threading.Thread(target=self._watch, args=(site, w), daemon=True).start()

    def _bar(self, w):
        try:
            w.evaluate_js(LOGIN_BAR)
        except Exception:  # noqa: BLE001
            pass

    def _logged_in(self, site, cookies):
        import video
        names = {m.key for c in cookies for m in c.values()}
        return any(n in names for n in video.SITES[site]["auth_cookie"])

    def _watch(self, site, w):
        import video
        time.sleep(4)
        while self.windows.get(site) is w:
            try:
                url = w.get_current_url() or ""
                if any(x in url for x in (video.SITES[site]["home"].split("//")[1].split("/")[0],)) or site == "bilibili":
                    cookies = w.get_cookies()
                    if self._logged_in(site, cookies):
                        self.finish(site)
                        return
            except Exception:  # noqa: BLE001
                pass
            time.sleep(3)

    def finish(self, site):
        import video
        w = self.windows.get(site)
        if not w:
            return False
        try:
            home = video.SITES[site]["home"]
            if not (w.get_current_url() or "").startswith(home):
                w.load_url(home)          # 回到网站首页再读 cookies（读的是当前网址能用的 cookies）
                time.sleep(4)
            ok = server.login_finished(site, w.get_cookies())
        except Exception:  # noqa: BLE001
            traceback.print_exc()
            ok = False
        if ok:
            self.windows.pop(site, None)
            try:
                w.destroy()
            except Exception:  # noqa: BLE001
                pass
        else:
            try:
                w.evaluate_js("var t=document.getElementById('hs-login-text');if(t)t.textContent='还没检测到登录，请先完成登录再点';")
            except Exception:  # noqa: BLE001
                pass
        return ok


LOGINS = Logins()


def main():
    port = free_port()
    url = f"http://127.0.0.1:{port}/"
    srv = uvicorn.Server(uvicorn.Config(server.app, host="127.0.0.1", port=port, log_level="warning"))
    threading.Thread(target=srv.run, daemon=True).start()
    for _ in range(100):
        try:
            urllib.request.urlopen(url + "api/state", timeout=1)
            break
        except Exception:  # noqa: BLE001
            time.sleep(0.1)

    try:
        if "--browser" in sys.argv:
            raise RuntimeError("browser mode")
        import webview
        server.login_hook = {"open": LOGINS.open, "done": LOGINS.finish}
        window = webview.create_window("会声", url, width=1280, height=800, min_size=(480, 420),
                                       resizable=True, background_color="#0F0F0D")
        server.vault.pick_folder = lambda: (window.create_file_dialog(webview.FileDialog.FOLDER) or [""])[0]
        webview.start()
    except Exception as e:  # noqa: BLE001
        print(f"使用浏览器打开（{e}）：{url}")
        webbrowser.open(url)
        try:
            while True:
                time.sleep(1)
        except KeyboardInterrupt:
            pass
    finally:
        # 关窗时若仍在录音：保存录音并完成实时转写，下次启动可在会议里“重新整理”
        if server.rec:
            s = server.stop_recording()
            if s and s.live:
                s.live.close()


if __name__ == "__main__":
    try:
        main()
    except Exception:  # noqa: BLE001
        traceback.print_exc()
        import sysutil
        sysutil.alert("会声", f"会声启动失败：\n\n{traceback.format_exc()[-1500:]}\n\n详细日志：{_LOG_DIR / 'app.log'}")

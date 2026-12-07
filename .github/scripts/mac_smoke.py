"""macOS 构建自检（GitHub Actions 的 Apple 芯片机器上跑）：
导入所有模块 → 列录音设备 → 用系统语音合成一句中文 → 走完整的会后精校 → 检查认出的文字 → 起服务看模型就绪。"""
import json
import os
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

BASE = Path(__file__).resolve().parents[2]
APP = BASE / "app"
DATA = Path(os.environ["HUISHENG_DATA"])
PY = sys.executable
sys.path.insert(0, str(APP))


def step(m):
    print(f"\n=== {m}", flush=True)


step("导入模块")
import importlib  # noqa: E402
for m in ["config", "sysutil", "audio_capture", "hotkey", "screen", "llm", "export", "server", "video", "notes",
          "minutes", "proofread", "translate", "mobile", "calendar_store", "offline", "models"]:
    importlib.import_module(m)
    print("ok", m)
import audio_capture, hotkey, screen, server  # noqa: E401,E402
print("devices:", audio_capture.list_devices())
assert screen.monitors() == [] and hotkey.CHOICES == []
assert server.state["platform"] == "darwin"

step("合成测试语音")
text = "大家好，今天我们讨论项目的进度和下周的计划。"
voices = subprocess.run(["say", "-v", "?"], capture_output=True, text=True).stdout
cands = [v.split()[0] for v in voices.splitlines() if "zh_CN" in v or "zh_TW" in v]
print("中文语音：", cands)
import soundfile as sf  # noqa: E402
raw = DATA / "say.wav"
voice = None
for v in cands:     # 有的语音没下载，只会生成几毫秒的空白
    subprocess.run(["say", "-v", v, "--file-format=WAVE", "--data-format=LEI16@16000", "-o", str(raw), text], check=False)
    if raw.exists() and sf.info(str(raw)).duration > 1.5:
        voice = v
        break
assert voice, "没有能用的中文语音"
print("voice:", voice, f"{sf.info(str(raw)).duration:.1f} 秒")
wav = DATA / "say.m4a"        # 转成 m4a，顺便测一下导入手机录音（走 ffmpeg）的路径
subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(raw), "-c:a", "aac", str(wav)], check=True)

step("会后精校（子进程，和正式使用一样）")
mdir = DATA / "recordings" / "smoke"
mdir.mkdir(parents=True, exist_ok=True)
t = time.time()
r = subprocess.run([PY, str(APP / "offline_worker.py"), str(wav), str(mdir), "1", "zh"],
                   capture_output=True, text=True, encoding="utf-8")
for line in r.stdout.splitlines():
    print(line[:1500])
err = [ln for ln in r.stderr.splitlines() if not ln.lstrip().startswith("- funasr")]
print(chr(10).join(err[-60:]))
assert r.returncode == 0, "精校失败"
res = json.loads((mdir / "result.json").read_text(encoding="utf-8"))
got = "".join(s["text"] for s in res["sentences"])
print(f"认出：{got}（{time.time() - t:.0f} 秒）")
import difflib  # noqa: E402
strip = lambda x: "".join(c for c in x if c.isalnum())  # noqa: E731
ratio = difflib.SequenceMatcher(None, strip(text), strip(got)).ratio()
print(f"相似度 {ratio:.2f}")
assert ratio > 0.7, "识别结果和原文差太多"
assert (mdir / "transcript.md").exists()

step("启动服务")
srv = subprocess.Popen([PY, "-c", "import uvicorn,server;uvicorn.run(server.app,host='127.0.0.1',port=41799,log_level='warning')"],
                       cwd=str(APP))
try:
    st = {}
    for _ in range(1200):            # 第一次要下载实时识别模型，GitHub 到 ModelScope 的网速有时很慢
        time.sleep(3)
        try:
            st = json.load(urllib.request.urlopen("http://127.0.0.1:41799/api/state", timeout=3))
        except OSError:
            continue
        if st.get("models") in ("ready", "error"):
            break
    print({k: st.get(k) for k in ("models", "error", "device", "version", "platform")})
    assert st.get("models") == "ready", "模型没有就绪"
    html = urllib.request.urlopen("http://127.0.0.1:41799/", timeout=5).read()
    assert b"<html" in html.lower()
    print("devices api:", urllib.request.urlopen("http://127.0.0.1:41799/api/devices", timeout=10).read()[:300])
finally:
    srv.terminate()
print("\n全部通过")

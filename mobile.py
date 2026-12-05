"""手机传录音：在局域网开一个只有“上传”功能的小网页，手机扫码就能把录音传到电脑。

- 默认关闭；打开后只暴露上传页和上传接口，会议数据不会对局域网开放
- 链接里带随机密钥，可以随时换
"""
import base64
import io
import shutil
import socket
import tempfile
import threading
from pathlib import Path

import uvicorn
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import HTMLResponse

PORT = 41740
ACCEPT = ".m4a,.mp3,.wav,.aac,.amr,.silk,.slk,.opus,.ogg,.oga,.caf,.3gp,.webm,.flac,.wma,.mp4,.mov,.mkv,audio/*,video/*"

_srv = {"server": None, "thread": None, "token": None, "handler": None}


def lan_ip():
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("10.255.255.255", 1))           # 不会真的发包，只是让系统选出局域网网卡
        return s.getsockname()[0]
    except OSError:
        return "127.0.0.1"
    finally:
        s.close()


def url(token):
    return f"http://{lan_ip()}:{PORT}/m/{token}"


def qr_data_url(text):
    import qrcode
    img = qrcode.make(text, box_size=8, border=2)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode()


app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)


def _check(token):
    if not _srv["token"] or token != _srv["token"]:
        raise HTTPException(404, "链接已失效，请在电脑上重新扫码")


@app.get("/m/{token}", response_class=HTMLResponse)
def page(token: str):
    _check(token)
    return PAGE.replace("__ACCEPT__", ACCEPT)


@app.post("/m/{token}/upload")
def upload(token: str, files: list[UploadFile] = File(...), target: str = Form("meeting")):
    _check(token)
    if target not in ("meeting", "note"):
        raise HTTPException(400, "不支持的类型")
    out = []
    for f in files:
        suffix = Path(f.filename or "").suffix.lower() or ".bin"
        tmp = Path(tempfile.mkdtemp()) / f"upload{suffix}"
        with open(tmp, "wb") as fh:
            shutil.copyfileobj(f.file, fh)
        try:
            out.append(_srv["handler"](target, f.filename or "手机录音", tmp))
        finally:
            shutil.rmtree(tmp.parent, ignore_errors=True)
    return {"ok": True, "items": out}


def start(token, handler):
    if _srv["server"]:
        _srv["token"] = token
        return
    _srv.update(token=token, handler=handler)
    server = uvicorn.Server(uvicorn.Config(app, host="0.0.0.0", port=PORT, log_level="warning"))
    t = threading.Thread(target=server.run, daemon=True, name="mobile")
    _srv.update(server=server, thread=t)
    t.start()


def stop():
    s = _srv.get("server")
    if s:
        s.should_exit = True
    _srv.update(server=None, thread=None, token=None)


def running():
    return bool(_srv["server"])


PAGE = r"""<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>传录音到会声</title>
<style>
:root{--bg:#0F0F0D;--panel:#161614;--panel2:#1D1D1A;--line:rgba(237,234,227,.075);--line2:rgba(237,234,227,.14);
--fg:#EDEAE3;--fg2:rgba(237,234,227,.68);--fg3:rgba(237,234,227,.44);--mint:#7FE0B5;--red:#F0605D}
*{box-sizing:border-box;margin:0;padding:0}
body{background:var(--bg);color:var(--fg);font:15px/1.6 -apple-system,"PingFang SC","Microsoft YaHei",sans-serif;padding:24px 18px calc(24px + env(safe-area-inset-bottom))}
h1{font-size:22px;font-weight:500}
.sub{color:var(--fg3);font-size:13px;margin:4px 0 20px}
.seg{display:flex;padding:3px;border-radius:12px;background:var(--panel2);border:1px solid var(--line);margin-bottom:14px}
.seg button{flex:1;height:40px;border:0;border-radius:9px;background:none;color:var(--fg3);font-size:15px}
.seg button.on{background:var(--panel);color:var(--fg)}
.pick{display:block;width:100%;height:56px;border:0;border-radius:14px;background:var(--fg);color:var(--bg);font-size:17px;font-weight:600}
.list{margin-top:18px}
.item{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:12px 14px;margin-bottom:8px}
.item .n{font-size:14px;word-break:break-all}
.item .s{font-size:12.5px;color:var(--fg3);margin-top:2px}
.item .s.ok{color:var(--mint)}.item .s.bad{color:var(--red)}
.bar{height:4px;border-radius:2px;background:var(--panel2);margin-top:8px;overflow:hidden}
.bar b{display:block;height:100%;background:var(--mint);width:0}
.how{margin-top:26px;color:var(--fg3);font-size:13px}
.how h2{font-size:14px;color:var(--fg2);font-weight:500;margin:14px 0 4px}
.how li{margin:3px 0 3px 18px}
</style></head><body>
<h1>传录音到会声</h1>
<div class="sub">文件会传到电脑上，自动转文字</div>
<div class="seg"><button data-t="meeting" class="on">会议录音</button><button data-t="note">一条想法</button></div>
<button class="pick" id="pick">选择录音文件</button>
<input type="file" id="f" multiple accept="__ACCEPT__" hidden>
<div class="list" id="list"></div>
<div class="how">
  <h2>iPhone 语音备忘录</h2><ol><li>打开录音 → 右上角「…」→「存储到文件」</li><li>回到这里点「选择录音文件」→「浏览」里找到它</li></ol>
  <h2>安卓录音机</h2><ol><li>直接点「选择录音文件」，在录音文件夹里选</li></ol>
  <h2>微信 / 飞书</h2><ol><li>对方发来的是<b>音频文件</b>的话：先保存到手机，再在这里选</li><li>聊天里的<b>语音条</b>，微信不让导出成文件，没办法直接传</li></ol>
</div>
<script>
let target = "meeting";
document.querySelectorAll(".seg button").forEach(b => b.onclick = () => {
  target = b.dataset.t; document.querySelectorAll(".seg button").forEach(x => x.classList.toggle("on", x === b));
});
document.getElementById("pick").onclick = () => document.getElementById("f").click();
document.getElementById("f").onchange = e => { [...e.target.files].forEach(send); e.target.value = ""; };
function send(file) {
  const row = document.createElement("div"); row.className = "item";
  row.innerHTML = `<div class="n"></div><div class="s">上传中…</div><div class="bar"><b></b></div>`;
  row.querySelector(".n").textContent = file.name;
  document.getElementById("list").prepend(row);
  const fd = new FormData(); fd.append("files", file); fd.append("target", target);
  const x = new XMLHttpRequest();
  x.upload.onprogress = ev => { if (ev.lengthComputable) row.querySelector(".bar b").style.width = (ev.loaded / ev.total * 100) + "%"; };
  x.onload = () => {
    const s = row.querySelector(".s");
    if (x.status === 200) { s.textContent = target === "meeting" ? "已传到电脑，正在整理成文字稿" : "已传到电脑，正在记下这条想法"; s.className = "s ok"; }
    else { let m = "上传失败"; try { m = JSON.parse(x.responseText).detail || m; } catch (e) {} s.textContent = m; s.className = "s bad"; }
  };
  x.onerror = () => { const s = row.querySelector(".s"); s.textContent = "连不上电脑：确认手机和电脑在同一个 Wi-Fi，电脑上的会声开着"; s.className = "s bad"; };
  x.open("POST", location.pathname + "/upload"); x.send(fd);
}
</script></body></html>"""

"""导出纪要：Markdown 文本、长图（PNG）。

长图用系统自带的 Edge（或 Chrome）无界面模式把一页 HTML 截图：排版和界面里看到的一致，中文字体也正常。
视频会议导出的 Markdown 里，时间点是能直接跳到视频那一秒的链接。
"""
import html
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
FONTS = (ROOT / "web" / "fonts").as_uri()
BROWSERS = [
    r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files\Google\Chrome\Application\chrome.exe",
    os.path.expandvars(r"%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe"),
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
]


class ExportError(Exception):
    pass


def clock(sec):
    sec = int(sec or 0)
    h, m, s = sec // 3600, sec % 3600 // 60, sec % 60
    return f"{h:d}:{m:02d}:{s:02d}" if h else f"{m:02d}:{s:02d}"


def video_link(meta, sec):
    """视频会议：跳到第 sec 秒的网页链接；不是视频返回空。"""
    url = meta.get("video_url") or ""
    if not url:
        return ""
    sec = int(sec or 0)
    if re.search(r"youtube\.com|youtu\.be", url):
        m = re.search(r"(?:v=|youtu\.be/|shorts/)([\w-]{11})", url)
        return f"https://youtu.be/{m.group(1)}?t={sec}" if m else url
    return url + ("&" if "?" in url else "?") + f"t={sec}"


def _load(d):
    d = Path(d)
    mins = json.loads((d / "minutes.json").read_text(encoding="utf-8"))
    meta = json.loads((d / "meeting.json").read_text(encoding="utf-8")) if (d / "meeting.json").exists() else {}
    result = json.loads((d / "result.json").read_text(encoding="utf-8")) if (d / "result.json").exists() else {}
    people = list(dict.fromkeys(result.get("speakers", {}).get(s["spk"], {}).get("label", s["spk"])
                                for s in result.get("sentences", [])))
    return mins, meta, result, people


def _info_line(meta, result, people):
    parts = [meta.get("created", "").replace("T", " ")[:16]]
    if result.get("duration"):
        m = round(result["duration"] / 60)
        parts.append(f"{m // 60} 小时 {m % 60} 分钟" if m >= 60 else f"{max(m, 1)} 分钟")
    if people:
        parts.append("、".join(people))
    if meta.get("category"):
        parts.append(meta["category"])
    return "　".join(p for p in parts if p)


SECTIONS = [  # (标题, 字段, 怎么写一行)
    ("要点", "key_points", lambda x: x["text"]),
    ("金句", "quotes", lambda x: f"“{x['text']}”"),
    ("决定", "decisions", lambda x: x["text"]),
    ("待办", "todos", lambda x: x["task"] + "".join(f"（{v}）" for v in (x.get("owner"), x.get("due")) if v)),
    ("待解决的问题", "issues", lambda x: x["text"]),
]


# ------------------------------------------------------------------ Markdown
def markdown(d):
    mins, meta, result, people = _load(d)
    x = mins["data"]

    def t(sec):
        link = video_link(meta, sec)
        return f"[{clock(sec)}]({link})" if link else f"`{clock(sec)}`"

    md = [f"# {meta.get('title') or result.get('meeting', '会议纪要')}", "", f"> {_info_line(meta, result, people)}"]
    if meta.get("tags"):
        md += [">", "> " + " ".join(f"#{tag}" for tag in meta["tags"])]
    if meta.get("video_url"):
        md += [">", f"> 视频：{meta['video_url']}"]
    if x.get("headline"):
        md += ["", f"**{x['headline']}**"]
    md += ["", "## 摘要", "", x.get("summary", ""), ""]
    dg = x.get("diagram")
    if dg:
        md += ["## 结构图", "", f"- **{dg['root']}**"]
        for b in dg["branches"]:
            md.append(f"  - {b['label']}" + ("：" + " → ".join(b["items"]) if b["kind"] == "chain" else ""))
            if b["kind"] != "chain":
                md += [f"    - {i}" for i in b["items"]]
        md.append("")
    if x.get("chapters"):
        md += ["## 分段", ""] + [f"- {t(c.get('start_sec'))} {c['label']}" for c in x["chapters"]] + [""]
    for title, key, fmt in SECTIONS:
        if x.get(key):
            box = "[ ] " if key == "todos" else ""
            md += [f"## {title}", ""] + [f"- {box}{'⭐ ' if i.get('important') else ''}{fmt(i)} {t(i.get('start_sec'))}" for i in x[key]] + [""]
    if x.get("topics"):
        md += ["## 议题", ""] + [f"- {t(i.get('start_sec'))} **{i['title']}**：{i['summary']}" for i in x["topics"]] + [""]
    md += ["---", "", f"由 会声 整理 · {mins.get('model', '')}"]
    return "\n".join(md)


# ------------------------------------------------------------------ 长图
CSS = """
@font-face{font-family:Inter;font-weight:400;src:url(FONTS/inter-latin-400-normal.woff2)}
@font-face{font-family:Inter;font-weight:500;src:url(FONTS/inter-latin-500-normal.woff2)}
@font-face{font-family:JBM;src:url(FONTS/jetbrains-mono-latin-400-normal.woff2)}
*{margin:0;padding:0;box-sizing:border-box}
body{background:#0F0F0D;color:#EDEAE3;font:15px/1.75 Inter,"Microsoft YaHei","PingFang SC",sans-serif;-webkit-font-smoothing:antialiased}
.page{width:760px;padding:56px 56px 44px}
.brand{display:flex;align-items:center;gap:8px;font-size:12.5px;color:rgba(237,234,227,.44);margin-bottom:28px}
.brand i{display:inline-block;width:7px;height:7px;border-radius:50%;background:#FF5A1F}
h1{font-size:27px;font-weight:500;line-height:1.35;letter-spacing:-.01em}
.info{font-size:12.5px;color:rgba(237,234,227,.5);margin-top:10px}
.tags{display:flex;flex-wrap:wrap;gap:6px;margin-top:14px}
.tags span{font-size:12px;color:rgba(237,234,227,.72);background:#1D1D1A;border-radius:6px;padding:2px 9px}
.sum{font-size:16px;line-height:1.9;margin-top:30px;padding:20px 22px;background:#161614;border-radius:14px;border:1px solid rgba(237,234,227,.075)}
h2{font-size:13px;font-weight:500;color:rgba(237,234,227,.5);margin:34px 0 10px;display:flex;align-items:center;gap:8px}
h2 b{font:12px JBM,monospace;color:rgba(237,234,227,.3);font-weight:400}
.row{display:grid;grid-template-columns:62px 1fr;gap:12px;padding:8px 0;border-top:1px solid rgba(237,234,227,.06)}
.row:first-of-type{border-top:0}
.tm{font:12.5px/1.75 JBM,Consolas,monospace;color:rgba(237,234,227,.4);padding-top:2px}
.row p{color:rgba(237,234,227,.86)}
.who{display:inline-block;font-size:11.5px;border-radius:5px;padding:0 7px;margin-left:8px;vertical-align:1px}
.who.o{color:#EDEAE3;background:#252521}.who.d{color:#F2C14E;background:rgba(242,193,78,.13)}
.todo p::before{content:"";display:inline-block;width:11px;height:11px;border:1.5px solid rgba(237,234,227,.4);border-radius:3px;margin-right:9px;vertical-align:-1px}
.chap{display:flex;flex-wrap:wrap;gap:8px}
.chap div{display:flex;gap:8px;align-items:baseline;background:#161614;border:1px solid rgba(237,234,227,.075);border-radius:9px;padding:5px 11px}
.chap .tm{padding:0;font-size:11.5px}
.topic b{font-weight:500;color:#EDEAE3;margin-right:6px}
.head1{margin-top:26px;font-size:19px;font-weight:500;line-height:1.5;padding-left:14px;border-left:3px solid #FF5A1F}
mark{background:rgba(242,193,78,.18);color:#F2C14E;border-radius:4px;padding:0 3px}
.row.imp p{color:#EDEAE3;font-weight:500}
.row.imp .tm::before{content:"★ ";color:#F2C14E}
.dg{display:flex;align-items:center;gap:0;margin-top:6px}
.dg .root{flex:none;max-width:150px;padding:12px 14px;border-radius:12px;background:#EDEAE3;color:#0F0F0D;font-weight:500;text-align:center}
.dg .brs{flex:1;display:flex;flex-direction:column;gap:10px;padding-left:22px;border-left:1.5px solid rgba(237,234,227,.25);margin-left:18px}
.dg .br{display:flex;align-items:flex-start;gap:12px;position:relative}
.dg .br::before{content:"";position:absolute;left:-22px;top:15px;width:18px;height:1.5px;background:rgba(237,234,227,.25)}
.dg .bl{flex:none;min-width:84px;padding:5px 10px;border-radius:8px;background:#252521;font-size:13px;font-weight:500}
.dg .leaves{display:flex;flex-wrap:wrap;gap:6px}
.dg .leaves span,.dg .chain span{font-size:12.5px;padding:4px 9px;border-radius:7px;background:#161614;border:1px solid rgba(237,234,227,.1);color:rgba(237,234,227,.86)}
.dg .chain{display:flex;flex-wrap:wrap;align-items:center;gap:4px}
.dg .chain span{border-color:rgba(143,179,255,.4)}
.dg .chain i{font-style:normal;color:#8FB3FF}
.foot{margin-top:38px;padding-top:16px;border-top:1px solid rgba(237,234,227,.075);font-size:11.5px;color:rgba(237,234,227,.34);display:flex;justify-content:space-between}
"""


def bold(escaped):
    """**重点** → 加粗高亮（输入已经转义过）。"""
    return re.sub(r"\*\*(.+?)\*\*", r"<mark></mark>", escaped)


def diagram_html(dg):
    """导图 + 逻辑图：中心主题在左，分支在右；并列的分支列成一组，链路分支用箭头串起来。"""
    e = html.escape
    rows = []
    for b in dg.get("branches", []):
        if b.get("kind") == "chain":
            body = "<div class=chain>" + "<i>→</i>".join(f"<span>{e(t)}</span>" for t in b["items"]) + "</div>"
        else:
            body = "<div class=leaves>" + "".join(f"<span>{e(t)}</span>" for t in b["items"]) + "</div>"
        rows.append(f"<div class='br {e(b.get('kind', 'list'))}'><div class=bl>{e(b['label'])}</div>{body}</div>")
    return f"<div class=dg><div class=root>{e(dg.get('root', ''))}</div><div class=brs>{''.join(rows)}</div></div>"


def page_html(d):
    mins, meta, result, people = _load(d)
    x = mins["data"]
    e = html.escape
    title = meta.get("title") or result.get("meeting", "会议纪要")
    h = [f"<div class=page><div class=brand><i></i>会声 · {'视频笔记' if x.get('key_points') else '会议纪要'}</div><h1>{e(title)}</h1>",
         f"<div class=info>{e(_info_line(meta, result, people))}</div>"]
    if meta.get("tags"):
        h.append("<div class=tags>" + "".join(f"<span>{e(t)}</span>" for t in meta["tags"]) + "</div>")
    if x.get("headline"):
        h.append(f"<div class=head1>{e(x['headline'])}</div>")
    h.append(f"<div class=sum>{bold(e(x.get('summary', '')))}</div>")
    if x.get("diagram"):
        h.append("<h2>结构图</h2>" + diagram_html(x["diagram"]))
    if x.get("chapters"):
        h.append(f"<h2>分段<b>{len(x['chapters'])}</b></h2><div class=chap>" + "".join(
            f"<div><span class=tm>{clock(c.get('start_sec'))}</span>{e(c['label'])}</div>" for c in x["chapters"]) + "</div>")
    for title_, key, _ in SECTIONS:
        items = x.get(key) or []
        if not items:
            continue
        h.append(f"<h2>{title_}<b>{len(items)}</b></h2>")
        for i in items:
            if key == "todos":
                tags = (f"<span class='who o'>{e(i['owner'])}</span>" if i.get("owner") else "") + \
                       (f"<span class='who d'>{e(i['due'])}</span>" if i.get("due") else "")
                h.append(f"<div class='row todo{' imp' if i.get('important') else ''}'><span class=tm>{clock(i.get('start_sec'))}</span><p>{e(i['task'])}{tags}</p></div>")
            else:
                h.append(f"<div class='row{' imp' if i.get('important') else ''}'><span class=tm>{clock(i.get('start_sec'))}</span><p>{e(i['text'])}</p></div>")
    if x.get("topics"):
        h.append(f"<h2>议题<b>{len(x['topics'])}</b></h2>")
        h += [f"<div class='row topic'><span class=tm>{clock(i.get('start_sec'))}</span><p><b>{e(i['title'])}</b>{e(i['summary'])}</p></div>"
              for i in x["topics"]]
    h.append(f"<div class=foot><span>由 {e(mins.get('model', ''))} 整理</span><span>{e(mins.get('created', '')[:10])}</span></div></div>")
    return (f"<!doctype html><html><head><meta charset=utf-8><style>{CSS.replace('FONTS', FONTS)}</style></head>"
            f"<body>{''.join(h)}<script>document.fonts.ready.then(()=>document.body.setAttribute('data-h',"
            f"document.querySelector('.page').offsetHeight))</script></body></html>")


def _browser():
    for b in BROWSERS:
        if os.path.exists(b):
            return b
    raise ExportError("没有找到 Edge 或 Chrome 浏览器，导不了图片；可以先导出 Markdown")


def image(d, out_png):
    """把纪要渲染成长图。返回图片路径。"""
    from PIL import Image
    exe = _browser()
    tmp = Path(tempfile.mkdtemp(prefix="huisheng_"))
    try:
        page = tmp / "m.html"
        page.write_text(page_html(d), encoding="utf-8")
        base = [exe, "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run",
                f"--user-data-dir={tmp / 'profile'}", "--virtual-time-budget=3000"]
        flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        dom = subprocess.run(base + ["--dump-dom", page.as_uri()], capture_output=True, text=True,
                             encoding="utf-8", errors="ignore", timeout=60, creationflags=flags).stdout
        m = re.search(r'data-h="(\d+)"', dom)
        height = int(m.group(1)) if m else 2400
        scale = 2 if height * 2 <= 16000 else max(1, 16000 // height)
        shot = tmp / "m.png"
        subprocess.run(base + [f"--force-device-scale-factor={scale}", f"--window-size=760,{height}",
                               f"--screenshot={shot}", page.as_uri()],
                       capture_output=True, timeout=60, creationflags=flags)
        if not shot.exists():
            raise ExportError("生成图片失败")
        img = Image.open(shot)
        img = img.crop((0, 0, img.width, min(img.height, height * scale)))
        img.save(out_png, optimize=True)
        return Path(out_png)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def copy_image_to_clipboard(png):
    """把图片放进剪贴板（可以直接粘贴到微信、飞书）。"""
    if sys.platform == "darwin":
        r = subprocess.run(["osascript", "-e", f'set the clipboard to (read (POSIX file "{Path(png)}") as «class PNGf»)'],
                           capture_output=True, timeout=30)
        if r.returncode:
            raise ExportError("复制到剪贴板失败")
        return
    ps = ("Add-Type -AssemblyName System.Windows.Forms,System.Drawing;"
          f"$i=[System.Drawing.Image]::FromFile('{Path(png)}');[System.Windows.Forms.Clipboard]::SetImage($i);$i.Dispose()")
    r = subprocess.run(["powershell", "-NoProfile", "-STA", "-Command", ps], capture_output=True, timeout=30,
                       creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    if r.returncode:
        raise ExportError("复制到剪贴板失败")


def reveal(path):
    """在资源管理器 / 访达里打开所在文件夹并选中文件。"""
    import sysutil
    sysutil.reveal(path)

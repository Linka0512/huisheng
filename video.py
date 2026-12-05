"""视频链接：YouTube、B 站等（yt-dlp 支持的网站都行）→ 下载到会议文件夹 → 走正常的整理流程。

登录：在会声里打开网站登录（桌面窗口），或导入浏览器导出的 cookies.txt。
账号信息只存在本机 cookies/ 文件夹里，只发给对应的网站。
"""
import json
import re
import time
from http.cookies import SimpleCookie
from pathlib import Path

ROOT = Path(__file__).resolve().parent
COOKIE_DIR = ROOT / "cookies"
COOKIE_DIR.mkdir(exist_ok=True)

SITES = {
    "youtube": {"name": "YouTube", "home": "https://www.youtube.com/",
                "login": "https://accounts.google.com/ServiceLogin?service=youtube&continue=https%3A%2F%2Fwww.youtube.com%2F",
                "match": r"(youtube\.com|youtu\.be)", "proxy": True, "auth_cookie": ("SAPISID", "__Secure-3PAPISID", "LOGIN_INFO")},
    "bilibili": {"name": "B 站", "home": "https://www.bilibili.com/", "login": "https://passport.bilibili.com/login",
                 "match": r"(bilibili\.com|b23\.tv)", "proxy": False, "auth_cookie": ("SESSDATA",)},
}


class VideoError(Exception):
    pass


def site_of(url):
    for k, s in SITES.items():
        if re.search(s["match"], url or ""):
            return k
    return "other"


def clean_url(url):
    url = (url or "").strip()
    m = re.search(r"https?://\S+", url)          # 分享文案里夹着的链接（B 站常见）
    if not m:
        raise VideoError("没有找到链接，请粘贴以 http 开头的视频地址")
    return m.group(0).rstrip("，。,.)）】」")


def cookie_file(site):
    return COOKIE_DIR / f"{site}.txt"


# ------------------------------------------------------------------ 账号
def _expires(v):
    if not v:
        return 0
    try:
        from email.utils import parsedate_to_datetime
        t = int(parsedate_to_datetime(v).timestamp())
        return t if t > time.time() else 0
    except (TypeError, ValueError, OverflowError):
        return 0


def save_cookies(site, cookies):
    """cookies：pywebview get_cookies() 返回的 SimpleCookie 列表。写成 yt-dlp 认的 Netscape 格式。"""
    lines = ["# Netscape HTTP Cookie File", f"# saved by huisheng {time.strftime('%Y-%m-%d %H:%M')}"]
    names = set()
    for c in cookies:
        items = c.values() if isinstance(c, SimpleCookie) else [c]
        for m in items:
            dom = m["domain"] or ""
            if not dom:
                continue
            names.add(m.key)
            lines.append("\t".join([dom, "TRUE" if dom.startswith(".") else "FALSE", m["path"] or "/",
                                    "TRUE" if m["secure"] else "FALSE", str(_expires(m["expires"])), m.key, m.value]))
    cookie_file(site).write_text("\n".join(lines) + "\n", encoding="utf-8")
    return any(n in names for n in SITES[site]["auth_cookie"])


def import_cookies_txt(site, text):
    if "\t" not in text:
        raise VideoError("这不是 cookies.txt（Netscape 格式）。用浏览器扩展“Get cookies.txt LOCALLY”导出")
    keep = [ln for ln in text.splitlines() if ln.startswith("#") or re.search(SITES[site]["match"].replace("\\.", "."), ln.split("\t")[0] if "\t" in ln else "")]
    if len(keep) < 2:
        raise VideoError(f"文件里没有 {SITES[site]['name']} 的登录信息")
    if not keep[0].startswith("# Netscape"):
        keep.insert(0, "# Netscape HTTP Cookie File")
    cookie_file(site).write_text("\n".join(keep) + "\n", encoding="utf-8")
    return any(f"\t{n}\t" in text for n in SITES[site]["auth_cookie"])


def accounts():
    out = []
    for k, s in SITES.items():
        f = cookie_file(k)
        logged = False
        if f.exists():
            txt = f.read_text(encoding="utf-8", errors="ignore")
            logged = any(f"\t{n}\t" in txt for n in s["auth_cookie"])
        out.append({"site": k, "name": s["name"], "logged_in": logged,
                    "saved": time.strftime("%Y-%m-%d", time.localtime(f.stat().st_mtime)) if f.exists() else ""})
    return out


def logout(site):
    f = cookie_file(site)
    if f.is_file():
        f.unlink()


# ------------------------------------------------------------------ yt-dlp
def _opts(url, proxy_for):
    site = site_of(url)
    o = {"quiet": True, "no_warnings": True, "noprogress": True, "noplaylist": True,
         "js_runtimes": {"node": {}}, "socket_timeout": 30, "retries": 5, "fragment_retries": 5}
    if site in SITES and cookie_file(site).exists():
        o["cookiefile"] = str(cookie_file(site))
    px = proxy_for(site)
    if px:
        o["proxy"] = px
    return o, site


def explain(e, site):
    msg = re.sub(r"\x1b\[[0-9;]*m", "", str(e)).replace("ERROR: ", "")
    low = msg.lower()
    if "timed out" in low or "connection" in low and ("refused" in low or "reset" in low or "unreachable" in low):
        return f"连不上 {SITES.get(site, {}).get('name', '网站')}" + ("：请打开代理（v2rayN 等）后再试" if site == "youtube" else "：请检查网络")
    if "sign in" in low or "login" in low or "confirm you" in low or "cookies" in low:
        return f"需要登录：在设置 → 视频网站账号里登录 {SITES.get(site, {}).get('name', '这个网站')} 后再试"
    if "unsupported url" in low:
        return "不支持这个网站的链接"
    if "private" in low or "unavailable" in low or "removed" in low:
        return "视频不存在、已删除或没有权限观看"
    return msg[:300]


def probe(url, proxy_for):
    import yt_dlp
    url = clean_url(url)
    o, site = _opts(url, proxy_for)
    try:
        info = yt_dlp.YoutubeDL(o).extract_info(url, download=False)
    except Exception as e:  # noqa: BLE001
        raise VideoError(explain(e, site)) from e
    if info.get("_type") == "playlist":
        entries = [x for x in info.get("entries") or [] if x]
        if not entries:
            raise VideoError("这是一个播放列表，里面没有可用的视频")
        info = entries[0]
    if info.get("is_live"):
        raise VideoError("正在直播的视频还不能导入，等直播结束后再试")
    return {"url": info.get("webpage_url") or url, "site": site, "title": info.get("title") or "视频",
            "uploader": info.get("uploader") or info.get("channel") or "", "duration": info.get("duration") or 0,
            "thumbnail": info.get("thumbnail") or "", "language": (info.get("language") or "").split("-")[0],
            "upload_date": info.get("upload_date") or "", "id": info.get("id") or ""}


def download(url, out_dir, proxy_for, progress=lambda pct, text: None):
    """下载 ≤720p 的视频（优先 H.264，界面里能直接播放）到 out_dir/video.mp4。"""
    import yt_dlp
    out_dir = Path(out_dir)
    o, site = _opts(url, proxy_for)
    last = [0.0]

    def hook(d):
        if d["status"] == "downloading" and time.time() - last[0] > 0.7:
            last[0] = time.time()
            total = d.get("total_bytes") or d.get("total_bytes_estimate") or 0
            got = d.get("downloaded_bytes") or 0
            part = "画面" if (d.get("info_dict") or {}).get("vcodec", "none") != "none" else "声音"
            progress(got / total if total else 0, f"下载{part} {got / 1e6:.0f}/{total / 1e6:.0f} MB" if total else f"下载{part} {got / 1e6:.0f} MB")

    o.update({"outtmpl": str(out_dir / "video.%(ext)s"), "format": "bv*[height<=720]+ba/b[height<=720]/bv*+ba/b",
              "format_sort": ["vcodec:h264", "res:720", "acodec:m4a"], "merge_output_format": "mp4",
              "progress_hooks": [hook], "concurrent_fragment_downloads": 4, "overwrites": True})
    try:
        with yt_dlp.YoutubeDL(o) as y:
            y.extract_info(url, download=True)
    except Exception as e:  # noqa: BLE001
        raise VideoError(explain(e, site)) from e
    vids = sorted(out_dir.glob("video.*"), key=lambda p: p.stat().st_size, reverse=True)
    vids = [p for p in vids if p.suffix in (".mp4", ".webm", ".mkv", ".m4a", ".mp3")]
    if not vids:
        raise VideoError("下载完成了，但没找到视频文件")
    return vids[0]


def save_info(d, info):
    (Path(d) / "video.json").write_text(json.dumps(info, ensure_ascii=False, indent=2), encoding="utf-8")

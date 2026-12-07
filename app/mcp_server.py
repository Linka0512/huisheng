"""会声 MCP 服务：让 Claude、Trae、WorkBuddy 等 Agent 读取会议记录、纪要、重点和想法。

直接读 recordings/ 和 notes/ 文件夹，不需要会声程序开着。用 stdio 方式运行：
    .venv\\Scripts\\python.exe mcp_server.py
注意：stdio 模式下 stdout 只能用来走协议，不能 print。
"""
import datetime as dt
import json
import re
import uuid
from pathlib import Path

from mcp.server import MCPServer

from offline_text import join

from config import FAVORITES_DIR, NOTES_DIR, RECORDINGS_DIR  # noqa: E402

RECORDINGS = RECORDINGS_DIR
NOTES = NOTES_DIR / "notes.json"

mcp = MCPServer(
    "huisheng",
    title="会声 · 会议记录",
    instructions=(
        "会声是本机的会议录音转写工具。用这些工具查会议：先 list_meetings 或 search_meetings 找到会议，"
        "再用 get_meeting 读纪要、重点和全文；全文太长时用 get_transcript_segment 按时间读一段。"
        "list_key_points 汇总多场会议的决定、待办和重点；list_ideas / add_idea 读写用户随口记的想法。"
        "时间都是“分:秒”，指会议开始后的时间。文字稿来自语音识别，可能有错字。"
    ),
)


# ------------------------------------------------------------------ 读文件
def _json(path, default=None):
    try:
        return json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return default


def _clock(sec):
    sec = int(sec or 0)
    return f"{sec // 3600}:{sec % 3600 // 60:02d}:{sec % 60:02d}" if sec >= 3600 else f"{sec // 60:02d}:{sec % 60:02d}"


def _meta(d):
    m = _json(d / "meeting.json", {}) or {}
    if "title" not in m:
        x = re.match(r"\d{4}-\d{2}-\d{2}_\d{4,6}_(.*)", d.name)
        m["title"] = x.group(1) if x else d.name
    if "created" not in m:
        x = re.match(r"(\d{4})-(\d{2})-(\d{2})_(\d{2})(\d{2})", d.name)
        m["created"] = f"{x[1]}-{x[2]}-{x[3]}T{x[4]}:{x[5]}:00" if x else ""
    return m


def _meetings():
    ds = [p for base in (RECORDINGS, FAVORITES_DIR) if base.exists() for p in base.iterdir() if p.is_dir()]
    return sorted(ds, key=lambda p: p.name, reverse=True)


def _find(meeting_id):
    """按 id 精确找；找不到再按标题模糊找（取最新的一场）。"""
    d = FAVORITES_DIR / meeting_id if (FAVORITES_DIR / meeting_id).is_dir() else RECORDINGS / meeting_id
    if meeting_id and d.is_dir() and d.parent in (RECORDINGS, FAVORITES_DIR) and "/" not in meeting_id and "\\" not in meeting_id:
        return d
    ms = _meetings()
    for d in ms:                                  # 先找标题完全一样的
        if meeting_id and meeting_id == _meta(d)["title"]:
            return d
    for d in ms:
        if meeting_id and meeting_id in _meta(d)["title"]:
            return d
    raise ValueError(f"没有找到会议「{meeting_id}」。先用 list_meetings 看看有哪些会议和它们的 id")


def _lines(result):
    """同一个人连续说的话合成一段：[(start, end, 姓名, 文字)]。"""
    out = []
    for s in result.get("sentences", []):
        name = result["speakers"].get(s["spk"], {}).get("label", s["spk"])
        if out and out[-1][2] == name and len(out[-1][3]) < 320:
            out[-1][1], out[-1][3] = s["end"], join(out[-1][3], s["text"])
        else:
            out.append([s["start"], s["end"], name, s["text"]])
    return out


def _summary(d):
    m, result = _meta(d), _json(d / "result.json")
    mins = (_json(d / "minutes.json") or {}).get("data")
    marks = [x for x in _json(d / "marks.json", []) or [] if x.get("status") == "on"]
    people = sorted({i["label"] for i in result["speakers"].values()}) if result else []
    return {
        "id": d.name, "title": m["title"], "time": m["created"].replace("T", " ")[:16],
        "duration": _clock((result or {}).get("duration") or m.get("duration")),
        "people": people, "status": "已整理" if result else "未整理完",
        "category": m.get("category", ""), "tags": m.get("tags", []),
        "kind": "视频" if (m.get("kind") or ("video" if m.get("source") == "video" else "meeting")) == "video" else "会议",
        "video_url": m.get("video_url", ""), "language": (result or {}).get("language") or m.get("language", ""),
        "has_minutes": bool(mins), "key_points": len(marks),
        "summary": (mins or {}).get("summary", "")[:120],
    }


# ------------------------------------------------------------------ 工具
@mcp.tool()
def list_meetings(query: str = "", limit: int = 20) -> list[dict]:
    """列出最近的会议（新的在前）。query 可按会议名、标签、会议类型过滤。返回每场会议的 id、标题、时间、时长、发言人、有没有纪要、摘要。"""
    out = []
    for d in _meetings():
        s = _summary(d)
        if query and query not in s["title"] + " ".join(s["tags"]) + s["category"]:
            continue
        out.append(s)
        if len(out) >= limit:
            break
    return out


@mcp.tool()
def search_meetings(query: str, limit: int = 30) -> list[dict]:
    """在所有会议的文字稿和纪要里搜关键词，返回命中的会议、时间点、发言人和那段话。"""
    q = query.strip().lower()
    if not q:
        raise ValueError("query 不能为空")
    hits = []
    for d in _meetings():
        result = _json(d / "result.json")
        if not result:
            continue
        title = _meta(d)["title"]
        mins = (_json(d / "minutes.json") or {}).get("data") or {}
        if q in json.dumps(mins, ensure_ascii=False).lower():
            hits.append({"meeting_id": d.name, "title": title, "where": "纪要", "time": "", "speaker": "",
                         "text": mins.get("summary", "")[:200]})
        for start, _, name, text in _lines(result):
            if q in text.lower() or q in name.lower():
                hits.append({"meeting_id": d.name, "title": title, "where": "文字稿", "time": _clock(start),
                             "speaker": name, "text": text[:300]})
                if len(hits) >= limit:
                    return hits
    return hits


@mcp.tool()
def get_meeting(meeting_id: str, include_transcript: bool = True, max_chars: int = 60000) -> str:
    """读一场会议（Markdown）：基本信息、AI 纪要（摘要/议题/决定/待办/问题）、标记的重点、带时间和发言人的全文。
    meeting_id 用 list_meetings 返回的 id，也可以直接写会议名。全文超过 max_chars 会截断，再用 get_transcript_segment 分段读。"""
    d = _find(meeting_id)
    s, result = _summary(d), _json(d / "result.json")
    md = [f"# {s['title']}", "", f"- id：{s['id']}", f"- 时间：{s['time']}", f"- 时长：{s['duration']}",
          f"- 发言人：{'、'.join(s['people']) or '—'}", f"- 状态：{s['status']}"]
    if s["video_url"]:
        md.append(f"- 视频：{s['video_url']}（时间点可以加 ?t=秒数 跳转）")
    if s["category"] or s["tags"]:
        md += [f"- 类型：{s['category'] or '—'}", f"- 标签：{'、'.join(s['tags']) or '—'}"]
    md.append("")
    mins = (_json(d / "minutes.json") or {}).get("data")
    if mins:
        md += ["## 纪要", "", mins.get("summary", ""), ""]
        for title, key, fmt in (("议题", "topics", lambda x: f"**{x['title']}**：{x['summary']}"),
                                ("决定", "decisions", lambda x: x["text"]),
                                ("待办", "todos", lambda x: x["task"] + "".join(f"（{v}）" for v in (x.get("owner"), x.get("due")) if v)),
                                ("待解决的问题", "issues", lambda x: x["text"])):
            if mins.get(key):
                md += [f"### {title}", ""] + [f"- `{_clock(x.get('start_sec'))}` {fmt(x)}" for x in mins[key]] + [""]
    marks = [x for x in _json(d / "marks.json", []) or [] if x.get("status") == "on" and x.get("source") != "ai"]
    if marks:
        md += ["## 用户标记的重点", ""] + [f"- `{_clock(x['start'])}` {x.get('text') or '（录音时标记）'}" for x in marks] + [""]
    if include_transcript and result:
        md += ["## 全文", ""]
        body, used = [], 0
        for start, _, name, text in _lines(result):
            line = f"[{_clock(start)}] {name}：{text}"
            if used + len(line) > max_chars:
                body.append(f"……（全文太长，后面省略。用 get_transcript_segment 从 {_clock(start)} 往后读）")
                break
            body.append(line)
            used += len(line)
        md += body
    elif include_transcript:
        live = d / "live.md"
        if live.exists():
            md += ["## 录音时的实时字幕（还没整理完）", "", live.read_text(encoding="utf-8")[:max_chars]]
    return "\n".join(md)


@mcp.tool()
def get_transcript_segment(meeting_id: str, start_sec: float = 0, end_sec: float = 600) -> str:
    """读一场会议里某个时间段（秒）的文字稿，带时间和发言人。"""
    d = _find(meeting_id)
    result = _json(d / "result.json")
    if not result:
        raise ValueError("这场会议还没整理完")
    rows = [f"[{_clock(s)}] {n}：{t}" for s, e, n, t in _lines(result) if e >= start_sec and s <= end_sec]
    return "\n".join(rows) or "这个时间段没有内容"


@mcp.tool()
def list_key_points(days: int = 30, kind: str = "") -> list[dict]:
    """汇总最近 days 天所有会议的决定、待办（负责人/截止）、问题和用户标记的重点。kind 可填：决定、待办、问题、重点。"""
    since = dt.datetime.now() - dt.timedelta(days=days)
    out = []
    for d in _meetings():
        m = _meta(d)
        try:
            if m["created"] and dt.datetime.fromisoformat(m["created"]) < since:
                continue
        except ValueError:
            pass
        mins = (_json(d / "minutes.json") or {}).get("data") or {}
        base = {"meeting_id": d.name, "meeting": m["title"], "date": m["created"][:10]}
        for k, key in (("决定", "decisions"), ("待办", "todos"), ("问题", "issues")):
            for x in mins.get(key, []):
                out.append({**base, "kind": k, "time": _clock(x.get("start_sec")), "text": x.get("text") or x.get("task"),
                            "owner": x.get("owner", ""), "due": x.get("due", "")})
        for x in _json(d / "marks.json", []) or []:
            if x.get("status") == "on" and x.get("source") != "ai":
                out.append({**base, "kind": "重点", "time": _clock(x["start"]), "text": x.get("text", ""), "owner": "", "due": ""})
    return [x for x in out if not kind or x["kind"] == kind]


@mcp.tool()
def list_ideas(query: str = "", tag: str = "", limit: int = 50) -> list[dict]:
    """读用户随口记下的想法（碎碎念），新的在前。可按关键词或标签/类型过滤。"""
    items = _json(NOTES, []) or []
    out = []
    for n in items:
        if n.get("status") not in ("done", None) and not n.get("text"):
            continue
        hay = (n.get("text", "") + n.get("title", "") + " ".join(n.get("tags", []))).lower()
        if query and query.lower() not in hay:
            continue
        if tag and tag not in n.get("tags", []) and tag != n.get("kind"):
            continue
        out.append({k: n.get(k) for k in ("id", "created", "title", "kind", "tags", "text")})
        if len(out) >= limit:
            break
    return out


@mcp.tool()
def add_idea(text: str, title: str = "", tags: list[str] | None = None, kind: str = "想法") -> dict:
    """往用户的“想法”里记一条（比如 Agent 整理出的待跟进事项）。会出现在会声的想法页里。"""
    if not text.strip():
        raise ValueError("text 不能为空")
    kinds = ["想法", "待办", "问题", "灵感", "提醒", "其他"]
    now = dt.datetime.now()
    it = {"id": now.strftime("%Y%m%d-%H%M%S-") + uuid.uuid4().hex[:4], "created": now.isoformat(timespec="seconds"),
          "source": "agent", "audio": "", "duration": 0, "status": "done", "text": text.strip(),
          "title": (title or text.strip())[:24], "kind": kind if kind in kinds else "想法",
          "tags": [str(t)[:12] for t in (tags or [])][:5]}
    NOTES.parent.mkdir(exist_ok=True)
    items = _json(NOTES, []) or []
    items.insert(0, it)
    tmp = NOTES.with_suffix(".tmp")
    tmp.write_text(json.dumps(items, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(NOTES)
    return {"ok": True, "id": it["id"]}


if __name__ == "__main__":
    mcp.run("stdio")

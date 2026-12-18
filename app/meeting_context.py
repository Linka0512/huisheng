"""脑暴会话保存来源引用，在调用模型时读取最新的会议资料。"""
import json
from pathlib import Path

import minutes
from config import FAVORITES_DIR, RECORDINGS_DIR, data_path, meeting_path


def read(file, fallback):
    try:
        return json.loads(file.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return fallback


def folder(mid):
    if not isinstance(mid, str) or not mid or Path(mid).name != mid:
        return None
    path = meeting_path(mid).resolve()
    if path.parent in (RECORDINGS_DIR.resolve(), FAVORITES_DIR.resolve()) and path.is_dir():
        return path


def source(mid):
    d = folder(mid)
    if not d:
        return None
    meta = read(d / "meeting.json", {})
    result = read(d / "result.json", {})
    transcript = minutes.build_transcript(result) if result.get("sentences") else ""
    if not transcript:
        for name in ("transcript.txt", "live.md"):
            try:
                transcript = (d / name).read_text(encoding="utf-8").strip()
            except FileNotFoundError:
                continue
            if transcript:
                break
    return {"id": mid, "title": meta.get("title") or mid, "date": meta.get("created", ""),
            "minutes": (read(d / "minutes.json", {}) or {}).get("data") or {}, "transcript": transcript}


def legacy_snapshot(s):
    text = f"会议《{s['title']}》 {s['date']}\n"
    if s["minutes"]:
        text += "纪要：" + json.dumps(s["minutes"], ensure_ascii=False) + "\n"
    if s["transcript"]:
        text += "文字稿：\n" + s["transcript"]
    return text.strip()


def upgrade(session):
    if "meeting_refs" in session or not any(x.get("src") == "meeting" for x in session["lines"]):
        return False
    refs, kept = {}, []
    upto = session.get("organized_upto", 0)
    removed = 0
    for i, line in enumerate(session["lines"]):
        mid = line.get("meeting_id")
        if line.get("src") == "meeting" and mid:
            src = source(mid)
            refs[mid] = {"kind": "meeting", "id": mid, "title": src["title"] if src else mid}
            if src and line["text"] == legacy_snapshot(src):
                removed += i < upto
                continue
            # 旧版没有记录用户是否改过快照，无法确认原样的内容均作为用户笔记保留。
            line["src"] = "text"
        kept.append(line)
    session.update(meeting_refs=list(refs.values()), lines=kept, organized_upto=max(0, upto - removed))
    return True


def referenced_meetings(session):
    refs = session.get("meeting_refs") or []
    if not refs:
        return []
    groups = {x["id"]: x for x in read(data_path("meeting_sets") / "collections.json", [])}
    ids = {}
    for ref in refs:
        if ref["kind"] == "meeting":
            ids[ref["id"]] = None
        else:
            ids.update(dict.fromkeys(groups.get(ref["id"], {}).get("ids", [])))
    return list(ids)


def material(session):
    ids = referenced_meetings(session)
    if not ids:
        return ""
    parts = []
    budget = max(400, 64000 // max(1, len(ids)))
    for mid in ids:
        s = source(mid)
        if not s:
            continue
        summary = s["minutes"]
        brief = {k: summary[k] for k in ("summary", "decisions", "todos", "issues") if summary.get(k)}
        body = ("纪要：" + json.dumps(brief, ensure_ascii=False) + "\n" if brief else "") + s["transcript"]
        if body:
            if len(body) > budget:
                body = body[:budget * 2 // 3] + "\n…（节选）…\n" + body[-(budget // 3):]
            parts.append(f"《{s['title']}》 {s['date']}\n{body}")
    return "\n\n".join(parts)

"""本地资料检索与会后跟进。任务状态独立于纪要版本。"""
import hashlib
import json
import threading
from datetime import datetime

from fastapi import HTTPException

_lock = threading.RLock()


def task_ids(items):
    counts = {}
    keys = []
    for item in items:
        fields = [str(item.get(k) or "").strip() for k in ("task", "owner", "due")]
        key = hashlib.sha256(json.dumps(fields).encode()).hexdigest()
        counts[key] = counts.get(key, 0) + 1
        keys.append(f"{key}:{counts[key]}")
    return keys


def completed(d):
    path = d / "completed.json"
    return set(json.loads(path.read_text("utf-8"))) if path.exists() else set()


def progress(d, items):
    done = completed(d)
    return [{"key": key, "done": key in done} for key in task_ids(items)]


def schedules(d):
    path = d / "task_times.json"
    return json.loads(path.read_text("utf-8")) if path.exists() else {}


def _check_task(d, key):
    import minutes
    current = minutes.load(d) or {}
    if key not in task_ids(current.get("data", {}).get("todos", [])):
        raise HTTPException(409, "纪要已变化，请刷新后再操作")


def schedule(d, key, start, end):
    import minutes
    if start != "" or end != "":
        try:
            a, b = (datetime.strptime(t, "%Y-%m-%dT%H:%M") for t in (start, end))
        except (TypeError, ValueError) as err:
            raise HTTPException(400, "请填写日期和时间") from err
        if a.date() != b.date() or a >= b:
            raise HTTPException(400, "结束时间须晚于开始时间，且在同一天")
    with _lock, minutes.revision_lock:
        _check_task(d, key)
        times = schedules(d)
        if start:
            times[key] = dict(start=a.isoformat(timespec="minutes"), end=b.isoformat(timespec="minutes"))
        else:
            times.pop(key, None)
        draft = d / "task_times.tmp"
        draft.write_text(json.dumps(times), encoding="utf-8")
        draft.replace(d / "task_times.json")


def meeting_tasks(d, item):
    import minutes
    rows = (minutes.load(d) or {}).get("data", {}).get("todos", [])
    if not rows:
        return []
    times = schedules(d)
    return [dict(item, text=row.get("task"), owner=row.get("owner"), due=row.get("due"),
                 tab="tasks", **state, **times.get(state["key"], {}))
            for row, state in zip(rows, progress(d, rows))]


def toggle(d, key, value):
    import minutes
    with _lock, minutes.revision_lock:
        _check_task(d, key)
        done = completed(d)
        if value:
            done.add(key)
        else:
            done.discard(key)
        draft = d / "completed.tmp"
        draft.write_text(json.dumps(sorted(done)), encoding="utf-8")
        draft.replace(d / "completed.json")


def snippet(text, needle):
    i = text.casefold().find(needle)
    return text[max(0, i-30):i+90] if i >= 0 else ""


def finding_items(doc):
    """Only public insight fields and cited speech belong in search or shared material."""
    for item in doc.get("findings") or ():
        if not isinstance(item, dict):
            continue
        fields = {key: (item.get(key) or "").strip() for key in ("title", "insight", "impact", "verify")
                  if isinstance(item.get(key), str) and item[key].strip()}
        if not fields:
            continue
        evidence = []
        for ref in item.get("evidence") or ():
            if not isinstance(ref, dict) or not isinstance(ref.get("text"), str) or not ref["text"].strip():
                continue
            entry = dict(text=ref["text"].strip())
            if isinstance(ref.get("name"), str):
                entry["name"] = ref["name"].strip()
            if isinstance(ref.get("start"), (float, int)) and ref["start"] >= 0:
                entry["start"] = ref["start"]
            evidence.append(entry)
        yield dict(**fields, evidence=evidence)


def search(q, folders, read_meta, load_result):
    import brainstorm
    import minutes
    import notes
    import idea_studio
    term = q.strip().casefold()
    if not term:
        return []
    hits = []
    for d in folders:
        meta = read_meta(d)
        kind = "video" if meta.get("kind") == "video" or meta.get("source") == "video" else "meet"
        base = dict(kind=kind, id=d.name, title=meta["title"], date=meta["created"])
        doc = (minutes.load(d) or {}).get("data", {})
        info = [meta["title"], *meta.get("tags", []), doc.get("summary", ""), doc.get("headline", "")]
        for section in ("topics", "decisions", "todos", "issues", "key_points", "quotes"):
            info.extend(" ".join(str(v) for v in row.values() if isinstance(v, str)) for row in doc.get(section, []))
        for finding in finding_items(doc):
            info.extend(finding.get(k) for k in ("title", "insight", "impact", "verify"))
            info.extend(ref["text"] for ref in finding["evidence"])
        brief = snippet(" · ".join(filter(None, info)), term)
        if brief:
            hits.append(dict(base, text=brief))
        result = load_result(d) or {}
        for s in result.get("sentences", []):
            speaker = result.get("speakers", {}).get(s["spk"], {}).get("label", "")
            found = snippet(f"{speaker}：{s['text']} {s.get('zh') or ''}", term)
            if found:
                hits.append(dict(base, text=found, at=s["start"]))
                break
    for n in notes.load():
        found = snippet(n.get("title", "")+" "+n.get("text", ""), term)
        if found:
            hits.append(dict(kind="notes", id=n["id"], title=n.get("title") or "随手记", text=found, date=n["created"]))
    for d in brainstorm.DIR.iterdir():
        s = brainstorm.load(d.name) if d.is_dir() else None
        if not s:
            continue
        line = next((l for l in s["lines"] if term in l["text"].casefold()), None)
        if line or term in s["title"].casefold():
            kind = "roundtable" if s.get("kind") == "roundtable" or (line and line.get("turn")) else "brain"
            hits.append(dict(kind=kind, id=s["id"], title=s["title"], date=s["updated"],
                             line=line["id"] if line else None, text=snippet(line["text"], term) if line else ""))
    for f in idea_studio.ROOT.glob("*.json"):
        board = idea_studio.read(f.stem)
        match = next((n for n in board["notes"] if term in n["text"].casefold()), None)
        if match or term in board["title"].casefold():
            hits.append(dict(kind="studio", id=f.stem, title=board["title"], date="",
                             text=snippet(match["text"], term) if match else ""))
    return sorted(hits, key=lambda h: h["date"], reverse=True)

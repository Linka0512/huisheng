"""日程：提前安排会议（名称、时间、人数、语言、录法），开会时一键开始录音。数据在 calendar.json。"""
import datetime as dt
import json
import threading
import uuid
from pathlib import Path

from config import CALENDAR_FILE as FILE  # noqa: E402
_lock = threading.RLock()
MODES = ("offline", "online", "screen")
FIELDS = {"title": str, "start": str, "end": str, "num_speakers": int, "language": str, "mode": str,
          "translate": bool, "note": str, "location": str, "remind": int}


def load():
    with _lock:
        try:
            return json.loads(FILE.read_text(encoding="utf-8")) if FILE.exists() else []
        except ValueError:
            return []


def save(items):
    with _lock:
        items.sort(key=lambda e: e["start"])
        tmp = FILE.with_suffix(".tmp")
        tmp.write_text(json.dumps(items, ensure_ascii=False, indent=2), encoding="utf-8")
        tmp.replace(FILE)


def _clean(body, base=None):
    e = dict(base or {})
    if "attendees" in body:
        people = body["attendees"]
        if not isinstance(people, list) or len(people) > 50 or not all(isinstance(p, str) for p in people):
            raise ValueError("参会人名单无效")
        e["attendees"] = list(dict.fromkeys(p.strip()[:60] for p in people if p.strip()))
    for k, typ in FIELDS.items():
        if k not in body:
            continue
        v = body[k]
        if typ is int:
            try:
                v = int(v) if v not in (None, "") else None
            except (TypeError, ValueError):
                v = None
        elif typ is bool:
            v = bool(v)
        else:
            v = str(v or "").strip()
        e[k] = v
    e["title"] = (e.get("title") or "").strip()[:60] or "未命名会议"
    try:
        s = dt.datetime.fromisoformat(e["start"])
        en = dt.datetime.fromisoformat(e.get("end") or "") if e.get("end") else s + dt.timedelta(hours=1)
    except (KeyError, ValueError) as err:
        raise ValueError("时间格式不对") from err
    if en <= s:
        en = s + dt.timedelta(minutes=30)
    e["start"], e["end"] = s.isoformat(timespec="minutes"), en.isoformat(timespec="minutes")
    if e.get("mode") not in MODES:
        e["mode"] = "offline"
    if e.get("remind") is None:
        e["remind"] = 5
    return e


def add(body):
    e = _clean(body)
    e["id"] = uuid.uuid4().hex[:10]
    e["meetings"] = []
    with _lock:
        items = load()
        items.append(e)
        save(items)
    return e


def update(eid, body):
    with _lock:
        items = load()
        for i, x in enumerate(items):
            if x["id"] == eid:
                items[i] = _clean(body, x)
                save(items)
                return items[i]
    return None


def link_meeting(eid, mid):
    with _lock:
        items = load()
        for x in items:
            if x["id"] == eid and mid not in x.setdefault("meetings", []):
                x["meetings"].append(mid)
                save(items)
                return x
    return None


def rename_attendee(old, new):
    with _lock:
        rows = load()
        dirty = False
        for event in rows:
            if old in event.get("attendees", []):
                event["attendees"] = list(dict.fromkeys(new if p == old else p for p in event["attendees"]))
                dirty = True
        if dirty:
            save(rows)


def delete(eid):
    with _lock:
        items = [x for x in load() if x["id"] != eid]
        save(items)


def between(a, b):
    """和 [a, b) 有交集的日程（ISO 字符串比较即可）。"""
    return [x for x in load() if x["start"] < b and x["end"] > a]


def current(now=None, before_min=15):
    """现在正在开、或马上要开（before_min 分钟内）的日程，按开始时间最近排序。"""
    now = now or dt.datetime.now()
    lo = (now + dt.timedelta(minutes=before_min)).isoformat(timespec="minutes")
    hi = now.isoformat(timespec="minutes")
    xs = [x for x in load() if x["start"] <= lo and x["end"] > hi]
    return sorted(xs, key=lambda x: abs((dt.datetime.fromisoformat(x["start"]) - now).total_seconds()))

"""On-demand local preparation and reference lookup. No external model calls."""
import re

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

import minutes
import portraits
import reading
import review_hub
import vault

_SKIP = set("我们 现在 一下 今天 会议 周会 讨论 问题 应该 大家 需要 还是 关于 怎么 这周 本周 这个 以及 是否 已经 可能 然后 不会 目前 上次 以前 可以 时间 如果 没有 进行 负责".split())


def terms(value):
    result = set()
    for word in re.findall(r"[\u3400-\u9fff]+|[a-zA-Z][\w-]*", value.casefold(), re.ASCII):
        if word.isascii():
            result.add(word)
        else:
            result.update(word[i:i+2] for i in range(len(word)-1))
    return result - _SKIP


class Prep(BaseModel):
    attendees: list[str] = Field(default_factory=list, max_length=50)
    topic: str = Field(default="", max_length=1000)


def prepare(body, folders, meta, result):
    selected = set(body.attendees)
    query = terms(body.topic)
    query.difference_update({"周会", "例会", "复盘", "项目", "进度", "例行"})
    def relevance(text):
        count = len(query & terms(text))
        return count if count >= min(2, len(query)) else 0
    if not selected and not query:
        return dict(recent=[], tasks=[], issues=[], ask=[], notes=[], changes=[])
    meetings, tasks, questions = [], [], []
    subjects = {}
    for d in folders():
        item = meta(d)
        if item.get("kind") == "video" or item.get("source") == "video":
            continue
        doc = (minutes.load(d) or {}).get("data", {})
        content = " ".join([item["title"], *item.get("tags", []), doc.get("headline", ""), doc.get("summary", "")])
        score = relevance(content)
        transcript = (result(d) or {}) if selected else {}
        speakers = {s["label"] for s in transcript.get("speakers", {}).values()
                    if (s.get("matched") or s.get("named")) and s.get("label") in selected}
        base = dict(id=d.name, kind="meet", title=item["title"], date=item["created"])
        for task in reading.meeting_tasks(d, base):
            if not task["done"] and (task["owner"] in selected or speakers or score or relevance(task["text"])):
                tasks.append(task)
        if not speakers and not score:
            continue
        decisions = [r for r in doc.get("decisions", []) if r.get("text")]
        meetings.append(dict(base, agreed=decisions[:3], speakers=sorted(speakers),
                             text=doc.get("headline") or doc.get("summary","")[:180], score=score))
        for person in speakers:
            sentences = [u for u in transcript.get("sentences", [])
                         if transcript["speakers"].get(u["spk"], {}).get("label") == person]
            observed = portraits.verified_insights(d, person, sentences)
            if not observed:
                continue
            evidence = observed["evidence"][0]
            row = dict(base, person=person, at=evidence["at"], quote=evidence["text"],
                       stance=observed.get("stance"), text=observed.get("follow_up"))
            subjects.setdefault(person, []).append(row)
            if row["text"]:
                questions.append(row)
    meetings.sort(key=lambda x: (bool(x["speakers"]), x["score"], len(x["speakers"]), x["date"]), reverse=True)
    tasks.sort(key=lambda x: (x["owner"] in selected, x["date"]), reverse=True)
    related = {m["id"] for m in meetings}
    issues = [x for x in review_hub.open_issues() if x["mid"] in related or x["owner"] in selected or
              relevance(x["text"])]
    changes = []
    for who, rows in subjects.items():
        rows = sorted([x for x in rows if x["stance"]], key=lambda x:x["date"], reverse=True)
        if rows:
            changes.extend(rows[:2])
    notes = []
    if vault.connection()["path"]:
        words = query | terms(" ".join(selected)) | terms(" ".join(m["title"] for m in meetings[:3]))
        try:
            scores = [(len(terms(path) & words), path) for path in vault.files()]
            notes = [path for score, path in sorted(scores, reverse=True) if score][:6]
        except (OSError, HTTPException):
            pass
    questions.sort(key=lambda x:x["date"], reverse=True)
    return dict(recent=meetings[:6], tasks=tasks[:20], issues=issues[:12], ask=questions[:8], notes=notes, changes=changes)


def router(folders, meta, result):
    routes = APIRouter(prefix="/api/briefing")

    @routes.post("")
    def brief(body: Prep):
        return prepare(body, folders, meta, result)

    @routes.get("/references")
    def references():
        rows = []
        for d in sorted(folders(), key=lambda p:p.name, reverse=True)[:40]:
            item = meta(d)
            doc = (minutes.load(d) or {}).get("data", {})
            if not doc or item.get("kind") == "video" or item.get("source") == "video":
                continue
            for k in ("decisions", "issues", "key_points", "topics", "todos"):
                for entry in doc.get(k, [])[:12]:
                    text = entry.get("text") or entry.get("task") or entry.get("summary")
                    if text:
                        rows.append(dict(id=d.name, title=item["title"], date=item["created"],
                                         text=text[:320], at=entry.get("start_sec"), kind="meet"))
        return rows

    return routes

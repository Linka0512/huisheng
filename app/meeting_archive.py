"""User-selected excerpts from a specific minutes revision, never a replacement for it."""
import datetime as dt
import hashlib
import json

from fastapi import HTTPException

import minutes
import reading


def load(d):
    try:
        return json.loads((d / "archive.json").read_text("utf-8"))
    except (FileNotFoundError, ValueError):
        return None


def choices(d, item):
    data = item["data"]
    result, counts = [], {}

    def add(kind, title, text, **fields):
        if not text or not text.strip():
            return
        record = dict(kind=kind, title=title, text=text.strip(), **fields)
        # Keep the same selection when unrelated items are reordered or tasks completed.
        stable = {k: v for k, v in record.items() if k not in ("done", "start_sec")}
        digest = hashlib.sha256(json.dumps(stable, sort_keys=True).encode()).hexdigest()
        counts[digest] = counts.get(digest, 0) + 1
        result.append(dict(key=f"{digest}:{counts[digest]}", **record))

    add("headline", "会议结论", data.get("headline"))
    for block in (data.get("summary") or "").split("\n\n"):
        add("summary", "摘要", block)
    for finding in reading.finding_items(data):
        lines = [finding.get("title"), finding.get("insight")]
        for field, label in [("impact", "影响"), ("verify", "验证")]:
            if finding.get(field):
                lines.append(f"{label}：{finding[field]}")
        lines.extend("依据：“" + ref["text"] + "”" for ref in finding["evidence"])
        at = next((ref["start"] for ref in finding["evidence"] if "start" in ref), None)
        add("findings", "有价值的发现", "\n".join(filter(None, lines)), finding=finding, start_sec=at)
    task_state = reading.progress(d, data.get("todos", []))
    for kind, title in [("decisions", "决定"), ("todos", "待办"), ("key_points", "要点"),
                        ("quotes", "金句"), ("issues", "待解决的问题"), ("topics", "议题")]:
        for i, row in enumerate(data.get(kind, [])):
            at = row.get("start_sec")
            if kind == "todos":
                add(kind, title, row.get("task"), owner=row.get("owner"), due=row.get("due"),
                    done=task_state[i]["done"], start_sec=at)
            elif kind == "topics":
                add(kind, title, "  ".join(filter(None, (row.get("title"), row.get("summary")))), start_sec=at)
            else:
                add(kind, title, row.get("text"), start_sec=at)
    return result


def archive(d, meta, revision, keys):
    import vault
    with minutes.revision_lock:
        item = minutes.load(d)
        if not item or minutes.revision_id(item) != revision:
            raise HTTPException(409, "纪要已变化，请重新打开并确认标注")
        if not isinstance(keys, list) or not keys or not all(isinstance(key, str) for key in keys):
            raise HTTPException(400, "请至少标注一条要保留的内容")
        wanted = set(keys)
        selected = [x for x in choices(d, item) if x["key"] in wanted]
        if len(selected) != len(wanted):
            raise HTTPException(409, "标注内容已变化，请刷新后重试")
        result = dict(selected=selected, revision=revision, archived_at=dt.datetime.now().isoformat(timespec="seconds"))
        result["vault_path"] = vault.archive_meeting(d, result, meta)
        draft = d / "archive.tmp"
        draft.write_text(json.dumps(result, ensure_ascii=False), encoding="utf-8")
        draft.replace(d / "archive.json")
        return result

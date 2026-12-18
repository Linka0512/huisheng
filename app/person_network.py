"""Evidence for a person's network. Only explicitly identified speakers count."""
import re
from collections import defaultdict

from fastapi import HTTPException


# A literal opening expression, not a classifier of either person's stance.
_CUES = {
    "赞同原话": re.compile(r"^(?:我(?:也|完全|非常)?)?(?:同意|认可|赞同|赞成|支持)(?:你|您|刚才|这个|这一|这点|[，。！,.!]|$)"),
    "分歧原话": re.compile(r"^(?:我(?:也|并|完全)?)?(?:反对|不同意|不赞同|不认可|不赞成)(?:你|您|刚才|这个|这一|这点|[，。！,.!]|$)"),
}


def network(name, names, folders, meta, result):
    names = set(names)
    if name not in names:
        raise HTTPException(409, "人物已变更，请刷新后重试")
    records = defaultdict(list)
    for folder in folders:
        info = meta(folder)
        if info.get("kind") == "video" or info.get("source") == "video":
            continue
        doc = result(folder) or {}
        labels = {k: v["label"] for k, v in doc.get("speakers", {}).items()
                  if v.get("label") in names and (v.get("named") or v.get("matched"))}
        if name not in labels.values():
            continue
        first, exchanges = {}, defaultdict(list)
        previous = None
        for sent in doc.get("sentences", []):
            who = labels.get(sent.get("spk"))
            text = (sent.get("text") or "").strip()
            at = sent.get("start")
            if not who or not text or not isinstance(at, (int, float)):
                previous = None
                continue
            current = dict(who=who, text=text, at=at)
            first.setdefault(who, current)
            if previous and who != previous["who"] and name in (who, previous["who"]):
                other = who if who != name else previous["who"]
                cue = ""
                if "？" not in text and "?" not in text:
                    cue = next((label for label, regex in _CUES.items() if regex.match(text)), "")
                exchanges[other].append(dict(before=previous, after=current, cue=cue))
            previous = current
        if name not in first:
            continue
        for other, line in first.items():
            if other == name:
                continue
            records[other].append(dict(id=folder.name, date=info["created"], title=info["title"],
                                       kind="meet", first=[first[name], line], turns=exchanges[other]))
    return [{"name": person, "meetings": sorted(rows, key=lambda row: row["date"], reverse=True)}
            for person, rows in records.items()]


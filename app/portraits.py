"""Read-only speech observations derived from the current speaker assignments."""
import re
from collections import Counter
from datetime import date, timedelta
from statistics import median

import minutes


CUES = {
    "提问": re.compile(r"？|\?|^(?:请问|我想问)?(?:能否|是否|怎么|为什么|如何|有没有|可不可以)|吗[，。！\s]*$"),
    "提建议": re.compile(r"建议|不妨|要不然|我们可以|可以考虑|最好是|试试看"),
    "举例说明": re.compile(r"比如|举个例|例如|打个比方|比方说"),
    "确认与核对": re.compile(r"确认一下|再核对|核实一下|我理解的是|对不对|是这个意思"),
    "表达保留": re.compile(r"不确定|我担心|有风险|未必|不能保证|还需要验证"),
    "明确跟进": re.compile(r"我负责|交给我|我来(?!自)|我再|我会|我跟进"),
}
PHRASES = re.compile(r"我的理解是|换句话说|我个人认为|我觉得|我认为|我想问|我的意思是|"
                     r"简单来说|你看|就是说|其实|然后|首先|其次|接下来|所以|比如说|比如|"
                     r"我们先|我建议|我这边|能不能|有没有|对不对|是不是")


def verified_insights(folder, name, utterances, transcript=None):
    record = minutes.load(folder) or {}
    version = record.get("analysis_source") or record.get("source")
    if version and transcript is not None and version != minutes.source_id(transcript):
        return None
    doc = record.get("data") or {}
    for item in doc.get("speaker_insights") or []:
        if not isinstance(item, dict) or item.get("name") != name:
            continue
        evidence = []
        for quote in item.get("evidence") or []:
            if not isinstance(quote, dict) or not isinstance(quote.get("text"), str):
                break
            text, at = quote["text"].strip(), quote.get("start")
            if type(at) not in (int, float) or not text:
                break
            snippet = "".join(text.split())
            match = next((u for u in utterances if abs(u["start"] - at) <= .01
                          and snippet in "".join(u["text"].split())), None)
            if not match:
                break
            original = dict(at=match["start"], text=match["text"].strip())
            if original not in evidence:
                evidence.append(original)
        else:
            fields = {k: item[k].strip() for k in ("stance", "style", "follow_up")
                      if isinstance(item.get(k), str) and item[k].strip()}
            if evidence and fields:
                return dict(**fields, evidence=evidence)
    return None


CHALLENGE = re.compile(r"不同意|不认同|凭什么|有何依据|依据是什么|没法接受|不成立|有问题|不合理|有风险|不现实|不太对|质疑|反对")
RESPONSES = {
    "追问或澄清": CUES["提问"],
    "提出下一步": re.compile(r"建议|可以先|我们先|我负责|我来(?!自)|我再|我会|我跟进"),
    "解释依据": re.compile(r"因为|数据|根据|原因|举个例|比如|例如|依据"),
    "说明不确定性": CUES["表达保留"],
    "确认收到": re.compile(r"^(对的|好的|收到|同意|理解|明白|没错|确实)"),
}


def _timing(transcript, speakers, mid):
    """Adjacent ASR rows are observable timing, not proof of whom a question addressed."""
    rows = transcript["sentences"]
    pauses, gaps, replies = [], [], []
    examples = {}
    for i, row in enumerate(rows):
        if not i or row.get("spk") not in speakers:
            continue
        prev = rows[i-1]
        if not all(isinstance(t, (int, float)) for t in [row.get("start"), prev.get("end"), prev.get("start")]):
            continue
        gap = row["start"] - prev["end"]
        if gap < -1 or gap > 10 or not prev.get("text") or not row.get("text"):
            continue
        if prev["spk"] in speakers:
            if gap >= 0:
                pauses.append(gap)
                examples.setdefault("pauses", dict(id=mid, at=prev["start"], text=prev["text"],
                                                   gap=round(gap, 2), following=row["text"]))
            continue
        gaps.append(gap)
        examples.setdefault("gaps", dict(id=mid, at=prev["start"], text=prev["text"],
                                         gap=round(gap, 2), following=row["text"]))
        if gap < 0:
            continue
        if CHALLENGE.search(prev["text"]):
            kind = "challenge"
        elif CUES["提问"].search(prev["text"]):
            kind = "question"
        else:
            continue
        style = next((k for k, rx in RESPONSES.items() if rx.search(row["text"])), "其他表述")
        replies.append(dict(kind=kind, style=style, gap=round(gap, 2),
                            prompt=dict(id=mid, at=prev["start"], text=prev["text"]),
                            answer=dict(id=mid, at=row["start"], text=row["text"])))
    return dict(pauses=pauses, gaps=gaps, replies=replies, examples=examples)


def _deep(meetings, timelines, me):
    responses = [r for m in meetings for r in timelines[m["id"]]["replies"]]
    result = {"responses": {}}
    for field in ("pauses", "gaps"):
        times = [t for sample in timelines.values() for t in sample[field]]
        if times:
            examples = [timelines[m["id"]]["examples"][field] for m in meetings
                        if field in timelines[m["id"]]["examples"]][:3]
            result[field] = dict(count=len(times), median=round(median(times), 2), examples=examples)
    for kind in ("challenge", "question"):
        items = [i for i in responses if i["kind"] == kind]
        if not items:
            continue
        counts = Counter(i["style"] for i in items)
        label, count = counts.most_common(1)[0]
        supporting = [i for i in items if i["style"] == label]
        other = [i for i in items if i["style"] != label]
        # Show a hypothesis only when a majority repeats across distinct meetings.
        repeated = count > len(items)/2 and label != "其他表述" and len({i["answer"]["id"] for i in supporting}) >= 2
        examples = list({i["answer"]["id"]: i for i in supporting}.values())[:3] if repeated else items[:4]
        result["responses"][kind] = dict(count=len(items), matching=count, label=label if repeated else "",
                                          examples=examples, contrasts=other[:2] if repeated else [])
    if me:
        weeks = {}
        for m in meetings:
            try:
                day = date.fromisoformat(m["date"][:10])
            except ValueError:
                continue
            week = (day-timedelta(days=day.weekday())).isoformat()
            entry = weeks.setdefault(week, dict(count=0, seconds=0, questions=0, follow=0, entries=[]))
            entry["count"] += m["count"]
            entry["seconds"] += m["seconds"]
            entry["questions"] += m["questions"]
            entry["follow"] += m["cues"]["明确跟进"]
            entry["entries"].append(dict(id=m["id"], at=m["first"], text=m["title"],
                                         questions=m["questions"], follow=m["cues"]["明确跟进"]))
        result["weeks"] = weeks
    return result


def portrait(name, folders, meta, result, *, deep=False, me=False):
    meetings = []
    timelines = {}
    seen = Counter()
    patterns = {}
    phrases = {}
    for folder in folders:
        transcript = result(folder) or {}
        speakers = {k for k, v in transcript.get("speakers", {}).items()
                    if v.get("label") == name and (v.get("matched") or v.get("named"))}
        if not speakers:
            continue
        utterances = [u for u in transcript.get("sentences", []) if u.get("spk") in speakers
                      and u.get("text", "").strip() and isinstance(u.get("start"), (int, float))]
        if not utterances:
            continue
        item = meta(folder)
        video = item.get("kind") == "video" or item.get("source") == "video"
        row = dict(id=folder.name, date=item["created"], title=item["title"], kind="video" if video else "meet",
                   tab="read" if video else "people", count=len(utterances), chars=0,
                   seconds=0, first=utterances[0]["start"], questions=0)
        insight = verified_insights(folder, name, utterances, transcript)
        if insight:
            row["insight"] = insight
        else:
            sample = next((u for u in utterances if len(u["text"].strip()) >= 8), utterances[0])
            row["sample"] = dict(at=sample["start"], text=sample["text"].strip())
        counts = Counter()
        for u in utterances:
            text = u["text"].strip()
            row["chars"] += sum(c.isalnum() for c in text)
            row["seconds"] += max(0, u.get("end", u["start"]) - u["start"])
            for label, regex in CUES.items():
                if regex.search(text):
                    counts[label] += 1
                    patterns.setdefault(label, {}).setdefault(folder.name, dict(at=u["start"], text=text))
            for phrase in set(PHRASES.findall(text)):
                seen[phrase] += 1
                phrases.setdefault(phrase, {}).setdefault(folder.name, dict(at=u["start"], text=text))
        row["questions"] = counts["提问"]
        row["cues"] = counts
        if deep and not video:
            timelines[folder.name] = _timing(transcript, speakers, folder.name)
        meetings.append(row)
    meetings.sort(key=lambda r: r["date"], reverse=True)

    def observations(examples, totals, minimum):
        rows = []
        for label, sources in examples.items():
            if len(sources) < minimum:
                continue
            evidence = [dict(id=m["id"], **sources[m["id"]]) for m in meetings if m["id"] in sources][:3]
            rows.append(dict(label=label, count=totals[label], coverage=len(sources), evidence=evidence))
        return sorted(rows, key=lambda r: (-r["coverage"], -r["count"], r["label"]))

    total = sum((m["cues"] for m in meetings), Counter())
    report = dict(meetings=meetings, patterns=observations(patterns, total, 1),
                  phrases=observations(phrases, seen, 2)[:6])
    if deep:
        report["deep"] = _deep([m for m in meetings if m["id"] in timelines], timelines, me)
    return report

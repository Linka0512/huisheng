"""脑暴：对着电脑把想法一股脑说出来，AI 隔一段时间把思路整理成导图 / 逻辑图，并指出逻辑漏洞。

数据：data/brainstorm/<id>/session.json（+ 每次开口录下的 audio_N.wav）
- lines：语音 / 打字记录 [{id, t, text, src}]
- nodes：画布 [{id, label, note, parent, mode(list|chain), pinned, round}]，只有一个根（parent 为空）
- questions：AI 发现的问题 [{id, text, node, status(open|dismissed|resolved), round}]
固定（pinned）的节点是用户确认过的信息：AI 不能改、不能删、不能挪，只能往下面挂新内容。
"""
import datetime as dt
import difflib
import json
import os
import threading
import uuid
from pathlib import Path

import llm
import meeting_context
from config import data_path

DIR = data_path("brainstorm")
DIR.mkdir(parents=True, exist_ok=True)
_lock = threading.RLock()

SCHEMA = {
    "type": "object",
    "properties": {
        "title": {"type": "string", "description": "这次脑暴的名字，不超过 16 个字"},
        "nodes": {"type": "array", "description": "整张图的全部节点（包括没变的和固定的）", "items": {
            "type": "object", "properties": {
                "id": {"type": "string", "description": "已有节点用原来的 id；新节点用 new1、new2…"},
                "label": {"type": "string", "description": "节点文字，简短，不超过 20 个字"},
                "note": {"type": "string", "description": "补充说明，不超过 60 个字；没有就留空字符串"},
                "parent": {"type": "string", "description": "父节点 id；根节点留空字符串"},
                "mode": {"type": "string", "enum": ["list", "chain"],
                         "description": "它的子节点怎么排：并列用 list（导图）；有先后、因果、步骤用 chain（按顺序连成链路）"},
            }, "required": ["id", "label", "note", "parent", "mode"], "additionalProperties": False}},
        "resolved": {"type": "array", "items": {"type": "string"}, "description": "用户已经回答或不再成立的问题 id"},
        "questions": {"type": "array", "description": "这一轮新发现的问题，最多 3 条", "items": {
            "type": "object", "properties": {
                "text": {"type": "string", "description": "具体的问题，一句话，不超过 50 个字"},
                "node": {"type": "string", "description": "相关节点的 id（可以是 new1 这类新节点）"},
            }, "required": ["text", "node"], "additionalProperties": False}},
    },
    "required": ["title", "nodes", "resolved", "questions"],
    "additionalProperties": False,
}

SYSTEM = """你是用户的脑暴助手。用户对着电脑把脑子里的想法一段一段说出来（语音识别成文字，可能有错字、口头禅和重复），
思路常常是跳跃的。你的工作是把这些想法整理成一张结构图，并像一个敏锐的同伴一样指出思路里的漏洞。

整理成图：
- 只有一个根节点（parent 为空），是这次脑暴的核心主题；其余每个节点都挂在某个父节点下面。
- 输出整张图的全部节点。已有节点必须沿用原来的 id；新节点的 id 用 new1、new2……
- 结构要稳定：已有的节点和层级尽量不动，只在新内容确实需要时调整；不要为了好看重排、改写已有节点。
- 标了 pinned 的节点是用户确认过的：它的 label、note、parent 一个字都不能改，也不能删；可以给它加子节点。
- 用户删掉过的内容不要再加回来。
- 每个节点的 mode 决定它的子节点怎么画：几件并列的事用 list（导图）；有先后顺序、因果、步骤、流程的用 chain（子节点按顺序排列，画成箭头链路）。
- 节点文字要短（像便签），把同一个意思合并，去掉口头禅；不要编造用户没说过的内容。

找漏洞（questions）：
- 找真正影响结论的问题：前后矛盾、推理跳步、缺少的前提或条件、没想清楚的“谁来做 / 钱从哪来 / 怎么衡量”、过于模糊的说法。
- 每轮最多 3 条，问得具体，挂到最相关的节点上；没有就给空数组，不要为了提问而提问。
- 不要重复已经问过、被忽略过的问题。用户的新发言已经回答了的，把那个问题的 id 放进 resolved。"""


def _now():
    return dt.datetime.now().isoformat(timespec="seconds")


def path(sid):
    if not sid or Path(sid).name != sid or sid in {".", ".."}:
        raise ValueError("无效的脑暴记录")
    return DIR / sid / "session.json"


def load(sid):
    with _lock:
        try:
            s = json.loads(path(sid).read_text(encoding="utf-8"))
            changed = meeting_context.upgrade(s)
            if sid not in round_active and s.get("table_rounds"):
                from roundtable_agents import recover
                changed = recover(s) or changed
            if changed:
                save(s)
            return s
        except (OSError, ValueError):
            return None


def save(s):
    with _lock:
        s["updated"] = _now()
        f = path(s["id"])
        f.parent.mkdir(parents=True, exist_ok=True)
        tmp = f.with_suffix(".tmp")
        tmp.write_text(json.dumps(s, ensure_ascii=False, indent=2), encoding="utf-8")
        tmp.replace(f)
    return s


def update_fields(sid, **fields):
    with _lock:
        s = load(sid)
        if s:
            s.update(fields)
            return save(s)


def new(title="", kind="brainstorm", roster_from=None):
    sid = dt.datetime.now().strftime("%Y%m%d-%H%M%S-") + uuid.uuid4().hex[:4]
    s = {"id": sid, "title": title or "", "title_by": "user" if title else "", "created": _now(), "updated": _now(),
         "lines": [], "nodes": [], "questions": [], "deleted": [], "rounds": 0, "seq": 0, "organized_upto": 0,
         "recorded": 0.0, "audio_n": 0}
    s["kind"] = kind
    if kind == "roundtable" and isinstance(roster_from, str) and roster_from:
        previous = load(roster_from) or {}
        for field in ("table_seats", "table_host_config"):
            if field in previous:
                s[field] = previous[field]
    return save(s)


def listing(kind=""):
    out = []
    for d in DIR.iterdir():
        s = load(d.name) if d.is_dir() else None
        if s:
            native = s.get("kind", "brainstorm")
            has_table = native == "roundtable" or s.get("table_round") or s.get("table_seats") or any(x.get("turn") for x in s["lines"])
            if kind == "roundtable" and not has_table or kind == "brainstorm" and native == "roundtable":
                continue
            studio = s.get("studio") or {}
            out.append({"id": s["id"], "kind": native, "table_round": s.get("table_round", 0),
                        "parent": studio.get("parent", ""), "source_line": studio.get("source_line", ""),
                        "title": s["title"] or ("未命名圆桌" if kind == "roundtable" or native == "roundtable" else "未命名脑暴"), "created": s["created"],
                        "updated": s.get("updated", s["created"]), "nodes": len(s["nodes"]),
                        "ideas": len(s.get("divergence", {}).get("ideas", s["nodes"])),
                        "pinned": sum(1 for n in s["nodes"] if n.get("pinned")), "lines": len(s["lines"])})
    return sorted(out, key=lambda x: x["updated"], reverse=True)


def reference_meetings(sid, title, refs, remove=()):
    with _lock:
        session = load(sid) if sid else new(title)
        if not session:
            return None
        current = {(r["kind"], r["id"]): r for r in session.get("meeting_refs", [])}
        for ref in refs:
            current[(ref["kind"], ref["id"])] = ref
        for key in remove:
            current.pop(key, None)
        session["meeting_refs"] = list(current.values())
        return save(session)


def delete(sid):
    import shutil
    with _lock:
        session = load(sid)
        if not session or session["id"] != sid:
            raise KeyError(sid)
        if table_running(session):
            raise ValueError("AI 正在讨论，结束后才能删除")
        if any(x["parent"] == sid for x in listing("roundtable")):
            raise ValueError("这场讨论还有深聊分支，请先处理分支")
        shutil.rmtree(path(sid).parent)


def _id(s, prefix):
    s["seq"] = s.get("seq", 0) + 1
    return f"{prefix}{s['seq']}"


# ------------------------------------------------------------------ 记录
def add_line(sid, text, t=0.0, src="voice"):
    with _lock:
        s = load(sid)
        text = (text or "").strip()
        if not s or not text:
            return None
        ln = {"id": _id(s, "l"), "t": round(t, 1), "text": text, "src": src}
        s["lines"].append(ln)
        if not s["title"] and s.get("kind", "brainstorm") == "brainstorm" and src == "text":
            s["title"] = text.splitlines()[0][:24]
        save(s)
        return ln


def append_import(sid, source, name, result):
    """和会话的最新内容合并，一次写入原音频索引和全部转写。"""
    with _lock:
        s = load(sid)
        if not s:
            raise FileNotFoundError("没有这次脑暴")
        offset = float(s.get("recorded") or 0)
        filename = f"import_{uuid.uuid4().hex}{source.suffix}"
        for start, text in result["segments"]:
            s["lines"].append({"id": _id(s, "l"), "t": round(offset + start, 1),
                               "text": text, "src": "import", "source": filename})
        s.setdefault("imports", []).append({"name": name, "file": filename, "t": offset,
                                           "duration": result["duration"]})
        s["recorded"] = round(offset + result["duration"], 1)
        target = DIR / sid / filename
        source.replace(target)
        try:
            save(s)
        except Exception:
            target.unlink(missing_ok=True)
            raise


def edit_line(sid, lid, text):
    import roundtable_host
    with _lock:
        s = load(sid)
        for ln in s["lines"]:
            if ln["id"] == lid:
                roundtable_host.on_edit(s, ln, text.strip())
                if text.strip():
                    ln["text"] = text.strip()
                else:
                    s["lines"].remove(ln)
                break
        return save(s)


def pending_chars(s):
    """上次整理后新说了多少字。"""
    return sum(len(ln["text"]) for ln in s["lines"][s.get("organized_upto", 0):])


# 圆桌每个席位独立调用模型，每次发言随即写盘，并成为下一位的上下文。
round_active = set()


def table_running(s):
    run = s.get("table_rounds", {}).get(str(s.get("table_round")), {})
    return s["id"] in round_active or run.get("phase") in ("independent", "review", "synthesis")


def line_author(line):
    if line.get("src") == "ai":
        return f"圆桌 AI · {line['role']}（{line['model']}）"
    return "用户"


def table_message(sid, text, request_id):
    """可在席位发言期间插话。网络重试时同一条发言只写一次。"""
    with _lock:
        session = load(sid)
        if not session:
            raise KeyError(sid)
        if any(x.get("request_id") == request_id for x in session["lines"]):
            return
        turn = session.get("table_round", 0) + int(not table_running(session))
        session["lines"].append({"id": _id(session, "l"), "t": session["recorded"], "src": "text",
                                 "turn": turn, "text": text, "request_id": request_id, "table_seen": False})
        save(session)


def prepare_turn(session, topic, memory, options):
    """Prepare the same next turn for a read-only preview and a saved discussion."""
    turn = session.get("table_round", 0) + 1
    session["table_round"] = turn
    rounds = session.setdefault("table_rounds", {})
    previous = rounds.get(str(turn - 1), {})
    # Only legacy callers use the old persistent memory cutoff.
    scope = options.get("scope")
    boundary = (0 if scope else previous.get("boundary", 0)) if memory else turn
    run = rounds[str(turn)] = {**options, "memory": memory, "boundary": boundary}
    if not memory:
        for line in session["lines"]:
            if line.get("turn", 0) < turn and line.get("table_seen") is False:
                line.pop("table_seen")
                line["table_skipped"] = True
    if topic:
        session["lines"].append({"id": _id(session, "l"), "t": session["recorded"], "src": "text",
                                 "text": topic, "turn": turn})
    return run


def configure_table(sid, seats, topic, start, memory=True, host_config=None, host=None, options=None):
    with _lock:
        session = load(sid)
        if not session:
            raise KeyError(sid)
        if table_running(session):
            raise ValueError("这次脑暴的圆桌正在讨论")
        session["table_seats"] = seats
        if host_config is not None:
            session["table_host_config"] = host_config
        if start:
            run = prepare_turn(session, topic, memory, options or {})
            agents = {}
            for seat in seats:
                status = "waiting" if seat["speak"] else "listening"
                agents[seat["id"]] = {"phase": "independent", "status": status if seat["enabled"] else "off"}
            run.update(seats=seats, phase="independent", agents=agents, owner_pid=os.getpid(),
                       host={**(host or {}), "status": "waiting"})
            session["table_errors"] = []
        save(session)
        if start:
            round_active.add(sid)


# ------------------------------------------------------------------ 画布编辑（用户手动）
def _children(s, nid):
    return [n for n in s["nodes"] if n.get("parent") == nid]


def edit_node(sid, nid, **kw):
    with _lock:
        s = load(sid)
        n = next((x for x in s["nodes"] if x["id"] == nid), None)
        if not n:
            return None
        for k in ("label", "note"):
            if k in kw and kw[k] is not None:
                limit = 160 if k == "note" else 120
                n[k] = str(kw[k]).strip()[:limit]
        if "mode" in kw and kw["mode"] in ("list", "chain"):
            n["mode"] = kw["mode"]
        if "pinned" in kw:
            n["pinned"] = bool(kw["pinned"])
            if n["pinned"]:                       # 固定一个节点，它到根的这条路也一起保住
                p = n.get("parent")
                while p:
                    pn = next((x for x in s["nodes"] if x["id"] == p), None)
                    if not pn:
                        break
                    pn["keep"] = True
                    p = pn.get("parent")
        if "parent" in kw and kw["parent"] and kw["parent"] != nid:
            ids, p = {nid}, kw["parent"]
            while p:                              # 不能挪到自己的子孙下面
                if p in ids:
                    break
                pn = next((x for x in s["nodes"] if x["id"] == p), None)
                p = pn.get("parent") if pn else None
            else:
                n["parent"] = kw["parent"]
        return save(s)


def add_node(sid, parent, label, note=""):
    with _lock:
        s = load(sid)
        if not s:
            return None
        label = (label or "").strip()[:120]
        if not label:
            return s
        if not s["nodes"]:
            parent = ""
        elif not any(x["id"] == parent for x in s["nodes"]):
            parent = next(x["id"] for x in s["nodes"] if not x.get("parent"))
        s["nodes"].append({"id": _id(s, "n"), "label": label, "note": (note or "").strip()[:160], "parent": parent, "mode": "list",
                           "pinned": True, "round": s["rounds"], "by": "user"})
        return save(s)


def delete_node(sid, nid):
    """删掉一个节点：它的子节点挂到它的父节点上（固定的内容不会跟着丢）。"""
    with _lock:
        s = load(sid)
        n = next((x for x in s["nodes"] if x["id"] == nid), None)
        if not n:
            return s
        if not n.get("parent"):                  # 删根：第一个子节点当新根
            kids = _children(s, nid)
            if kids:
                kids[0]["parent"] = ""
                for k in kids[1:]:
                    k["parent"] = kids[0]["id"]
        else:
            for k in _children(s, nid):
                k["parent"] = n["parent"]
        s["nodes"].remove(n)
        s["deleted"] = (s.get("deleted", []) + [n["label"]])[-40:]
        for q in s["questions"]:
            if q.get("node") == nid:
                q["node"] = n.get("parent") or ""
        return save(s)


def set_question(sid, qid, status):
    with _lock:
        s = load(sid)
        for q in s["questions"]:
            if q["id"] == qid and status in ("open", "dismissed", "resolved"):
                q["status"] = status
        return save(s)


# ------------------------------------------------------------------ AI 整理
def _clock(t):
    t = int(t or 0)
    return f"{t // 60:02d}:{t % 60:02d}"


def _prompt(s):
    upto = s.get("organized_upto", 0)
    lines = []
    for i, ln in enumerate(s["lines"]):
        if i == upto and upto:
            lines.append("—— 以下是上次整理之后新说的 ——")
        lines.append(f"[{_clock(ln['t'])}] {line_author(ln)}：{ln['text']}")
    canvas = [{"id": n["id"], "label": n["label"], "note": n.get("note", ""), "parent": n.get("parent", ""),
               "mode": n.get("mode", "list"), **({"pinned": True} if n.get("pinned") else {})} for n in s["nodes"]]
    openq = [{"id": q["id"], "text": q["text"], "node": q.get("node", "")} for q in s["questions"] if q["status"] == "open"]
    oldq = [q["text"] for q in s["questions"] if q["status"] != "open"][-30:]
    u = "<脑暴记录>\n" + "\n".join(lines) + "\n</脑暴记录>\n圆桌 AI 的发言是待评估的建议，整理时保留其建议性质。\n\n"
    u += "<当前画布>\n" + (json.dumps(canvas, ensure_ascii=False) if canvas else "（还是空的）") + "\n</当前画布>\n\n"
    if openq:
        u += "<还没解决的问题>\n" + json.dumps(openq, ensure_ascii=False) + "\n</还没解决的问题>\n\n"
    if oldq:
        u += "<已经问过的问题，不要再问>\n" + "\n".join(oldq) + "\n</已经问过的问题，不要再问>\n\n"
    if s.get("deleted"):
        u += "<用户删掉的内容，不要再加回来>\n" + "、".join(s["deleted"]) + "\n</用户删掉的内容，不要再加回来>\n\n"
    return u + "请更新这张图，并找出思路里的漏洞。"


def _similar(a, b):
    a = "".join(c for c in a.lower() if c.isalnum())
    b = "".join(c for c in b.lower() if c.isalnum())
    return bool(a and b) and (a in b or b in a or difflib.SequenceMatcher(None, a, b).ratio() >= 0.6)


def merge(s, data):
    """把模型给的新图合进当前画布：守住固定的节点，保持已有节点的顺序和 id。"""
    prev = {n["id"]: n for n in s["nodes"]}
    out, idmap = {}, {}
    rnd = s["rounds"]
    for n in data.get("nodes", []):
        oid = str(n.get("id") or "").strip()
        if not oid or not str(n.get("label", "")).strip():
            continue
        if oid in prev and oid not in idmap.values():
            nid = oid
        else:
            nid = _id(s, "n")
        idmap[oid] = nid
        old = prev.get(nid, {})
        out[nid] = {"id": nid, "label": str(n["label"]).strip()[:60], "note": str(n.get("note") or "").strip()[:160],
                    "parent": str(n.get("parent") or "").strip(), "mode": "chain" if n.get("mode") == "chain" else "list",
                    "pinned": bool(old.get("pinned")), "round": old.get("round", rnd), "by": old.get("by", "ai"),
                    **({"keep": True} if old.get("keep") else {})}
    for n in out.values():
        n["parent"] = idmap.get(n["parent"], n["parent"])
    # 固定的节点、以及它们到根的路径：原样保留
    for nid, old in prev.items():
        if old.get("pinned") or old.get("keep"):
            keep = out.get(nid, {})
            out[nid] = {**old, **({"mode": keep["mode"]} if keep and not old.get("pinned") else {})}
    # 合法化：只能有一个根；父节点不存在就挂到根；去掉环
    roots = [n for n in out.values() if not n["parent"] or n["parent"] not in out]
    old_root = next((n["id"] for n in s["nodes"] if not n.get("parent")), None)
    root = next((n for n in roots if n["id"] == old_root), None) or next((n for n in roots if not n["parent"]), None) \
        or (roots[0] if roots else None)
    if root:
        root["parent"] = ""
        for n in roots:
            if n is not root:
                n["parent"] = root["id"]
        for n in out.values():
            seen, p = set(), n["id"]
            while p and p not in seen:
                seen.add(p)
                p = out[p]["parent"] if p in out else ""
            if p:                                  # 有环
                n["parent"] = root["id"] if n is not root else ""
    order = [nid for nid in prev if nid in out] + [nid for nid in out if nid not in prev]
    s["nodes"] = [out[i] for i in order]
    # 问题
    for rid in data.get("resolved", []) or []:
        for q in s["questions"]:
            if q["id"] == rid and q["status"] == "open":
                q["status"] = "resolved"
    added = 0
    for q in data.get("questions", []) or []:
        text = str(q.get("text") or "").strip()
        if not text or added >= 3 or any(_similar(text, x["text"]) for x in s["questions"]):
            continue
        node = idmap.get(str(q.get("node") or ""), str(q.get("node") or ""))
        s["questions"].append({"id": _id(s, "q"), "text": text[:120], "node": node if node in out else "",
                               "status": "open", "round": rnd})
        added += 1
    if data.get("title") and s.get("title_by") != "user":
        s["title"] = str(data["title"]).strip()[:24]
        s["title_by"] = "ai"
    return s


def organize(sid, provider):
    """整理一轮。返回更新后的会话。"""
    with _lock:
        s = load(sid)
        if not s:
            raise llm.LLMError("没有这次脑暴")
        upto = len(s["lines"])
    background = meeting_context.material(s)
    ideas = s.get("divergence", {}).get("ideas")
    if not s["lines"] and not background and not s["nodes"] and not ideas:
        raise llm.LLMError("没有可整理的内容，请补充想法或引用有文字稿的会议")
    prompt = _prompt(s)
    if ideas:
        prompt += "\n\n发散点子、连接和讨论，属于待评估的构想：\n" + json.dumps(s["divergence"], ensure_ascii=False)
    if background:
        prompt += "\n\n引用的会议背景（与本次讨论相关时使用，保留来源）：\n" + background
    try:
        data, _ = llm.call(provider, SYSTEM, [{"role": "user", "content": prompt}], SCHEMA, max_tokens=32000,
                           purpose="脑暴", cache=True)
    except llm.Truncated:
        data, _ = llm.call(provider, SYSTEM, [{"role": "user", "content": prompt}], SCHEMA, max_tokens=64000,
                           purpose="脑暴", cache=True)
    with _lock:
        s = load(sid)                              # 整理期间用户可能又说了话、改了画布：在最新的基础上合并
        s["rounds"] = s.get("rounds", 0) + 1
        merge(s, data)
        s["organized_upto"] = upto
        s["last_round"] = _now()
        return save(s)


# ------------------------------------------------------------------ 导出
def markdown(s):
    kids = {}
    for n in s["nodes"]:
        kids.setdefault(n.get("parent", ""), []).append(n)
    md = [f"# {s['title'] or '脑暴'}", "", f"> {s['created'][:16].replace('T', ' ')} · ⭐ 是确认过的内容", ""]

    def walk(n, depth):
        mark = "⭐ " if n.get("pinned") else ""
        note = f"（{n['note']}）" if n.get("note") else ""
        md.append("  " * depth + f"- {mark}{n['label']}{note}")
        ch = kids.get(n["id"], [])
        if n.get("mode") == "chain" and ch:
            md.append("  " * (depth + 1) + "- " + " → ".join(("⭐ " if c.get("pinned") else "") + c["label"] for c in ch))
            for c in ch:
                for g in kids.get(c["id"], []):
                    walk(g, depth + 2)
        else:
            for c in ch:
                walk(c, depth + 1)

    for r in kids.get("", []):
        walk(r, 0)
    openq = [q for q in s["questions"] if q["status"] == "open"]
    if openq:
        md += ["", "## 还没想清楚的问题", ""] + [f"- [ ] {q['text']}" for q in openq]
    md += ["", "## 原话", ""] + [f"- `{_clock(ln['t'])}` {line_author(ln)}：{ln['text']}" for ln in s["lines"]]
    if s.get("divergence", {}).get("ideas"):
        import divergence
        md += ["", divergence.markdown(s["divergence"])]
    if s.get("idea_review"):
        md += ["", "## 原话分析"]
        for f in s["idea_review"]["findings"]:
            md += ["", f"### {f['kind']} · {f['title']}", f["reason"]]
            for c in f["citations"]:
                at = " " + _clock(c["t"]) if "t" in c else ""
                md.append(f"> {c['label']}{at}：{c['quote']}")
        if not s["idea_review"]["findings"]:
            md.append("未找到依据充分的结论。")
    return "\n".join(md)

"""发散工作区：独立的点子、双向关联、有向依赖，以及每个点子的讨论。"""
import json
import uuid
from contextlib import contextmanager

import brainstorm
import llm

busy = set()


def snapshot(s):
    if "divergence" in s:
        return s["divergence"]
    # 老记录第一次打开时，以已有大纲中的想法作为起点，不改原来的树。
    ideas = [{"id": n["id"], "label": n["label"], "note": n.get("note", ""),
              "theme": "已有想法", "by": "outline", "comments": []} for n in s.get("nodes", [])]
    ids = {n["id"] for n in ideas}
    links = [{"id": "outline-" + n["id"], "source": n["parent"], "target": n["id"],
              "kind": "related", "note": "来自原大纲中的上下级关系"}
             for n in s.get("nodes", []) if n.get("parent") in ids and n["parent"] != n["id"]]
    return {"ideas": ideas, "links": links, "round": 0}


@contextmanager
def editing(sid):
    with brainstorm._lock:
        s = brainstorm.load(sid)
        if not s:
            raise KeyError(sid)
        graph = snapshot(s)
        yield graph
        s["divergence"] = graph
        brainstorm.save(s)


def clean(data, name):
    value = data.get(name, "")
    return value.strip() if isinstance(value, str) else ""


def add_link(graph, source, target, kind, note):
    ids = {n["id"] for n in graph["ideas"]}
    if source not in ids or target not in ids or source == target:
        raise ValueError("请选择两个不同的点子")
    if kind not in ("related", "before"):
        raise ValueError("请选择关联或前置依赖")
    if kind == "related":
        source, target = sorted((source, target))
    if any((x["source"], x["target"], x["kind"]) == (source, target, kind) for x in graph["links"]):
        return
    if kind == "before":
        pending, visited = [target], set()
        while pending:
            current = pending.pop()
            if current == source:
                raise ValueError("这条依赖会形成循环，请检查先后顺序")
            if current not in visited:
                visited.add(current)
                pending.extend(x["target"] for x in graph["links"] if x["kind"] == "before" and x["source"] == current)
    graph["links"].append({"id": uuid.uuid4().hex, "source": source, "target": target, "kind": kind, "note": note})


def mutate(sid, body):
    op, key = clean(body, "op"), clean(body, "id")
    with editing(sid) as graph:
        if op == "link":
            add_link(graph, clean(body, "source"), clean(body, "target"), clean(body, "kind"), clean(body, "note"))
        elif op == "unlink":
            graph["links"] = [e for e in graph["links"] if e["id"] != key]
        elif op in ("add", "edit", "comment", "remove", "keep"):
            idea = next((n for n in graph["ideas"] if n["id"] == key), None)
            if op != "add" and not idea:
                raise ValueError("这个点子已删除")
            if op == "keep":
                idea["kept"] = body.get("kept") is True
            elif op == "comment":
                text = clean(body, "text")
                if not text:
                    raise ValueError("请填写讨论内容")
                idea["comments"].append(text)
            elif op == "remove":
                graph["ideas"].remove(idea)
                graph["links"] = [e for e in graph["links"] if key not in (e["source"], e["target"])]
            else:
                label = clean(body, "label")
                if not label:
                    raise ValueError("请填写点子名称")
                if op == "add":
                    idea = {"id": uuid.uuid4().hex, "by": "user", "comments": []}
                    graph["ideas"].append(idea)
                idea.update(label=label, theme=clean(body, "theme"), note=clean(body, "note"))
        else:
            raise ValueError("无法识别这个操作")


def schema_item(names):
    props = {name: {"type": "string"} for name in names.split()}
    if "kind" in props:
        props["kind"]["enum"] = ["related", "before"]
    return {"type": "array", "items": {"type": "object", "properties": props, "required": list(props),
                                        "additionalProperties": False}}


SCHEMA = {"type": "object", "properties": {"ideas": schema_item("id label theme note focus_reason"),
          "links": schema_item("source target kind note")}, "required": ["ideas", "links"], "additionalProperties": False}
SYSTEM = """你是参与脑暴的创意伙伴。请主动提出新点子，而非仅重述已有发言。参考会议材料、圆桌讨论、
手动点子、评论与本轮方向，试着换角度、反向假设或把两个主题结合起来。若指定了焦点，优先回应它和它的评论。
输出本轮增量，一般提出 2–5 个具体可讨论的点子，每项有简洁的标题、主题和一句说明。区分资料事实与构想。
不要给点子指定父节点。为真实相关的点子给出跨主题关系并解释为什么；related 表示可组合或互相启发，
before 表示 source 是 target 的前置条件。不能确定前后时用 related。同一点子可以连接多个主题。
旧点子使用输入的 id，新点子临时使用 new1、new2 等。不重复已有点子或关系。
指定焦点时，沿至少两个不同角度提出新点子（比如可行的试验、反例、应用场景或组合），
每个新点子的 focus_reason 写明它与该焦点之间的具体联系，并在 links 中连到焦点；
有意义时也连接已有的其他点子。没有焦点时 focus_reason 留空。"""


ANGLES = {
    "换位思考": "换成一个容易被忽略的具体当事人，从他遇到的阻力出发，改变方案。",
    "反过来想": "点出原想法依赖的一个隐含前提，给出它不成立的情境和另一条路。",
    "连接线索": "把材料中两条分散的线索组合成新做法，解释联系。若只有一条，借用其他领域的机制，明确这是类比。",
    "最小实验": "用现有资源设计一个具体小实验，说清观察什么结果会改变判断。",
}
EXPLORE_SCHEMA = {"type": "object", "properties": {
    key: {"type": "object", "properties": {field: {"type": "string"} for field in ("title", "idea", "question")},
          "required": ["title", "idea", "question"], "additionalProperties": False}
    for key in ANGLES}, "required": list(ANGLES), "additionalProperties": False}
EXPLORE_SYSTEM = """你和用户一起想点子。围绕最新输入或所选方向，从四个角度各提出一种不同的可能。
title 用一句短话说出具体做法，idea 用两句口语解释它与原想法的联系及新意，question 提一个能推动下一步的具体问题。
四个方向必须能分别尝试，避免换词复述、抽象口号、泛泛建议和重复旧点子。新设想要与材料事实区分，不能编造原话。
用户选定某一点时，要在该点上再往前一步。输出中文。\n""" + "\n".join(
    f"{key}：{value}" for key, value in ANGLES.items())


def explore(sid, session, graph, focus, provider, background):
    lines = [line["text"] for line in session["lines"] if line.get("src") != "meeting"]
    if not (lines or background or graph["ideas"]):
        raise ValueError("先写下一个想法，或引用会议")
    text = "\n".join(lines)
    context = {"本轮焦点": focus, "会议背景": background,
               "原始想法": text if len(text) <= 16000 else text[:6000] + "\n…中间节选…\n" + text[-10000:],
               "已有方向": [n["label"] for n in graph["ideas"][-60:]],
               "保留的点子": [n["note"] for n in graph["ideas"] if n.get("kept")][-12:]}
    result, _ = llm.call(provider, EXPLORE_SYSTEM, [{"role": "user", "content": json.dumps(context, ensure_ascii=False)}],
                         EXPLORE_SCHEMA, max_tokens=4500, purpose="发散脑暴")
    with editing(sid) as current:
        if focus and not any(n["id"] == focus["id"] for n in current["ideas"]):
            raise ValueError("所选点子已删除，请重新选择")
        existing = {n["label"].casefold() for n in current["ideas"]}
        current["round"] += 1
        for angle in ANGLES:
            item = result.get(angle) if isinstance(result, dict) else None
            if not isinstance(item, dict) or not all(clean(item, k) for k in ("title", "idea", "question")):
                raise ValueError("模型返回的方向不完整，请重试")
            label = clean(item, "title")
            if label.casefold() in existing:
                raise ValueError("模型返回了重复点子，请重试或补充一个条件")
            existing.add(label.casefold())
            idea = {"id": uuid.uuid4().hex, "label": label, "theme": angle, "note": clean(item, "idea"),
                    "question": clean(item, "question"), "by": provider["model"], "comments": [],
                    "round": current["round"], "origin": focus["label"] if focus else ""}
            current["ideas"].append(idea)
            if focus:
                add_link(current, focus["id"], idea["id"], "related", idea["note"])


def generate(sid, body, provider):
    from meeting_context import material
    with brainstorm._lock:
        session = brainstorm.load(sid)
        if not session:
            raise KeyError(sid)
        if sid in busy:
            raise ValueError("这一轮发散还在进行")
        busy.add(sid)
    try:
        old = snapshot(session)
        focus = clean(body, "focus")
        focus_idea = next((n for n in old["ideas"] if n["id"] == focus), None)
        if focus and not focus_idea:
            raise ValueError("这个焦点已被删除，请重新选择")
        if body.get("op") == "explore":
            return explore(sid, session, old, focus_idea, provider, material(session))
        context = {"主题": session.get("title"), "本轮方向": clean(body, "direction"), "焦点点子": focus_idea,
                   "点子与关联": old, "会议背景": material(session),
                   "讨论": [{"作者": brainstorm.line_author(x), "内容": x["text"]} for x in session["lines"]
                          if x.get("src") != "meeting"]}
        result, _ = llm.call(provider, SYSTEM, [{"role": "user", "content": json.dumps(context, ensure_ascii=False)}],
                             SCHEMA, max_tokens=6000, purpose="发散脑暴")
        with editing(sid) as graph:
            old_ids = {n["id"] for n in old["ideas"]}
            remap = {n["id"]: n["id"] for n in graph["ideas"] if n["id"] in old_ids}
            if focus and focus not in remap:
                raise ValueError("生成期间焦点已被删除，这一轮未保存")
            existing = {n["label"].casefold(): n["id"] for n in graph["ideas"]}
            branches = {}
            for item in result["ideas"]:
                label, tmp = clean(item, "label"), clean(item, "id")
                if not label or not tmp or tmp in old_ids or tmp in remap:
                    continue
                key = existing.get(label.casefold())
                if not key:
                    key = uuid.uuid4().hex
                    existing[label.casefold()] = key
                    graph["ideas"].append({"id": key, "label": label, "theme": clean(item, "theme"),
                                           "note": clean(item, "note"), "by": provider["model"], "comments": []})
                    branches[key] = clean(item, "focus_reason")
                remap[tmp] = key
            for edge in result["links"]:
                try:
                    add_link(graph, remap.get(edge["source"]), remap.get(edge["target"]), edge["kind"], clean(edge, "note"))
                except ValueError:
                    continue
            if focus:
                if len(branches) < 2:
                    raise ValueError("模型提供的新方向不足两个，请补充发散方向后重试")
                for key, reason in branches.items():
                    edge = next((e for e in graph["links"] if {e["source"], e["target"]} == {key, focus}), None)
                    if edge:
                        edge["note"] = edge["note"] or reason
                    elif reason:
                        add_link(graph, focus, key, "related", reason)
                    if not (reason or (edge and edge["note"])):
                        raise ValueError("模型缺少与焦点的关联理由，请重试")
            graph["round"] += 1
    finally:
        with brainstorm._lock:
            busy.discard(sid)


def markdown(graph):
    labels = {n["id"]: n["label"] for n in graph["ideas"]}
    rows = ["## 发散点子"]
    for n in graph["ideas"]:
        rows += ["", "### " + ("★ " if n.get("kept") else "") + n["label"]]
        if n.get("round"):
            rows.append(f"第 {n['round']} 轮 · {n['theme']}" + (f" · 来自 {n['origin']}" if n.get("origin") else ""))
        rows.append(n["note"])
        if n.get("question"):
            rows.append(n["question"])
        rows.extend("- 讨论：" + t for t in n["comments"])
    if graph["links"]:
        rows += ["", "### 关联与依赖"]
    for e in graph["links"]:
        relation = " → 先于 → " if e["kind"] == "before" else " ↔ "
        rows.append("- " + labels[e["source"]] + relation + labels[e["target"]] + "　" + e["note"])
    return "\n".join(rows)


def save_png(encoded, path):
    import base64
    import io
    from PIL import Image

    if not isinstance(encoded, str) or not encoded or len(encoded) > 110_000_000:
        raise ValueError("图谱图片无效")
    raw = base64.b64decode(encoded, validate=True)
    try:
        with Image.open(io.BytesIO(raw)) as image:
            if image.format != "PNG" or image.width * image.height > 20_000_000:
                raise ValueError("图谱图片无效")
            image.verify()
    except (OSError, SyntaxError, Image.DecompressionBombError) as exc:
        raise ValueError("图谱图片不完整") from exc
    tmp = path.with_suffix("." + uuid.uuid4().hex + ".tmp")
    try:
        tmp.write_bytes(raw)
        tmp.replace(path)
    finally:
        tmp.unlink(missing_ok=True)


"""AI 会议纪要 + 会后追问。

纪要：把带时间戳的文字稿交给大模型，返回结构化纪要（摘要 / 分段 / 议题 / 决定 / 待办 / 问题），
顺带给会议起名、判断类型、打标签。每一项都带“在会议第几秒说的”，界面上可以点回原声。

追问：纪要和问答共用同一个固定前缀（说明 + 整场文字稿），
所以生成完纪要再追问、以及多轮追问时，前面这一大段都能命中模型服务的缓存，只为新问题付全价。
注意：调用时会把整场会议的文字稿发送给所选的模型服务商。
"""
import datetime as dt
import json
from pathlib import Path

import llm
from offline_text import PARA_CHARS, join

_ITEM = lambda **props: {  # noqa: E731
    "type": "object", "properties": props, "required": list(props), "additionalProperties": False}
_SEC = {"type": "integer", "description": "这件事在会议里开始讨论的秒数，取对应那一行开头的 t 值"}
CATEGORIES = ["例会", "项目讨论", "评审", "客户沟通", "商务洽谈", "面试", "培训分享", "演讲 / 视频", "头脑风暴", "一对一", "其他"]
SCHEMA = {
    "type": "object",
    "properties": {
        "title": {"type": "string", "description": "给这场会议起的名字，8 到 20 个字，让人一看就知道是哪场会"},
        "category": {"type": "string", "enum": CATEGORIES, "description": "会议类型"},
        "tags": {"type": "array", "items": {"type": "string"},
                 "description": "3 到 6 个标签：项目名、客户/公司名、产品、主题词，方便以后搜索。每个不超过 8 个字"},
        "summary": {"type": "string", "description": "这场会议讲了什么、得出了什么，3 到 6 句话"},
        "chapters": {"type": "array",
                     "description": "按时间顺序把整场会切成几段（一般 3 到 10 段，从头覆盖到尾），每段在讲一件事",
                     "items": _ITEM(start_sec=_SEC,
                                    label={"type": "string", "description": "这一段在讲什么：2 到 10 个字的短词或短句"})},
        "topics": {"type": "array", "description": "按时间顺序的议题",
                   "items": _ITEM(title={"type": "string"}, start_sec=_SEC, summary={"type": "string"})},
        "decisions": {"type": "array", "description": "会上明确定下来的事",
                      "items": _ITEM(text={"type": "string"}, start_sec=_SEC)},
        "todos": {"type": "array", "description": "会后要做的具体事情",
                  "items": _ITEM(task={"type": "string"},
                                 owner={"type": "string", "description": "负责人；会上没说就留空字符串"},
                                 due={"type": "string", "description": "截止时间；会上没说就留空字符串"},
                                 start_sec=_SEC)},
        "issues": {"type": "array", "description": "还没解决的问题、风险、分歧",
                   "items": _ITEM(text={"type": "string"}, start_sec=_SEC)},
    },
    "required": ["title", "category", "tags", "summary", "chapters", "topics", "decisions", "todos", "issues"],
    "additionalProperties": False,
}

# 纪要和追问共用的固定开头。一字都不要随调用变化（不放时间、不放随机数），否则缓存失效
CONTEXT = """你是用户的会议助手。下面是一场会议由语音识别得到的文字稿：每行是“[t=秒数] 发言人：内容”。

关于文字稿：
- 语音识别会有错字、同音字和断句问题。请结合上下文理解原意，用正确的说法；但不要编造会上没说过的事实。
- “说话人N”是还没确认身份的发言人，照原样称呼即可。
- 引用会议里的某个时刻时，写成 [分:秒]（例如 [12:05]，超过一小时写 [1:02:05]），用户点一下就能回听原声。

回答用户的问题时：用中文，先给结论再给依据；会上没有提到的就直说“会上没提到”，不要猜。"""

TASK = """请为这场会议写纪要，面向没参加会议、想在一分钟内知道结果的同事：
- 起一个能让人认出这场会的名字，判断会议类型，打几个方便以后搜索的标签；
- 摘要讲清楚讨论了什么、结论是什么；
- 把整场会按时间切成几段，每段用一个短词或短句说明在讲什么（会显示在录音时间轴上）；
- 议题按时间顺序，每个议题一两句话；
- 决定只写会上真正定下来的；只是提议或讨论过的，不算决定；
- 待办写成可执行的动作，负责人用发言人的名字；
- 问题写还悬而未决的风险、疑问和分歧。
没有的项就给空数组。每一项的 start_sec 填它在文字稿里对应那一行的 t 值。"""

# ---------------- 视频（讲座、访谈、教程等内容）：不需要决定和待办，要的是要点和分段
VIDEO_SCHEMA = {
    "type": "object",
    "properties": {
        "tags": SCHEMA["properties"]["tags"],
        "summary": {"type": "string", "description": "这个视频讲了什么、核心观点是什么，3 到 6 句话"},
        "chapters": {"type": "array",
                     "description": "按时间顺序把视频切成几段（一般 4 到 12 段，从头覆盖到尾），每段在讲一件事",
                     "items": _ITEM(start_sec=_SEC,
                                    label={"type": "string", "description": "这一段在讲什么：2 到 12 个字的短词或短句"})},
        "key_points": {"type": "array", "description": "最值得记住的要点、观点、方法、数据，按时间顺序，一般 5 到 12 条",
                       "items": _ITEM(text={"type": "string"}, start_sec=_SEC)},
        "quotes": {"type": "array", "description": "值得摘抄的原话（金句），用中文写，0 到 6 条",
                   "items": _ITEM(text={"type": "string"}, start_sec=_SEC)},
    },
    "required": ["tags", "summary", "chapters", "key_points", "quotes"],
    "additionalProperties": False,
}
VIDEO_CONTEXT = """你是用户的视频笔记助手。下面是一个视频由语音识别得到的文字稿：每行是“[t=秒数] 说话人：内容”，外语视频后面附有中文翻译。

关于文字稿：
- 语音识别会有错字、同音字和断句问题。请结合上下文理解原意；但不要编造视频里没说过的内容。
- 引用视频里的某个时刻时，写成 [分:秒]（例如 [12:05]，超过一小时写 [1:02:05]），用户点一下就能跳到视频那里。

回答用户的问题时：用中文，先给结论再给依据；视频里没讲到的就直说“视频里没讲到”，不要猜。"""
VIDEO_TASK = """请为这个视频做笔记，面向想快速看懂、以后还要回来找内容的人：
- 摘要讲清楚视频讲了什么、核心观点是什么；
- 把视频按时间切成几段，每段用一个短词或短句说明在讲什么（会显示在视频时间轴上）；
- 要点写最值得记住的观点、方法、数据；
- 金句摘几句值得引用的原话，用中文写；
- 打几个方便以后搜索的标签。
没有的项就给空数组。每一项的 start_sec 填它在文字稿里对应那一行的 t 值。"""

MinutesError = llm.LLMError


def kind_of(meeting_dir):
    """meeting：会议（要决定、待办、给人起名）；video：视频内容（要点、分段）。"""
    try:
        meta = json.loads((Path(meeting_dir) / "meeting.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return "meeting"
    return meta.get("kind") or ("video" if meta.get("source") == "video" else "meeting")


def _spec(meeting_dir):
    if kind_of(meeting_dir) == "video":
        return VIDEO_CONTEXT, VIDEO_TASK, VIDEO_SCHEMA
    return CONTEXT, TASK, SCHEMA


def build_transcript(result):
    """把精校结果整理成“[t=秒] 姓名：文字”，同一个人连续说的话合成一行；外语附上中文译文。"""
    lines, cur = [], None
    for s in result["sentences"]:
        name = result["speakers"].get(s["spk"], {}).get("label", s["spk"])
        if cur and cur[1] == name and len(cur[2]) < PARA_CHARS:
            cur[2] = join(cur[2], s["text"])
            cur[3] += s.get("zh", "")
        else:
            if cur:
                lines.append(cur)
            cur = [int(s["start"]), name, s["text"], s.get("zh", "")]
    if cur:
        lines.append(cur)
    return "\n".join(f"[t={t}] {n}：{x}" + (f"（中文：{z}）" if z else "") for t, n, x, z in lines)


def context(meeting_dir, hotwords=""):
    """纪要和问答共用的 system（可缓存的前缀）。只依赖文字稿和热词。"""
    result = json.loads((Path(meeting_dir) / "result.json").read_text(encoding="utf-8"))
    transcript = build_transcript(result)
    if not transcript.strip():
        raise MinutesError("这场会议没有识别到文字")
    sys = _spec(meeting_dir)[0]
    if hotwords:
        sys += f"\n\n这些词在会上可能出现（人名、术语），识别错了请按它们理解：{hotwords}"
    return sys + f"\n\n<文字稿>\n{transcript}\n</文字稿>"


def generate(meeting_dir, provider, hotwords=""):
    meeting_dir = Path(meeting_dir)
    _, task, schema = _spec(meeting_dir)
    data, usage = llm.call(provider, context(meeting_dir, hotwords), [{"role": "user", "content": task}],
                           schema, max_tokens=32000, purpose="纪要", meeting=meeting_dir.name, cache=True)
    for k in ("topics", "decisions", "todos", "issues", "chapters", "tags", "key_points", "quotes"):   # 非结构化输出的模型偶尔缺字段
        if not isinstance(data.get(k), list):
            data[k] = []
    data.setdefault("summary", "")
    data["title"] = str(data.get("title") or "").strip()[:40]
    data["category"] = data.get("category") if data.get("category") in CATEGORIES else "其他"
    data["tags"] = [str(t).strip()[:12] for t in data["tags"] if str(t).strip()][:6]
    data["chapters"] = sorted((c for c in data["chapters"] if str(c.get("label", "")).strip()),
                              key=lambda c: c.get("start_sec") or 0)
    out = {
        "model": usage["model"], "provider": usage["provider"],
        "created": dt.datetime.now().isoformat(timespec="seconds"),
        "usage": {k: usage[k] for k in ("input_tokens", "output_tokens", "cache_read", "cache_write")},
        "cost": usage["cost"], "currency": usage["currency"], "cost_usd": usage["cost_usd"],
        "data": data,
    }
    (meeting_dir / "minutes.json").write_text(json.dumps(out, ensure_ascii=False, indent=2), encoding="utf-8")
    return out


def load(meeting_dir):
    f = Path(meeting_dir) / "minutes.json"
    try:
        return json.loads(f.read_text(encoding="utf-8")) if f.exists() else None
    except ValueError:
        return None


def chapters(minutes):
    """时间轴上的分段。旧纪要没有 chapters 就用议题标题。"""
    if not minutes:
        return []
    d = minutes.get("data") or {}
    if d.get("chapters"):
        return [{"start": float(c.get("start_sec") or 0), "label": c["label"]} for c in d["chapters"]]
    return [{"start": float(t.get("start_sec") or 0), "label": t["title"]} for t in d.get("topics", [])]


def to_marks(minutes):
    """纪要里的决定 / 待办 / 问题 -> 时间轴上的重点。"""
    d = minutes["data"]
    out = []
    for kind, items, key in (("决定", d.get("decisions", []), "text"), ("待办", d.get("todos", []), "task"),
                             ("问题", d.get("issues", []), "text"), ("要点", d.get("key_points", []), "text")):
        for it in items:
            text = it[key]
            if kind == "待办" and (it.get("owner") or it.get("due")):
                text += "（" + " · ".join(x for x in (it.get("owner"), it.get("due")) if x) + "）"
            out.append({"start": float(it.get("start_sec") or 0), "end": float(it.get("start_sec") or 0) + 20, "kind": kind,
                        "text": text, "status": "on", "source": "ai"})
    return out


# ------------------------------------------------------------------ 会后追问
def load_chat(meeting_dir):
    f = Path(meeting_dir) / "chat.json"
    try:
        return json.loads(f.read_text(encoding="utf-8")) if f.exists() else {"turns": []}
    except ValueError:
        return {"turns": []}


def save_chat(meeting_dir, chat):
    f = Path(meeting_dir) / "chat.json"
    tmp = f.with_suffix(".tmp")
    tmp.write_text(json.dumps(chat, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(f)


def ask(meeting_dir, provider, question, hotwords=""):
    """追问一句。对话是：[纪要任务 → 纪要] + 之前的问答 + 新问题。

    前缀（说明 + 文字稿）和生成纪要时一字不差；之前的问答也原样放回去，所以每一轮都只有新问题按全价算。
    纪要那一轮固定用对话开始时的版本，之后重新生成纪要也不会改动历史，避免缓存失效。
    """
    meeting_dir = Path(meeting_dir)
    question = question.strip()
    if not question:
        raise MinutesError("问题不能为空")
    chat = load_chat(meeting_dir)
    if not chat.get("minutes_text"):
        m = load(meeting_dir)
        chat["minutes_text"] = json.dumps(m["data"], ensure_ascii=False) if m else ""
    msgs = []
    if chat["minutes_text"]:
        # 和生成纪要那次请求的用户消息一字不差（OpenAI 兼容协议会在后面附上 JSON 格式要求），前缀缓存能多命中一段
        _, task0, schema0 = _spec(meeting_dir)
        task = task0 if provider["protocol"] == "anthropic" else task0 + llm._schema_note(schema0)
        msgs += [{"role": "user", "content": task}, {"role": "assistant", "content": chat["minutes_text"]}]
    for t in chat["turns"]:
        msgs += [{"role": "user", "content": t["q"]}, {"role": "assistant", "content": t["a"]}]
    msgs.append({"role": "user", "content": question})
    answer, usage = llm.call(provider, context(meeting_dir, hotwords), msgs, None, max_tokens=8000,
                             purpose="问答", meeting=meeting_dir.name, cache=True)
    turn = {"q": question, "a": answer, "ts": dt.datetime.now().isoformat(timespec="seconds"),
            "model": usage["model"], "provider": usage["provider"],
            "usage": {k: usage[k] for k in ("input_tokens", "output_tokens", "cache_read", "cache_write")},
            "cost": usage["cost"], "currency": usage["currency"]}
    chat["turns"].append(turn)
    save_chat(meeting_dir, chat)
    return turn

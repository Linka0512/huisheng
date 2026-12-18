"""想法（碎碎念）：随时说两句，自动转文字、起标题、打标签。

数据都在 notes/ 文件夹：notes.json（列表）+ 每条一个音频文件。
"""
import datetime as dt
import json
import threading
import uuid
from pathlib import Path

import numpy as np

from config import NOTES_DIR, SR

NOTES_DIR.mkdir(exist_ok=True)
INDEX = NOTES_DIR / "notes.json"
KINDS = ["想法", "待办", "问题", "灵感", "提醒", "其他"]
_lock = threading.RLock()

TAG_SCHEMA = {
    "type": "object",
    "properties": {
        "text": {"type": "string", "description": "改正识别错字后的原话；不改写、不润色"},
        "title": {"type": "string", "description": "不超过 16 个字的标题"},
        "kind": {"type": "string", "enum": KINDS},
        "tags": {"type": "array", "items": {"type": "string"}, "description": "1 到 3 个简短标签"},
    },
    "required": ["text", "title", "kind", "tags"],
    "additionalProperties": False,
}
TAG_SYSTEM = """用户随口对着电脑说了一段话，被语音识别成了文字，里面可能有同音错字。
请：1) 改正识别错字，给出原话（不改写、不润色、不补充内容）；2) 起一个不超过 16 个字的标题；
3) 判断类型：想法 / 待办 / 问题 / 灵感 / 提醒 / 其他；4) 打 1 到 3 个简短标签（主题、项目名、人名之类）。"""


def load():
    with _lock:
        try:
            return json.loads(INDEX.read_text(encoding="utf-8")) if INDEX.exists() else []
        except ValueError:
            return []


def save(items):
    with _lock:
        tmp = INDEX.with_suffix(".tmp")
        tmp.write_text(json.dumps(items, ensure_ascii=False, indent=2), encoding="utf-8")
        tmp.replace(INDEX)


def update(nid, **kw):
    with _lock:
        items = load()
        for it in items:
            if it["id"] == nid:
                it.update(kw)
                save(items)
                return it
    return None


def new(source, audio_name=None):
    nid = dt.datetime.now().strftime("%Y%m%d-%H%M%S-") + uuid.uuid4().hex[:4]
    it = {"id": nid, "created": dt.datetime.now().isoformat(timespec="seconds"), "source": source,
          "audio": audio_name or f"{nid}.wav", "duration": 0, "status": "recording",
          "text": "", "title": "", "kind": "想法", "tags": []}
    with _lock:
        items = load()
        items.insert(0, it)
        save(items)
    return it


def delete(nid):
    with _lock:
        items = load()
        it = next((x for x in items if x["id"] == nid), None)
        if it:
            items.remove(it)
            save(items)
            # Agent 记的想法没有录音（audio 为空）：只删列表，绝不能把 notes 文件夹本身当文件删
            f = NOTES_DIR / it["audio"] if it.get("audio") else None
            if f and f.is_file() and f.parent == NOTES_DIR:
                f.unlink()
        return it


def transcribe_segments(audio, language="zh"):
    """逐段返回开始时间（秒）和转写文字。"""
    import models
    from live_asr import recognize
    try:
        segs = models.vad().generate(input=audio, disable_pbar=True)[0]["value"]
    except Exception:  # noqa: BLE001
        segs = [[0, int(len(audio) / SR * 1000)]]
    for beg, end in segs or [[0, int(len(audio) / SR * 1000)]]:
        for b in range(beg, end, 25000):
            e = min(end, b + 25000)
            t = recognize(audio[b * SR // 1000: e * SR // 1000], language)
            if t:
                yield b / 1000, t


def transcribe(audio, language="zh"):
    return "".join(text for _, text in transcribe_segments(audio, language))


def process(nid, provider=None, language="zh", hotwords=""):
    """转文字 → （有模型时）纠错、起标题、打标签。"""
    import llm
    import models
    it = next((x for x in load() if x["id"] == nid), None)
    if not it:
        return None
    if not it.get("audio") or not (NOTES_DIR / it["audio"]).is_file():
        return update(nid, status="done") if it.get("text") else update(nid, status="error", error="没有录音文件")
    update(nid, status="transcribing")
    try:
        audio = models.load_audio(NOTES_DIR / it["audio"])
        dur = len(audio) / SR
        text = transcribe(audio, language) if dur >= 0.3 else ""
        if not text:
            return update(nid, status="empty", duration=dur, text="", title="（没听清）")
        upd = {"text": text, "duration": dur, "title": text[:16], "status": "done"}
        if provider:
            update(nid, status="tagging", text=text, duration=dur)
            try:
                user = text if not hotwords else f"可能出现的词：{hotwords}\n\n{text}"
                data, _ = llm.complete_json(provider, TAG_SYSTEM, user, TAG_SCHEMA, max_tokens=2000, purpose="想法")
                fixed = (data.get("text") or "").strip()
                import difflib
                if fixed and difflib.SequenceMatcher(None, text, fixed).ratio() >= 0.5:
                    if fixed != text:
                        upd["orig"] = text
                    upd["text"] = fixed
                upd["title"] = (data.get("title") or upd["title"])[:24]
                upd["kind"] = data.get("kind") if data.get("kind") in KINDS else "想法"
                upd["tags"] = [str(t)[:12] for t in (data.get("tags") or [])][:3]
            except llm.LLMError as e:
                upd["ai_error"] = str(e)
        return update(nid, **upd)
    except Exception as e:  # noqa: BLE001
        return update(nid, status="error", error=str(e))


def import_file(src_path, source="phone"):
    """把外部音频（手机录音、微信/飞书语音文件）存成一条想法，返回条目。"""
    import soundfile as sf
    import models
    audio = models.load_audio(src_path)          # 先确认能读，读不了就不留空条目
    if len(audio) < SR * 0.2:
        raise ValueError("音频太短或是空的")
    it = new(source)
    sf.write(str(NOTES_DIR / it["audio"]), audio.astype(np.float32), SR, subtype="PCM_16")
    return update(it["id"], status="queued", duration=len(audio) / SR)

"""AI 校对：让大模型结合上下文改正语音识别的错字（同音字、术语、人名、断句），不改写、不润色。

- 每句话有编号，模型只返回需要改的句子；时间戳不变
- 改动过大的（像是在改写而不是纠错）自动丢弃
- 原文保存在句子的 orig 字段里，界面可以切换查看
"""
import difflib
import json
from pathlib import Path

import llm

SCHEMA = {
    "type": "object",
    "properties": {
        "fixes": {
            "type": "array",
            "description": "只列出需要改的句子；没错的句子不要列",
            "items": {
                "type": "object",
                "properties": {"id": {"type": "integer"}, "text": {"type": "string"}},
                "required": ["id", "text"],
                "additionalProperties": False,
            },
        }
    },
    "required": ["fixes"],
    "additionalProperties": False,
}

SYSTEM = """你在校对一份会议的语音识别文字稿。识别把声音“听”对了，但常把字写错：同音字、近音字、专业术语、产品名、人名、英文缩写、数字写法、断句和标点。

请结合整段上下文，把这些识别错误改正过来。规则：
- 只改识别错误，不改写、不润色、不删减口语（“嗯”“那个”“就是”等语气词保留原样）；
- 拿不准的地方保持原样；
- 中文口语里的英文词、产品名按常见写法写（例如 APP、agent、API）；
- 每句话前面的 [编号] 是句子编号，返回时用它指明改的是哪一句，text 是这一句改好后的完整内容（不含编号）；
- 没有错的句子不要返回。"""

CHUNK_CHARS = 2000          # 每次发给模型的文字量，太大容易漏改


def _similar(a, b):
    return difflib.SequenceMatcher(None, a, b).ratio()


def _ask(provider, ctx, chunk, meeting, usages):
    """校对一块；输出被截断就拆成两半分别校对。"""
    user = ctx + "\n\n文字稿：\n" + "\n".join(line for _, line in chunk)
    try:
        data, usage = llm.complete_json(provider, SYSTEM, user, SCHEMA, max_tokens=32000, purpose="校对", meeting=meeting)
    except llm.Truncated:
        if len(chunk) < 4:
            raise
        h = len(chunk) // 2
        return _ask(provider, ctx, chunk[:h], meeting, usages) + _ask(provider, ctx, chunk[h:], meeting, usages)
    usages.append(usage)
    return data.get("fixes", []) or []


def proofread(meeting_dir, provider, hotwords="", progress=lambda m: None):
    """校对 result.json 里的句子，原地改写并返回 (改了几句, 用量列表)。"""
    meeting_dir = Path(meeting_dir)
    f = meeting_dir / "result.json"
    result = json.loads(f.read_text(encoding="utf-8"))
    sents = result["sentences"]
    names = sorted({i["label"] for i in result["speakers"].values()})

    # 按字数切块；每块带上发言人，方便模型理解谁在说
    chunks, cur, size = [], [], 0
    for i, s in enumerate(sents):
        line = f"[{i}] {result['speakers'].get(s['spk'], {}).get('label', '')}：{s.get('orig') or s['text']}"
        if cur and size + len(line) > CHUNK_CHARS:
            chunks.append(cur)
            cur, size = [], 0
        cur.append((i, line))
        size += len(line)
    if cur:
        chunks.append(cur)

    ctx = f"会议：{result.get('meeting', '')}。发言人：{'、'.join(names)}。"
    if hotwords:
        ctx += f"\n这些词在会上可能出现，同音的错字请按它们改：{hotwords}"
    changed, usages, failed = 0, [], []
    for n, chunk in enumerate(chunks, 1):
        progress(f"AI 校对 {n}/{len(chunks)}")
        ids = {i for i, _ in chunk}
        try:
            fixes = _ask(provider, ctx, chunk, Path(meeting_dir).name, usages)
        except llm.LLMError as e:          # 这一段校不了就跳过，不影响其他段和后面的纪要
            failed.append(str(e))
            continue
        for fx in fixes:
            i, text = fx.get("id"), (fx.get("text") or "").strip()
            if i not in ids or not text:
                continue
            for nm in names:                  # 模型有时把“[i] 姓名：”的姓名也抄进来
                for sep in ("：", ":"):
                    if text.startswith(nm + sep):
                        text = text[len(nm) + 1:].strip()
            s = sents[i]
            orig = s.get("orig") or s["text"]
            if text == orig:
                continue
            # 改动过大：更像是改写而不是纠错，丢弃
            if _similar(orig, text) < 0.5 or abs(len(text) - len(orig)) > max(8, len(orig) * 0.6):
                continue
            s.setdefault("orig", orig)
            s["text"] = text
            changed += 1
    if failed and not usages:
        raise llm.LLMError(failed[0])
    result["proofread"] = {"changed": changed, "provider": usages[-1]["provider"] if usages else "",
                           "model": usages[-1]["model"] if usages else ""}
    f.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    return changed, usages


def revert(meeting_dir):
    """撤销 AI 校对，恢复识别原文。"""
    f = Path(meeting_dir) / "result.json"
    result = json.loads(f.read_text(encoding="utf-8"))
    for s in result["sentences"]:
        if "orig" in s:
            s["text"] = s.pop("orig")
    result.pop("proofread", None)
    f.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")

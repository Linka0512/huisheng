"""按结构图节点的语义查找可核实的原话。"""
import asyncio
import json

import llm


CHOICE = {
    "type": "object", "properties": {
        "paragraph": {"type": "integer", "description": "最佳支持段落的 id；没有依据时填 -1"},
        "quote": {"type": "string", "description": "引用该段中的连续原话（最多 160 字）；无依据时留空"},
    }, "required": ["paragraph", "quote"], "additionalProperties": False,
}
INSTRUCTION = """你是会议记录的证据检索助手。给定节点从根到叶的路径、相邻概念和原文片段，按意思判断哪一段最直接支持目标（路径最后一个概念）。
要理解同义改写、因果关系、隐含指代和具体事实。区分仅仅提到同一主题和真正支持目标，不要因关键词重合而选错段。
选中时返回对应 id 和该段中直接支持结论的一小段逐字原文。无法从提供的片段中得到依据就返回 -1 和空字符串。"""


def pieces(paragraphs):
    for k, p in enumerate(paragraphs):
        for field in ("text", "zh"):
            s = p.get(field) or ""
            for pos in range(0, len(s), 4000):
                yield {"id": k, "speaker": p.get("speaker", ""), "start": p.get("start", 0),
                       "text": s[pos:pos + 4200]}


def batches(rows, budget=10000):
    batch, size = [], 0
    for row in rows:
        cost = len(row["text"]) + 40
        if batch and size + cost > budget:
            yield batch
            batch, size = [], 0
        batch.append(row)
        size += cost
    if batch:
        yield batch


async def locate(provider, meeting, context, paragraphs, disconnected):
    async def choose(rows):
        if await disconnected():
            raise asyncio.CancelledError
        prompt = json.dumps({**context, "passages": rows}, ensure_ascii=False)
        data, _ = await asyncio.to_thread(llm.call, provider, INSTRUCTION,
                                          [{"role": "user", "content": prompt}], CHOICE,
                                          max_tokens=1800, purpose="原话定位", meeting=meeting)
        if not isinstance(data, dict):
            raise llm.LLMError("模型未返回有效的段落定位")
        k, q = data.get("paragraph"), data.get("quote")
        if k == -1:
            return None
        if type(k) is not int or not isinstance(q, str) or not q.strip():
            return None
        q = q.strip()
        for row in rows:
            if row["id"] == k and q in row["text"]:
                return {**row, "text": q[:160]}
        return None

    rows = pieces(paragraphs)
    while True:
        winners = []
        for batch in batches(rows):
            hit = await choose(batch)
            if hit:
                winners.append(hit)
        if len(winners) <= 1:
            return {"paragraph": winners[0]["id"], "quote": winners[0]["text"]} if winners else None
        rows = winners

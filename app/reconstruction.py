"""以当前校对稿为底稿重构会议讲稿，按会议独立保存。"""
import datetime as dt
import hashlib
import json
import threading

from fastapi import APIRouter, Body, HTTPException

import llm
import minutes
import skill_library
from meeting_sets import read

SYSTEM = ("你是会议讲稿编辑。依据用户选择的重构指令，把校对后的文字稿改成完整、流畅、可朗读的讲稿。"
          "重要内容应充分展开，保留原意和发言归属，不杜撰结论或立场。仅输出讲稿正文；可用 Markdown 小标题和段落。")
_lock = threading.RLock()
_running = set()


def source(d):
    result = read(d / "result.json", {})
    if not result or not result.get("sentences"):
        raise HTTPException(409, "文字稿尚未生成")
    text = minutes.build_transcript(result)
    return text, hashlib.sha256(text.encode()).hexdigest()


def parts(text, limit=10000):
    while len(text) > limit:
        end = text.rfind("\n", 0, limit)
        if end < limit // 2:
            end = limit
        yield text[:end]
        text = text[end:].lstrip("\n")
    if text:
        yield text


def compose(mid, provider, skill, transcript):
    output = []
    chunks = list(parts(transcript))
    for i, chunk in enumerate(chunks):
        prompt = skill["instructions"] + f"\n\n这是全文第 {i+1}/{len(chunks)} 部分，处理此部分的全部内容。"
        if output:
            prompt += "\n请与已生成的上段自然衔接，避免重复标题或回顾。上段末尾：\n" + output[-1][-600:]
        prompt += "\n\n<校对稿>\n" + chunk + "\n</校对稿>"
        answer, _ = llm.call(provider, SYSTEM, [{"role": "user", "content": prompt}],
                             max_tokens=16000, purpose="重构讲稿", meeting=mid)
        if not isinstance(answer, str) or not answer.strip():
            raise llm.LLMError("模型返回了空讲稿，请重试")
        output.append(answer.strip())
    return "\n\n".join(output)


def router(mdir, active_provider):
    routes = APIRouter()

    @routes.post("/api/reconstruction/skills")
    def save_skill(body: dict = Body(...)):
        return skill_library.save(body)

    @routes.get("/api/meetings/{mid}/reconstruction")
    def status(mid: str):
        d = mdir(mid)
        _, version = source(d)
        with _lock:
            saved = read(d / "reconstruction.json", None)
            return {"draft": saved, "stale": bool(saved and saved["source"] != version),
                    "running": mid in _running, "skills": skill_library.catalog()["skills"],
                    "default_skill": skill_library.catalog()["defaults"].get("重构讲稿", "default")}

    @routes.post("/api/meetings/{mid}/reconstruction")
    def generate(mid: str, body: dict = Body(...)):
        provider = active_provider()
        if not provider:
            raise HTTPException(400, "请先在设置里选择可用的 AI 模型")
        with _lock:
            if mid in _running:
                raise HTTPException(409, "这场会议正在重构讲稿")
            skill = skill_library.get_skill(body.get("skill") or skill_library.catalog()["defaults"].get("重构讲稿", "default"))
            if not skill:
                raise HTTPException(400, "请选择有效的重构 Skill")
            text, version = source(mdir(mid))
            _running.add(mid)
        try:
            result = compose(mid, provider, skill, text)
            with _lock:
                d = mdir(mid)
                _, latest = source(d)
                if latest != version:
                    raise HTTPException(409, "重构期间文字稿已变化，请用最新稿重新生成")
                draft = {"text": result, "source": version, "skill": skill, "model": provider["model"],
                         "created": dt.datetime.now().isoformat(timespec="seconds")}
                # 会议被移动或删除时让写入失败，避免意外重建原目录。
                target = d / "reconstruction.json"
                tmp = target.with_suffix(".tmp")
                tmp.write_text(json.dumps(draft, ensure_ascii=False, indent=2), encoding="utf-8")
                tmp.replace(target)
                return draft
        except llm.LLMError as exc:
            raise HTTPException(502, str(exc))
        finally:
            with _lock:
                _running.discard(mid)

    return routes

"""会议分组、关联集合和按所选会议隔离的问答。"""
import hashlib
import json
import threading
import uuid
from pathlib import Path

from fastapi import APIRouter, Body, HTTPException

import brainstorm
import llm
import meeting_context
from config import data_path

BASE = data_path("meeting_sets")
CATALOG = BASE / "collections.json"
_lock = threading.RLock()
_busy = set()


def read(file, default):
    try:
        return json.loads(file.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return default


def write(file, value):
    file.parent.mkdir(parents=True, exist_ok=True)
    tmp = file.with_suffix(".tmp")
    tmp.write_text(json.dumps(value, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(file)


def history_file(ids):
    key = hashlib.sha256(json.dumps(sorted(ids), ensure_ascii=False).encode()).hexdigest()
    return BASE / "chats" / (key + ".json")


def forget(mid):
    with _lock:
        groups = read(CATALOG, [])
        changed = False
        for group in groups:
            if mid in group["ids"]:
                group["ids"].remove(mid)
                changed = True
        if changed:
            write(CATALOG, groups)
        for file in (BASE / "chats").glob("*.json"):
            if mid in read(file, {}).get("ids", []):
                file.unlink(missing_ok=True)


def router(mdir, read_meta, active_provider, emit):
    routes = APIRouter(prefix="/api/meeting-sets")

    def ids_from(body, allow_empty=False):
        ids = body.get("ids")
        if not isinstance(ids, list) or any(not isinstance(mid, str) or Path(mid).name != mid for mid in ids):
            raise HTTPException(400, "请选择有效的会议")
        ids = list(dict.fromkeys(ids))
        if not ids and not allow_empty:
            raise HTTPException(400, "请先选择会议")
        for mid in ids:
            meta = read_meta(mdir(mid))
            if meta.get("kind") == "video" or meta.get("source") == "video" and not meta.get("kind"):
                raise HTTPException(400, "请选择会议库中的会议")
        return ids

    def materials(ids):
        out = []
        for mid in ids:
            meta = read_meta(mdir(mid))
            source = meeting_context.source(mid)
            if not source or not (source["transcript"] or source["minutes"]):
                raise HTTPException(409, f"「{meta['title']}」还没有文字稿或纪要")
            source.update(title=meta["title"], date=meta.get("created", ""))
            out.append(source)
        return out

    @routes.get("")
    def catalog():
        with _lock:
            return read(CATALOG, [])

    @routes.post("")
    def put_collection(body: dict = Body(...)):
        name, kind = body.get("name"), body.get("kind")
        if not isinstance(name, str) or not name.strip() or kind not in ("group", "relation"):
            raise HTTPException(400, "请输入名称并选择分组或关联")
        with _lock:
            ids = ids_from(body, allow_empty=kind == "group")
            if kind == "relation" and len(ids) < 2:
                raise HTTPException(400, "关联需要至少两场会议")
            rows = read(CATALOG, [])
            gid = body.get("id")
            group = next((g for g in rows if g["id"] == gid), None)
            if gid and not group:
                raise HTTPException(404, "这个集合已被删除")
            if not group:
                group = {"id": uuid.uuid4().hex}
                rows.append(group)
            group.update(name=name.strip(), kind=kind, ids=ids)
            write(CATALOG, rows)
            return group

    @routes.delete("/{gid}")
    def remove(gid: str):
        with _lock:
            rows = read(CATALOG, [])
            write(CATALOG, [g for g in rows if g["id"] != gid])
        return {"ok": True}

    @routes.post("/history")
    def history(body: dict = Body(...)):
        with _lock:
            ids = ids_from(body)
            return read(history_file(ids), {"ids": ids, "turns": []})

    @routes.post("/ask")
    def ask(body: dict = Body(...)):
        q = body.get("question")
        if not isinstance(q, str) or not q.strip():
            raise HTTPException(400, "请填写问题")
        p = active_provider()
        if not p:
            raise HTTPException(400, "请先在设置中配置 AI 模型服务")
        with _lock:
            ids = ids_from(body)
            file = history_file(ids)
            if file in _busy:
                raise HTTPException(409, "这组会议的上一个问题还在回答")
            chat = read(file, {"ids": ids, "turns": []})
            _busy.add(file)
        try:
            sources = materials(sorted(ids))
            system = ("仅根据下面的会议资料回答。区分每场会议的决定、变更与待办。"
                      "涉及具体结论时注明会议名称、日期和原文时间点。资料不足时说明缺少什么。\n"
                      + json.dumps(sources, ensure_ascii=False))
            msgs = []
            for turn in chat["turns"]:
                msgs.extend([{"role": "user", "content": turn["q"]}, {"role": "assistant", "content": turn["a"]}])
            msgs.append({"role": "user", "content": q.strip()})
            answer, _ = llm.call(p, system, msgs, max_tokens=8000, purpose="关联会议问答", cache=True)
            if not answer.strip():
                raise HTTPException(502, "模型返回了空回答，请重试")
            chat["turns"].append({"q": q.strip(), "a": answer, "model": p["model"]})
            with _lock:
                ids_from(body)
                write(file, chat)
            return chat
        except llm.LLMError as exc:
            raise HTTPException(502, str(exc)) from exc
        finally:
            with _lock:
                _busy.discard(file)

    @routes.post("/brain")
    def send_to_brain(body: dict = Body(...)):
        ids = ids_from({"ids": body.get("ids", [])}, allow_empty=True)
        refs = [{"kind": "meeting", "id": mid, "title": read_meta(mdir(mid))["title"]} for mid in ids]
        gids, remove = body.get("groups", []), body.get("remove", [])
        if not isinstance(gids, list) or not isinstance(remove, list):
            raise HTTPException(400, "无效的会议引用")
        groups = {g["id"]: g for g in catalog()}
        for gid in gids:
            if not isinstance(gid, str) or gid not in groups:
                raise HTTPException(404, "会议分组已删除")
            refs.append({"kind": "group", "id": gid, "title": groups[gid]["name"]})
        keys = []
        for ref in remove:
            if not isinstance(ref, dict) or ref.get("kind") not in ("meeting", "group") or not isinstance(ref.get("id"), str):
                raise HTTPException(400, "无效的会议引用")
            keys.append((ref["kind"], ref["id"]))
        if not refs and not (keys and body.get("sid")):
            raise HTTPException(400, "请选择会议或分组")
        title = body.get("title") or "、".join(s["title"] for s in refs)
        sid = body.get("sid") or ""
        if not isinstance(title, str) or not isinstance(sid, str):
            raise HTTPException(400, "脑暴名称或记录无效")
        session = brainstorm.reference_meetings(sid, title[:24], refs, keys)
        if not session:
            raise HTTPException(404, "目标脑暴已删除")
        emit(session["id"])
        return {"id": session["id"]}

    return routes


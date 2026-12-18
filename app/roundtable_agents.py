"""圆桌协作：先独立判断，再交叉评议，最后由独立配置的主持人综合。"""
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
import json
import os

import brainstorm as store
import llm
import meeting_context

MODES = {
    "自由发散": "寻找不同维度的可能性，提出意外的联系与能继续深挖的方向，不急于收敛。",
    "找逻辑漏洞": "检查前提、因果和证据，给出具体反例，区分事实、假设和缺失的信息。",
    "设计实验": "把讨论中的关键假设转成低成本实验，明确步骤、衡量指标和判断成败的标准。",
}

CITED = {"type": "object", "properties": {"text": {"type": "string"},
         "source_ids": {"type": "array", "items": {"type": "string"}}},
         "required": ["text", "source_ids"], "additionalProperties": False}


def owner_alive(pid):
    if not isinstance(pid, int) or pid <= 0 or pid == os.getpid():
        return False
    if os.name == "nt":
        import ctypes
        from ctypes import wintypes
        kernel = ctypes.WinDLL("kernel32", use_last_error=True)
        kernel.OpenProcess.argtypes = (wintypes.DWORD, wintypes.BOOL, wintypes.DWORD)
        kernel.OpenProcess.restype = wintypes.HANDLE
        kernel.WaitForSingleObject.argtypes = (wintypes.HANDLE, wintypes.DWORD)
        kernel.CloseHandle.argtypes = (wintypes.HANDLE,)
        handle = kernel.OpenProcess(0x100000, False, pid)  # SYNCHRONIZE
        if not handle:
            return ctypes.get_last_error() == 5
        try:
            return kernel.WaitForSingleObject(handle, 0) == 258  # WAIT_TIMEOUT
        finally:
            kernel.CloseHandle(handle)
    try:
        os.kill(pid, 0)
        return True
    except PermissionError:
        return True
    except ProcessLookupError:
        return False


def recover(session, error="上次讨论因程序退出而中断，已完成的发言仍可继续使用"):
    run = session.get("table_rounds", {}).get(str(session.get("table_round")), {})
    if run.get("phase") not in ("independent", "review", "synthesis"):
        return False
    if owner_alive(run.get("owner_pid")):
        return False
    run["phase"] = "interrupted"
    run["error"] = error
    for member in [*run.get("agents", {}).values(), run.get("host", {})]:
        if member.get("status") in ("waiting", "thinking"):
            member.update(status="failed", error=error)
    session.setdefault("table_errors", []).append(error)
    return True


@contextmanager
def change(sid, notify):
    with store._lock:
        s = store.load(sid)
        if not s:
            raise KeyError(sid)
        yield s, s["table_rounds"][str(s["table_round"])]
        store.save(s)
    notify(sid)


def related_posts(sid):
    """Only share public posts within this discussion tree, never private notes or sibling attachments."""
    rows = store.listing("roundtable")
    family = {sid}
    while True:
        before = len(family)
        for row in rows:
            if row["parent"] and (row["parent"] in family or row["id"] in family):
                family.update((row["id"], row["parent"]))
        if len(family) == before:
            break
    result = []
    for row in reversed(rows):
        if row["id"] not in family or row["id"] == sid:
            continue
        other = store.load(row["id"])
        if other and other["lines"]:
            # Studio titles can contain a private excerpt used to seed a branch.
            name = f"深聊 {len(result) + 1}" if row["parent"] else "主桌"
            result.append({"分支": name, "发言": [
                {"发言人": store.line_author(x), "内容": x["text"]} for x in other["lines"]
            ]})
    return result


def context(s, phase):
    turn = s["table_round"]
    run = s["table_rounds"][str(turn)]
    boundary = run["boundary"]
    lines = [line for line in s["lines"] if line.get("turn", 0) >= boundary]
    if phase != "synthesis":
        lines = [x for x in lines if not (x.get("turn") == turn and x.get("src") == "ai"
                 and (phase == "independent" or x.get("phase") == "review"))]
    data = {"发言": [{"id": x["id"], "轮次": x.get("turn"), "发言人": store.line_author(x), "席位": x.get("seat_id"),
                     "阶段": x.get("phase"), "内容": x["text"]} for x in lines]}
    if run.get("mode"):
        data["讨论方式"] = run["mode"]
    if run.get("materials"):
        data["本轮引用材料"] = run["materials"]
    if run.get("scope") == "全部讨论":
        data["其他分支的公开发言"] = related_posts(s["id"])
    if not boundary:
        data.update(主题=s["title"], 画布=[n["label"] for n in s["nodes"]])
        if s.get("divergence"):
            data["发散点子、连接和讨论"] = s["divergence"]
        if s.get("studio"):
            data["讨论材料"] = s["studio"]["items"]
    background = meeting_context.material(s) if not boundary else ""
    if background:
        data["引用的会议背景"] = background
    return data, lines


def cited_answer(provider, system, data, valid_ids, purpose):
    messages = [{"role": "user", "content": json.dumps(data, ensure_ascii=False)}]
    answer, _ = llm.call(provider, system, messages, CITED, max_tokens=3200, purpose=purpose)
    if not isinstance(answer, dict) or not isinstance(answer.get("text"), str) or not answer["text"].strip():
        raise llm.LLMError("模型没有返回有效发言")
    sources = answer.get("source_ids")
    if not isinstance(sources, list) or any(not isinstance(i, str) or i not in valid_ids for i in sources):
        raise llm.LLMError("模型返回的来源无法对应到原话")
    if valid_ids and not sources:
        raise llm.LLMError("模型未注明所依据的发言")
    return answer["text"].strip(), list(dict.fromkeys(sources))


def error_state(s, run, member, who, exc):
    message = str(exc) or type(exc).__name__
    member.update(status="failed", error=message)
    s["table_errors"].append(f"{who}：{message}")
    run["errors"] = list(s["table_errors"])


def speak(sid, seat, provider, phase, notify):
    seat_id = seat["id"]
    try:
        with change(sid, notify) as (s, run):
            run["agents"][seat_id].update(status="thinking", phase=phase)
        data, lines = context(s, phase)
        persona = "你的圆桌角色：" + seat["role"] + "。\n你的工作方法和专属指令：\n" + (seat.get("skill") or "结合角色作出具体判断。")
        if run.get("mode"):
            persona += "\n本轮讨论方式：" + run["mode"] + "。" + MODES[run["mode"]]
        if phase == "independent":
            system = persona + "\n这是独立判断阶段。围绕用户最新发言、主题和参考材料，提出你的独立观点、依据与待验证问题。"
            reply, _ = llm.call(provider, system, [{"role":"user","content":json.dumps(data, ensure_ascii=False)}],
                                max_tokens=2400, purpose="圆桌独立判断")
            if not isinstance(reply, str) or not reply.strip():
                raise llm.LLMError("模型返回了空发言")
            sources = []
        else:
            peers = [x["id"] for x in lines if x.get("turn") == s["table_round"] and x.get("phase") == "independent"
                     and x.get("seat_id") != seat_id]
            data.update(我的席位=seat_id, 可引用的同伴发言=peers)
            reply, sources = cited_answer(provider, persona + "\n交叉评议：认真回应同伴的具体论点，说明赞同、修订或分歧。"
                                          "优先考虑新插话。source_ids 只填本次实际回应的同伴发言编号。", data, peers, "圆桌交叉评议")
        seen = {x["id"] for x in lines if x.get("table_seen") is False}
        with change(sid, notify) as (s, run):
            for x in s["lines"]:
                if x["id"] in seen:
                    x["table_seen"] = True
            s["lines"].append({"id":store._id(s,"l"), "src":"ai", "role":seat["role"], "model":provider["model"],
                               "provider":provider["id"], "seat_id":seat_id, "turn":s["table_round"], "t":s["recorded"],
                               "text":reply.strip(), "phase":phase, "source_ids":sources})
            run["agents"][seat_id].update(status="done")
        return True
    except Exception as exc:
        if not store.load(sid):
            return False
        with change(sid, notify) as (s, run):
            error_state(s, run, run["agents"][seat_id], seat["role"], exc)
        return False


def synthesize(sid, provider, notify):
    with change(sid, notify) as (s, run):
        run["phase"] = "synthesis"
        run["host"]["status"] = "thinking"
    data, lines = context(s, "synthesis")
    turn = s["table_round"]
    data["本轮发言人"] = [seat["role"] for seat in run["seats"] if seat["enabled"] and seat["speak"]]
    data["本轮错误"] = run.get("errors", [])
    data["用户标注"] = [m for m in s.get("table_marks", []) if run["boundary"] <= m["turn"] <= turn]
    valid = {x["id"] for x in lines}
    system = ("你是圆桌主持人。围绕本轮问题综合独立判断和相互评议，指出共识、"
              "分歧、可验证行动与尚缺的证据。重视用户标注，注明发言人，并用 source_ids 引用原话编号。")
    if provider.get("skill"):
        system += "\n主持人选定的工作方法：\n" + provider["skill"]
    text, sources = cited_answer(provider, system, data, valid, "圆桌主持人综合")
    seen = {x["id"] for x in lines if x.get("table_seen") is False}
    with change(sid, notify) as (s, run):
        host = s.setdefault("table_host", {}).setdefault(str(turn), {})
        host.update(synthesis=text, synthesis_source_ids=sources, synthesis_model=provider["model"],
                    synthesis_provider=provider["id"])
        if not host.get("summary"):
            host.update(summary=text, source_ids=sources, model=provider["model"], provider=provider["id"], updated=store._now())
        for line in s["lines"]:
            if line["id"] in seen:
                line["table_seen"] = True
        run["phase"] = "done"
        run["host"].update(status="done", source_ids=sources)


def run_round(sid, participants, host, notify):
    try:
        with ThreadPoolExecutor(thread_name_prefix="roundtable") as pool:
            def stage(phase, seats):
                work = [(item, pool.submit(speak, sid, *item, phase, notify)) for item in seats]
                return [item for item, future in work if future.result()]

            completed = stage("independent", participants)
            if len(completed) >= 2:
                with change(sid, notify) as (s, run):
                    run["phase"] = "review"
                    for seat, _ in completed:
                        run["agents"][seat["id"]].update(status="waiting", phase="review")
                stage("review", completed)
        if not completed:
            raise llm.LLMError("本轮没有席位成功发言，请检查模型后再试")
        synthesize(sid, host, notify)
    except Exception as exc:
        if store.load(sid):
            with change(sid, notify) as (s, run):
                run["phase"] = "failed"
                error_state(s, run, run["host"], "主持人", exc)
                for agent in run["agents"].values():
                    if agent["status"] in ("waiting", "thinking"):
                        agent.update(status="failed", error="本轮已结束")
    finally:
        with store._lock:
            store.round_active.discard(sid)
        notify(sid)


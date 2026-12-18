"""本机共享的 AI 工作指令，以及各功能默认使用的 Skill。"""
import hashlib
import json
import threading
import uuid

from fastapi import APIRouter, Body, HTTPException

from config import data_path

FILE = data_path("skills.json")
LEGACY = data_path("reconstruction_skills.json")
LOCK = threading.RLock()
PURPOSES = ["纪要", "校对", "问答", "重构讲稿", "自由画布", "脑暴", "脑暴原话分析", "发散脑暴", "关联会议问答",
            "翻译", "实时翻译", "想法", "原话定位"]
BUILTINS = [
    {"id": "default", "name": "流畅讲稿", "instructions": "整理成一份连贯、可朗读的中文讲稿。去掉口头禅、重复和无意义的寒暄，将零散发言按议题重新组织，为段落补足必要的衔接，保留关键事实、数字、分歧与责任归属。"},
    {"id": "roundtable-creative", "name": "创意策划", "instructions": "从用户的原话出发，提出两种走法。说明各自解决什么问题，并给出一个值得试的小实验。"},
    {"id": "roundtable-critic", "name": "审慎评审", "instructions": "找出结论依赖的隐含假设，区分已有证据与待验证判断。提出一个能区分两种解释的问题。"},
]
routes = APIRouter()


def write(data):
    tmp = FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(FILE)


def read():
    if FILE.exists():
        data = json.loads(FILE.read_text(encoding="utf-8"))
    else:
        data = {"skills": [], "defaults": {"重构讲稿": "default"}}
        if LEGACY.exists():
            data["skills"] = json.loads(LEGACY.read_text(encoding="utf-8"))
    if "legacy_seats" not in data:
        ids = {s["instructions"]: s["id"] for s in [*BUILTINS, *data["skills"]]}
        migrated = {}
        for path in sorted(data_path("brainstorm").glob("*/session.json")):
            try:
                session = json.loads(path.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                continue
            for seat in session.get("table_seats") or []:
                prompt = seat.get("skill")
                if seat.get("skill_id") or not isinstance(prompt, str) or not prompt.strip():
                    continue
                if prompt not in ids:
                    ids[prompt] = uuid.uuid4().hex
                    data["skills"].append({"id": ids[prompt], "name": seat.get("role") or "旧圆桌 Skill",
                                           "instructions": prompt})
                migrated[hashlib.sha256(prompt.encode()).hexdigest()] = ids[prompt]
        data["legacy_seats"] = migrated
        write(data)
    return data


def link_legacy_seats(seats):
    with LOCK:
        data = read()
        for seat in seats:
            if "skill_id" not in seat and seat.get("skill"):
                key = hashlib.sha256(seat["skill"].encode()).hexdigest()
                if key in data["legacy_seats"]:
                    seat["skill_id"] = data["legacy_seats"][key]


def entries(data):
    return [dict(x, builtin=True) for x in BUILTINS] + [dict(x, builtin=False) for x in data["skills"]]


def get_skill(key):
    with LOCK:
        return next((s for s in entries(read()) if s["id"] == key), None)


def prompt_snapshot():
    with LOCK:
        data = read()
        skills = {s["id"]: s for s in entries(data)}
        return {purpose: skills[key] for purpose, key in data["defaults"].items() if key in skills}


@routes.get("/api/skills")
def catalog():
    with LOCK:
        data = read()
        return {"skills": entries(data), "defaults": data["defaults"], "purposes": PURPOSES}


@routes.put("/api/skills/defaults/{purpose}")
def set_default(purpose: str, body: dict = Body(...)):
    key = body.get("skill", "")
    with LOCK:
        data = read()
        if purpose not in PURPOSES or (key and key not in [s["id"] for s in entries(data)]):
            raise HTTPException(400, "请选择有效的用途和 Skill")
        if purpose == "重构讲稿" and not key:
            key = "default"
        if key:
            data["defaults"][purpose] = key
        else:
            data["defaults"].pop(purpose, None)
        write(data)
        return catalog()


@routes.post("/api/skills")
def save(body: dict = Body(...)):
    with LOCK:
        data = read()
        name, instructions = body.get("name"), body.get("instructions")
        if not all(isinstance(v, str) and v.strip() for v in (name, instructions)):
            raise HTTPException(400, "请填写名称和工作指令")
        key = body.get("id")
        if key:
            skill = next((s for s in data["skills"] if s["id"] == key), None)
            if skill is None:
                raise HTTPException(404, "没有这条可编辑的自定义 Skill")
        else:
            skill = {"id": uuid.uuid4().hex}
            data["skills"].append(skill)
        skill.update(name=name.strip(), instructions=instructions.strip())
        write(data)
        return dict(skill, builtin=False)


@routes.delete("/api/skills/{key}")
def remove(key: str):
    with LOCK:
        data = read()
        kept = [s for s in data["skills"] if s["id"] != key]
        if len(kept) == len(data["skills"]):
            raise HTTPException(404, "没有这条可删除的自定义 Skill")
        data["skills"] = kept
        data["defaults"] = {p: k for p, k in data["defaults"].items() if k != key}
        data["defaults"].setdefault("重构讲稿", "default")
        write(data)
        return catalog()

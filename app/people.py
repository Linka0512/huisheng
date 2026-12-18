"""Local profiles linked to the existing voiceprint names; never modify audio vectors here."""
import json
import threading

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from config import VOICEPRINT_DIR

FILE = VOICEPRINT_DIR / "people.json"
lock = threading.RLock()


def load():
    if not FILE.exists():
        return {"profiles": {}, "groups": [], "links": []}
    return json.loads(FILE.read_text(encoding="utf-8"))


def save(data):
    temp = FILE.with_suffix(".tmp")
    temp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    temp.replace(FILE)


def _link_key(edge):
    return (frozenset((edge["person"], edge["other"])), edge["category"], edge["label"])


def relabel(old, new=None):
    """Update both ends of links and coalesce duplicates on a voiceprint merge."""
    if old == new or not FILE.exists():
        return
    data = load()
    # A merged identity may include speech outside the previous consent.
    for person in (old, new):
        data.get("analysis", {}).pop(person, None)
        data.get("corrections", {}).pop(person, None)
    if data.get("me") == old:
        data["me"] = new or ""
    entries = data["profiles"]
    source = entries.pop(old, {})
    if new and source:
        target = entries.setdefault(new, {})
        target["groups"] = sorted(set(target.get("groups", []) + source.get("groups", [])))
        for key in ("organization", "position"):
            target[key] = target.get(key) or source.get(key, "")
        if "face" in source:
            target.setdefault("face", source["face"])
    links = {}
    for edge in data["links"]:
        for key in ("person", "other"):
            if edge[key] == old:
                edge[key] = new
        if edge["person"] and edge["other"] and edge["person"] != edge["other"]:
            links.setdefault(_link_key(edge), edge)
    data["links"] = list(links.values())
    save(data)


class Profile(BaseModel):
    name: str
    face: int | None = Field(default=None, ge=0, lt=40)
    organization: str = Field(default="", max_length=80)
    position: str = Field(default="", max_length=60)
    groups: list[str] = Field(default_factory=list)


class Link(BaseModel):
    person: str
    other: str
    label: str = Field(max_length=28)
    category: str


class Group(BaseModel):
    name: str = Field(max_length=32)
    original: str = ""


class Analysis(BaseModel):
    name: str
    enabled: bool | None = None
    me: bool | None = None


class Correction(BaseModel):
    name: str
    key: str = Field(pattern=r"^(question|challenge|rhythm)$")
    note: str = Field(max_length=500)


def router(names, folders, meta, result):
    routes = APIRouter(prefix="/api/people")

    def require(*people):
        if not set(people).issubset(names()):
            raise HTTPException(409, "声纹已变更，请刷新人物列表")

    @routes.put("/profile")
    def profile(body: Profile):
        with lock:
            require(body.name)
            data = load()
            groups = sorted({v.strip() for v in body.groups if v.strip()})
            if any(len(g) > 32 for g in groups):
                raise HTTPException(400, "分组名称不能超过 32 字")
            data["groups"] = sorted(set(data["groups"] + groups))
            entry = data["profiles"].setdefault(body.name, {})
            entry.update(organization=body.organization.strip(), position=body.position.strip(), groups=groups)
            if body.face is not None:
                entry["face"] = body.face
            save(data)
            return data

    @routes.put("/group")
    def group(body: Group):
        with lock:
            data = load()
            old, new = body.original, body.name.strip()
            if old and old not in data["groups"]:
                raise HTTPException(409, "该分组已变更")
            if not new and not old:
                raise HTTPException(400, "请输入分组名称")
            if new != old and new in data["groups"]:
                raise HTTPException(409, "已有同名分组")
            for row in [data, *data["profiles"].values()]:
                if row is data or old in row["groups"]:
                    row["groups"] = sorted([g for g in row["groups"] if g != old] + ([new] if new else []))
            save(data)
            return data

    @routes.post("/link")
    def link(body: Link, remove: bool = False):
        with lock:
            require(body.person, body.other)
            if body.category not in ("组织", "社交") or not body.label.strip() or body.person == body.other:
                raise HTTPException(400, "请选择另一个人并填写关系")
            data = load()
            edge = body.model_dump()
            edge["label"] = body.label.strip()
            if remove:
                data["links"] = [x for x in data["links"] if x != edge]
            else:
                if any(_link_key(x) == _link_key(edge) for x in data["links"]):
                    raise HTTPException(409, "已存在这条关系")
                data["links"].append(edge)
            save(data)
            return data

    @routes.get("")
    def people():
        return load()

    @routes.put("/analysis")
    def analysis(body: Analysis):
        with lock:
            require(body.name)
            data = load()
            options = data.setdefault("analysis", {})
            if body.enabled is True:
                options[body.name] = {"enabled": True}
            elif body.enabled is False:
                options.pop(body.name, None)
                data.get("corrections", {}).pop(body.name, None)
            if body.me is True:
                data["me"] = body.name
            elif body.me is False and data.get("me") == body.name:
                data["me"] = ""
            save(data)
            return data

    @routes.put("/correction")
    def correction(body: Correction):
        with lock:
            require(body.name)
            data = load()
            if not data.get("analysis", {}).get(body.name, {}).get("enabled"):
                raise HTTPException(409, "请先开启本地深度分析")
            notes = data.setdefault("corrections", {}).setdefault(body.name, {})
            if body.note.strip():
                notes[body.key] = body.note.strip()
            else:
                notes.pop(body.key, None)
            save(data)
            return data

    @routes.get("/portrait")
    def portrait(name: str):
        import portraits
        require(name)
        data = load()
        allowed = data.get("analysis", {}).get(name, {}).get("enabled", False)
        report = portraits.portrait(name, folders(), meta, result, deep=allowed, me=data.get("me") == name)
        if allowed:
            latest = load()
            if not latest.get("analysis", {}).get(name, {}).get("enabled"):
                report.pop("deep", None)
            elif latest.get("me") != name:
                report["deep"].pop("weeks", None)
        return report

    @routes.get("/meetings")
    def meetings(name: str):
        require(name)
        rows = []
        for folder in folders():
            speakers = (result(folder) or {}).get("speakers", {})
            if any(p.get("label") == name and (p.get("matched") or p.get("named")) for p in speakers.values()):
                item = meta(folder)
                video = item.get("kind") == "video" or item.get("source") == "video"
                rows.append(dict(id=folder.name, title=item["title"], date=item["created"],
                                 kind="video" if video else "meet", tab="people" if not video else "read"))
        return sorted(rows, key=lambda r: r["date"], reverse=True)

    return routes

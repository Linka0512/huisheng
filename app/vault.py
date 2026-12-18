"""Work directly with the selected Obsidian folder, without copying its index or contents."""
import hashlib
import json
import os
import re
import threading
import uuid
from datetime import datetime
from pathlib import Path

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from config import DATA

routes = APIRouter(prefix="/api/vault")
_settings = DATA / "vault.json"
_lock = threading.RLock()
pick_folder = None


class Connection(BaseModel):
    path: str
    folder: str = "会声/会议"


def _root(path):
    if not path:
        raise HTTPException(409, "请先连接 Obsidian 知识库")
    root = Path(path)
    if not root.is_absolute() or not (root / ".obsidian").is_dir():
        raise HTTPException(400, "找不到 .obsidian，请选择已在 Obsidian 打开过的知识库根目录")
    return root.resolve()


def _child(root, rel):
    parts = rel.replace("\\", "/").split("/")
    target = root
    for part in parts:
        if (not part or part.startswith(".") or part.endswith((" ", "."))
                or re.search(r'[<>:"|?*\x00-\x1f]', part) or Path(part).is_reserved()):
            raise HTTPException(400, "请使用知识库内的相对路径，不含隐藏目录或特殊字符")
        target = target / part
        if target.is_symlink() or (hasattr(target, "is_junction") and target.is_junction()):
            raise HTTPException(400, "不支持链接目录或文件")
    if not target.resolve().is_relative_to(root):
        raise HTTPException(400, "路径不在知识库中")
    return target


@routes.get("")
def connection():
    if not _settings.exists():
        return {"path": "", "folder": "会声/会议"}
    return json.loads(_settings.read_text(encoding="utf-8"))


@routes.post("/pick")
def choose():
    if not pick_folder:
        raise HTTPException(400, "浏览器模式请粘贴知识库文件夹路径")
    return {"path": pick_folder()}


@routes.put("")
def connect(body: Connection):
    path = body.path.strip().strip('"')
    folder = body.folder.strip().replace("\\", "/")
    if path:
        root = _root(path)
        if _child(root, folder).is_file():
            raise HTTPException(400, "归档目录不能是文件")
        path = str(root)
    with _lock:
        tmp = _settings.with_suffix(".tmp")
        tmp.write_text(json.dumps(dict(path=path, folder=folder)), encoding="utf-8")
        tmp.replace(_settings)
    return connection()


def _supported(p):
    return p.suffix.lower() in {".md", ".excalidraw"}


@routes.get("/files")
def files():
    root = _root(connection()["path"])
    result = []
    for directory, dirs, names in os.walk(root):
        folder = Path(directory)
        dirs[:] = [d for d in dirs if not d.startswith(".") and not (folder / d).is_symlink()
                   and not getattr(folder / d, "is_junction", lambda: False)()]
        for name in names:
            p = folder / name
            if not name.startswith(".") and _supported(p) and not p.is_symlink():
                result.append(p.relative_to(root).as_posix())
    return sorted(result, key=str.casefold)


@routes.get("/file")
def read(path: str):
    p = _child(_root(connection()["path"]), path)
    if not _supported(p) or not p.is_file():
        raise HTTPException(404, "笔记已移动或不存在，请刷新知识库")
    if p.stat().st_size > 32 * 1024 * 1024:
        raise HTTPException(413, "文件超过 32 MB，请在 Obsidian 中查看")
    try:
        text = p.read_text(encoding="utf-8-sig")
    except (UnicodeError, OSError) as error:
        raise HTTPException(400, "无法读取此笔记，请在 Obsidian 中检查") from error
    drawing = path.lower().endswith((".excalidraw", ".excalidraw.md")) or (
        "excalidraw-plugin:" in text[:3000] and "## Drawing" in text)
    return {"text": text, "drawing": drawing}


def _name(text):
    return re.sub(r'[\\/:*?"<>|#\[\]^\x00-\x1f]', " ", text)[:65].strip(" .") or "未命名"


def _digest(text):
    return hashlib.sha256(text.encode()).hexdigest()


def _archive_body(data, meta):
    lines = ["# " + meta["title"], "", meta["created"][:16].replace("T", " ")]
    section = ""
    for item in data["selected"]:
        if item["title"] != section:
            section = item["title"]
            lines.extend(("", "## " + section, ""))
        text = item["text"].strip()
        if item["kind"] == "todos":
            extra = " · ".join(filter(None, (item.get("owner"), item.get("due"))))
            text = ("- [x] " if item.get("done") else "- [ ] ") + text + (" · " + extra if extra else "")
        elif item["kind"] not in ("summary", "headline"):
            text = "- " + text
        lines.extend((text, ""))
    return "\n".join(lines).strip()


def archive_meeting(d, data, meta, *, markdown=None):
    with _lock:
        config = connection()
        if not config["path"]:
            return ""
        root = _root(config["path"])
        full = markdown is not None
        ident = _digest(("minutes:" if full else "") + d.name)[:12]
        folder = _child(root, config["folder"])
        filename = meta["created"][:10] + " " + _name(meta["title"]) + (" 纪要 " if full else " ") + ident + ".md"
        path = _child(root, config["folder"] + "/" + filename)
        previous = d / "archive.json"
        if full and folder.is_dir():
            existing = next(folder.glob("* 纪要 " + ident + ".md"), None)
            if existing:
                path = _child(root, existing.relative_to(root).as_posix())
        elif not full and previous.exists():
            old = json.loads(previous.read_text("utf-8")).get("vault_path")
            if old and _child(root, old).is_file():
                path = _child(root, old)
        body = markdown.strip() if full else _archive_body(data, meta)
        marker = "<!-- huisheng:" + ident + ":"
        end = "<!-- /huisheng:" + ident + " -->"
        block = marker + _digest(body) + " -->\n" + body + "\n" + end
        try:
            folder.mkdir(parents=True, exist_ok=True)
            if path.is_symlink():
                raise HTTPException(409, "无法写入链接文件")
            if not path.exists():
                with path.open("x", encoding="utf-8") as out:
                    out.write(block + "\n")
            else:
                # Only replace our own unchanged section. Handwritten additions stay in place.
                source = path.read_bytes()
                old_text = source.decode("utf-8").replace("\r\n", "\n")
                found = re.search(re.escape(marker) + r"([0-9a-f]{64}) -->\n(.*?)\n" + re.escape(end), old_text, re.S)
                if not found or _digest(found[2]) != found[1]:
                    raise HTTPException(409, "Obsidian 中的正文已修改，未覆盖。请先移走原文件再导出。")
                updated = old_text[:found.start()] + block + old_text[found.end():]
                if updated != old_text:
                    draft = path.with_suffix("." + uuid.uuid4().hex + ".tmp")
                    try:
                        draft.write_text(updated, encoding="utf-8")
                        if path.read_bytes() != source:
                            raise HTTPException(409, "笔记刚刚发生变化，请重新归档")
                        draft.replace(path)
                    finally:
                        draft.unlink(missing_ok=True)
        except (OSError, UnicodeError) as error:
            raise HTTPException(409, "归档未完成，请检查知识库目录权限和文件状态") from error
        return path.relative_to(root).as_posix()


class Review(BaseModel):
    title: str
    text: str


@routes.post("/review")
def save_review(body: Review):
    if not body.text.strip():
        raise HTTPException(400, "没有可归档的内容")
    with _lock:
        config = connection()
        root = _root(config["path"])
        folder = _child(root, config["folder"]).parent / "讨论"
        _child(root, folder.relative_to(root).as_posix())
        filename = datetime.now().strftime("%Y-%m-%d %H%M%S ") + _name(body.title)
        path = folder / (filename + ".md")
        try:
            folder.mkdir(exist_ok=True, parents=True)
            with path.open("x", encoding="utf-8") as out:
                out.write("# " + body.title + "\n\n" + body.text.strip() + "\n")
        except OSError as err:
            raise HTTPException(409, "未写入知识库，请检查文件名或目录权限") from err
        return {"path": path.relative_to(root).as_posix()}

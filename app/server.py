"""会声 后端：FastAPI + WebSocket，驱动录音、实时转写、会后精校与会议库。"""
import asyncio
import datetime as dt
import faulthandler
import io
import json
import os
import queue
import re
import shutil
import sys
import threading
import time
import traceback
from pathlib import Path

import numpy as np
import soundfile as sf
from fastapi import Body, FastAPI, File, HTTPException, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, Response
from fastapi.staticfiles import StaticFiles

import sysutil
from audio_capture import Recorder, list_devices
from config import DATA, CRASH_LOG, FAVORITES_DIR, meeting_path, VERSION, FOREIGN, HOTWORDS_FILE, LANGUAGES, RECORDINGS_DIR, ROOT, SR, load_settings, save_settings
from offline_text import PARA_CHARS, join

WEB = ROOT / "web"
_crash_log = open(CRASH_LOG, "a", encoding="utf-8")
faulthandler.enable(_crash_log, all_threads=True)
app = FastAPI()


# ================================================================ 推送
class Hub:
    """把任意线程里的事件推给所有已连接的界面。"""

    def __init__(self):
        self.clients = set()
        self.loop = None

    def emit(self, msg):
        if not self.loop:
            return
        for q in list(self.clients):
            self.loop.call_soon_threadsafe(q.put_nowait, msg)


hub = Hub()
state = {"models": "loading", "error": None, "device": None, "version": VERSION, "platform": sys.platform}
db = None                       # VoiceprintDB
rec = None                      # 当前录音 Session
jobs = []                       # 精校任务（最近 30 个）
job_q = queue.Queue()
lock = threading.RLock()


class Session:
    def __init__(self, mid, title):
        self.id, self.title = mid, title
        self.finals = []
        self.marks = []
        self.partial = None
        self.started = time.time()
        self.recorder = self.live = self.tr = self.screen = None


# ================================================================ 工具
def all_meeting_dirs():
    ds = [p for base in (RECORDINGS_DIR, FAVORITES_DIR) for p in base.iterdir() if p.is_dir()]
    return sorted(ds, key=lambda p: p.name, reverse=True)


def mdir(mid):
    d = meeting_path(mid).resolve()
    if d.parent not in (RECORDINGS_DIR.resolve(), FAVORITES_DIR.resolve()) or not d.is_dir():
        raise HTTPException(404, "会议不存在")
    return d


def read_meta(d):
    f = d / "meeting.json"
    meta = json.loads(f.read_text(encoding="utf-8")) if f.exists() else {}
    if "title" not in meta:
        m = re.match(r"\d{4}-\d{2}-\d{2}_\d{4,6}_(.*)", d.name)
        meta["title"] = m.group(1) if m else d.name
    if "created" not in meta:
        m = re.match(r"(\d{4})-(\d{2})-(\d{2})_(\d{2})(\d{2})", d.name)
        meta["created"] = (f"{m[1]}-{m[2]}-{m[3]}T{m[4]}:{m[5]}:00" if m else
                           dt.datetime.fromtimestamp(d.stat().st_mtime).isoformat(timespec="seconds"))
    return meta


def write_meta(d, **kw):
    meta = read_meta(d)
    meta.update(kw)
    (d / "meeting.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
    return meta


def safe_name(s, default="会议"):
    s = "".join(c for c in (s or "").strip() if c not in '\\/:*?"<>|\r\n\t')
    return s[:60] or default


def new_meeting_dir(title):
    base = f"{dt.datetime.now():%Y-%m-%d_%H%M%S}_{safe_name(title)}"
    d, k = RECORDINGS_DIR / base, 2
    while d.exists():
        d, k = RECORDINGS_DIR / f"{base}-{k}", k + 1
    d.mkdir(parents=True)
    return d


def load_result(d):
    f = d / "result.json"
    try:
        return json.loads(f.read_text(encoding="utf-8")) if f.exists() else None
    except ValueError:
        return None


def kind_of(meta):
    return meta.get("kind") or ("video" if meta.get("source") == "video" else "meeting")


def needs_naming(result):
    used = {x["spk"] for x in result["sentences"]}
    return [s for s, i in result["speakers"].items()
            if s in used and not i.get("matched") and not i.get("named") and not i.get("skipped")]


def job_for(mid):
    for j in reversed(jobs):
        if j["id"] == mid:
            return j
    return None


def meeting_summary(d):
    meta = read_meta(d)
    result = load_result(d)
    j = job_for(d.name)
    if rec and rec.id == d.name:
        status = "recording"
    elif j and j["status"] in ("queued", "running", "downloading"):
        status = "processing"
    elif result is not None:
        status = "done"
    elif meta.get("error"):
        status = "failed"
    else:
        status = "unprocessed"
    people = len({i["label"] for i in result["speakers"].values()}) if result else 0
    return {
        "id": d.name, "title": meta["title"], "created": meta["created"],
        "source": meta.get("source", "record"), "site": meta.get("site", ""),
        "duration": (result or {}).get("duration") or meta.get("duration"),
        "status": status, "stage": j["stage"] if j and status == "processing" else None,
        "needs": len(needs_naming(result)) if result and kind_of(meta) == "meeting" else 0, "people": people,
        "kind": kind_of(meta), "screen": bool(meta.get("video_map")), "favorite": d.parent == FAVORITES_DIR, "event": meta.get("event_id", ""),
        "tags": meta.get("tags", []), "category": meta.get("category", ""),
    }


def list_meetings(q="", kind=""):
    q = q.strip().lower()
    out = []
    for d in all_meeting_dirs():
        try:
            s = meeting_summary(d)
        except Exception:  # noqa: BLE001
            continue
        if kind and s["kind"] != kind:
            continue
        if q:
            meta = read_meta(d)
            hay = " ".join([s["title"], s["category"], " ".join(s["tags"]), meta.get("summary", "")]).lower()
            for f in ("transcript.txt", "live.md"):
                if (d / f).exists():
                    hay += (d / f).read_text(encoding="utf-8", errors="ignore").lower()
            if q not in hay:
                continue
        out.append(s)
    return out


# ================================================================ 后台：模型 & 精校队列
def preload():
    global db
    try:
        import models
        models.vad(); models.live_asr(); models.spk()
        db = models.VoiceprintDB()
        if load_settings()["language"] in ("zh", "mixed"):
            import numpy as _np
            from live_asr import recognize_final
            recognize_final(_np.zeros(16000, _np.float32), "zh")       # 预热实时定稿用的 Paraformer
        state.update(models="ready", device="GPU" if "cuda" in models.DEVICE else "CPU")
    except Exception:  # noqa: BLE001
        state.update(models="error", error=traceback.format_exc())
    hub.emit({"type": "state", "state": public_state()})


def enqueue(mid, audio):
    with lock:
        j = {"id": mid, "title": read_meta(meeting_path(mid))["title"], "audio": str(audio),
             "status": "queued", "stage": "排队中"}
        jobs.append(j)
        del jobs[:-30]
    job_q.put(j)
    hub.emit({"type": "jobs", "jobs": public_jobs()})


def worker():
    """精校队列：每个任务在独立子进程里跑（见 offline_worker.py）。"""
    import subprocess
    import sys
    while True:
        j = job_q.get()
        d = meeting_path(j["id"])
        if not d.exists():
            j["status"] = "error"
            continue
        j.update(status="running", stage="开始精校")
        hub.emit({"type": "jobs", "jobs": public_jobs()})
        meta = read_meta(d)
        n = meta.get("num_speakers")
        lang = meta.get("language") or load_settings()["language"]
        err = None
        # 这台机器 CPU 偶发不稳定：子进程崩了就自动重试，最多 3 次
        for attempt in range(1, 4):
            err = None
            try:
                with open(d / "offline.log", "a" if attempt > 1 else "w", encoding="utf-8") as log:
                    p = subprocess.Popen(
                        [sys.executable, str(ROOT / "offline_worker.py"), j["audio"], str(d), str(n or ""), lang],
                        cwd=str(ROOT), stdout=subprocess.PIPE, stderr=log, text=True, encoding="utf-8",
                        env={**os.environ, "PYTHONIOENCODING": "utf-8"},
                        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
                    for line in p.stdout:
                        try:
                            msg = json.loads(line)
                        except ValueError:
                            continue
                        if "stage" in msg:
                            j["stage"] = msg["stage"] + (f"（第 {attempt} 次尝试）" if attempt > 1 else "")
                            hub.emit({"type": "jobs", "jobs": public_jobs()})
                        elif "error" in msg:
                            err = msg["error"]
                    code = p.wait()
                if code != 0 and not err:
                    err = f"整理程序意外退出（代码 0x{code & 0xFFFFFFFF:08X}）"
            except Exception as e:  # noqa: BLE001
                err = str(e)
            if not err:
                break
            j["stage"] = f"出错了，正在重试（{attempt}/3）"
            hub.emit({"type": "jobs", "jobs": public_jobs()})
        result = load_result(d) if not err else None
        if result:
            write_meta(d, duration=result["duration"], error=None, language=result.get("language") or lang)
            j.update(status="done", stage="完成")
            hub.emit({"type": "meeting_done", "id": j["id"], "title": j["title"],
                      "needs": len(needs_naming(result)) if kind_of(read_meta(d)) == "meeting" else 0})
            st = load_settings()
            foreign = result.get("language") in FOREIGN
            do_tr = foreign and st.get("ai_translate", True)
            if active_provider() and (st.get("ai_auto") or st.get("ai_proofread") or do_tr):
                run_ai(j["id"], do_proofread=st.get("ai_proofread", True) and not foreign,
                       do_minutes=st.get("ai_auto", True), do_translate=do_tr)
        else:
            err = err or "没有生成结果"
            write_meta(d, error=err)
            j.update(status="error", stage=f"失败：{err}")
        hub.emit({"type": "jobs", "jobs": public_jobs()})
        hub.emit({"type": "meetings"})


def public_jobs():
    return [{k: v for k, v in j.items() if k != "audio"} for j in jobs]


def public_rec():
    if not rec:
        return None
    return {"id": rec.id, "title": rec.title, "elapsed": rec.recorder.elapsed if rec.recorder else 0,
            "finals": rec.finals, "partial": rec.partial, "marks": rec.marks,
            "paused": bool(rec.recorder and rec.recorder.paused), "screen": bool(rec.screen)}


def public_state():
    import hotkey
    return {**state, "recording": public_rec(), "jobs": public_jobs(), "note": public_note(),
            "hotkey": {**hotkey.state, "choices": hotkey.CHOICES}}


@app.on_event("startup")
async def _startup():
    hub.loop = asyncio.get_running_loop()
    threading.Thread(target=preload, daemon=True).start()
    threading.Thread(target=worker, daemon=True).start()
    threading.Thread(target=note_worker, daemon=True).start()
    import hotkey
    hotkey.start(lambda: toggle_note("hotkey"), load_settings().get("hotkey") or "Ctrl+Alt+Space")
    if load_settings().get("mobile_enabled"):
        try:
            mobile_start()
        except Exception:  # noqa: BLE001
            traceback.print_exc()
    asyncio.create_task(ticker())


async def ticker():
    k = 0
    while True:
        await asyncio.sleep(0.1)
        k += 1
        if k % 150 == 0:                # 每 15 秒看一眼日程
            try:
                await asyncio.to_thread(check_reminders)
            except Exception:  # noqa: BLE001
                traceback.print_exc()
        nr = note_rec.get("recorder")
        if nr and nr.running:
            hub.emit({"type": "note_tick", "t": round(nr.elapsed, 1), "level": round(max(nr.levels), 4)})
            if nr.elapsed >= NOTE_MAX_SEC:
                threading.Thread(target=toggle_note, args=("auto",), daemon=True).start()
        r = rec
        if r and r.recorder and r.recorder.running:
            m, s = r.recorder.levels
            hub.emit({"type": "tick", "t": round(r.recorder.elapsed, 2), "mic": round(m, 4), "sys": round(s, 4),
                      "paused": r.recorder.paused})


# ================================================================ WebSocket
@app.websocket("/ws")
async def ws_endpoint(ws: WebSocket):
    await ws.accept()
    q = asyncio.Queue()
    hub.clients.add(q)
    try:
        await ws.send_json({"type": "state", "state": public_state()})
        while True:
            await ws.send_json(await q.get())
    except (WebSocketDisconnect, RuntimeError):
        pass
    finally:
        hub.clients.discard(q)


# ================================================================ 录音
@app.get("/api/state")
def get_state():
    return public_state()


@app.get("/api/devices")
def devices():
    mics, loops, dmic, dloop = list_devices()
    return {
        "mics": [{"index": d["index"], "name": d["name"]} for d in mics],
        "loops": [{"index": d["index"], "name": d["name"].replace(" [Loopback]", "")} for d in loops],
        "default_mic": dmic, "default_loop": dloop,
    }


@app.post("/api/record/start")
def record_start(body: dict = Body(...)):
    global rec
    if state["models"] != "ready":
        raise HTTPException(409, "模型还在加载，请稍等")
    with lock:
        if rec:
            raise HTTPException(409, "已经在录音了")
        mic, sysd = body.get("mic"), body.get("sys")
        if mic is None and sysd is None:
            raise HTTPException(400, "至少选择一个声音来源")
        remember_mic(mic)
        from live_asr import LiveTranscriber
        title = safe_name(body.get("title"), "未命名会议")
        d = new_meeting_dir(title)
        ev = None
        if body.get("event_id"):
            import calendar_store
            ev = next((x for x in calendar_store.load() if x["id"] == body["event_id"]), None)
        n = body.get("num_speakers")
        lang = body.get("language") if body.get("language") in LANGUAGES else load_settings()["language"]
        write_meta(d, title=title, created=dt.datetime.now().isoformat(timespec="seconds"),
                   source="record", num_speakers=int(n) if n else None, language=lang)
        s = Session(d.name, title)

        def on_partial(p):
            s.partial = p
            hub.emit({"type": "partial", "id": s.id, "partial": p})

        tr_on = bool(body.get("translate")) and lang in FOREIGN and active_provider()
        if tr_on:
            import translate

            def on_tr(i, zh):
                if zh is None:
                    hub.emit({"type": "live_tr", "id": s.id, "i": i, "error": s.tr.error})
                    return
                if i < len(s.finals):
                    s.finals[i]["zh"] = zh
                hub.emit({"type": "live_tr", "id": s.id, "i": i, "zh": zh})
            s.tr = translate.LiveTranslator(active_provider(), lang, on_tr, meeting=d.name)

        def on_final(seg):
            seg["i"] = len(s.finals)
            s.finals.append(seg)
            if s.tr:
                s.tr.add(seg["i"], seg["text"])
            s.partial = None
            mm, ss = divmod(int(seg["start"]), 60)
            with open(d / "live.md", "a", encoding="utf-8") as f:
                f.write(f"[{mm:02d}:{ss:02d}] {seg['speaker']}：{seg['text']}\n\n")
            hub.emit({"type": "final", "id": s.id, "final": seg})

        def on_merge(old, new):
            for f in s.finals:
                if f["speaker"] == old:
                    f["speaker"] = new
            with open(d / "live.md", "w", encoding="utf-8") as fh:
                for f in s.finals:
                    mm, ss = divmod(int(f["start"]), 60)
                    fh.write(f"[{mm:02d}:{ss:02d}] {f['speaker']}：{f['text']}\n\n")
            hub.emit({"type": "merge", "id": s.id, "from": old, "to": new})

        s.live = LiveTranscriber(db, on_partial, on_final, language=LANGUAGES[lang][0],
                                 max_speakers=int(n) if n else None, on_merge=on_merge)
        s.recorder = Recorder(d / "audio.wav", mic, sysd, on_audio=s.live.feed)
        try:
            if body.get("screen") is not None:
                import screen
                mons = screen.monitors()
                if not mons:
                    raise RuntimeError("这台电脑上暂时不能录屏（macOS 版还不支持）")
                mon = next((m for m in mons if m["index"] == int(body["screen"])), mons[0])
                rg = body.get("region") or {}
                if all(isinstance(rg.get(k), int) for k in ("x", "y", "w", "h")) and rg["w"] >= 64 and rg["h"] >= 64:
                    mon = {**rg, "name": f"自选区域（{rg['w']}×{rg['h']}）"}
                s.screen = screen.ScreenRecorder(d / "video.mp4", mon)
                s.screen.start()                  # 先让录屏跑起来，再开始录音，好对齐时间
            s.recorder.start()
            if s.screen:
                s.screen.anchor(0)
                write_meta(d, video_map=s.screen.anchors, screen_name=mon["name"])
        except Exception as e:  # noqa: BLE001
            s.live.close()
            if s.screen:
                s.screen.stop()
            try:
                s.recorder.stop()
            except Exception:  # noqa: BLE001
                pass
            shutil.rmtree(d, ignore_errors=True)
            raise HTTPException(500, f"无法开始录音：{e}")
        if ev:
            import calendar_store
            calendar_store.link_meeting(ev["id"], d.name)
            write_meta(d, event_id=ev["id"])
        rec = s
    hub.emit({"type": "state", "state": public_state()})
    hub.emit({"type": "meetings"})
    return {"id": s.id}


def stop_recording():
    global rec
    with lock:
        s, rec = rec, None
    if not s:
        return None
    s.recorder.stop()
    write_meta(meeting_path(s.id), duration=s.recorder.elapsed)
    if s.screen:
        threading.Thread(target=s.screen.stop, daemon=True).start()

    def finish():
        s.live.close()
        if s.tr:
            s.tr.close()
            time.sleep(3)          # 等最后几句翻译回来，再写进实时字幕记录
            with open(meeting_path(s.id) / "live.md", "w", encoding="utf-8") as fh:
                for x in s.finals:
                    mm, ss = divmod(int(x["start"]), 60)
                    fh.write(f"[{mm:02d}:{ss:02d}] {x['speaker']}：{x['text']}\n" + (f"> {x['zh']}\n" if x.get("zh") else "") + "\n")
        enqueue(s.id, meeting_path(s.id) / "audio.wav")

    threading.Thread(target=finish, daemon=True).start()
    return s


@app.post("/api/record/stop")
def record_stop():
    s = stop_recording()
    if not s:
        raise HTTPException(409, "当前没有在录音")
    hub.emit({"type": "state", "state": public_state()})
    hub.emit({"type": "meetings"})
    return {"id": s.id}


@app.post("/api/record/mark")
def record_mark():
    """录音中按“标记重点”：记下前 5 秒到现在这一段。"""
    import offline
    s = rec
    if not s:
        raise HTTPException(409, "当前没有在录音")
    t = s.recorder.elapsed
    m = {"start": round(max(0.0, t - 5), 2), "end": round(t, 2), "kind": "手动", "status": "on", "text": ""}
    s.marks.append(m)
    offline.save_marks(meeting_path(s.id), [dict(x) for x in s.marks])
    hub.emit({"type": "mark", "id": s.id, "mark": m})
    return m


@app.post("/api/record/flash")
def record_flash(body: dict = Body(...)):
    """会议闪念：开会时临时想到的问题、想补充的话，记在这个时间点上。"""
    import offline
    s = rec
    if not s:
        raise HTTPException(409, "当前没有在录音")
    text = (body.get("text") or "").strip()[:500]
    if not text:
        raise HTTPException(400, "写点什么再记")
    t = s.recorder.elapsed
    m = {"start": round(t, 2), "end": round(t + 1, 2), "kind": "闪念", "status": "on", "text": text,
         "source": "user"}
    s.marks.append(m)
    offline.save_marks(meeting_path(s.id), [dict(x) for x in s.marks])
    hub.emit({"type": "mark", "id": s.id, "mark": m})
    return m


@app.post("/api/record/pause")
def record_pause(body: dict = Body(...)):
    s = rec
    if not s:
        raise HTTPException(409, "当前没有在录音")
    was = s.recorder.paused
    s.recorder.paused = bool(body.get("paused"))
    if s.screen and was and not s.recorder.paused:      # 继续：录屏一直在录，记一个新的对齐点
        s.screen.anchor(s.recorder.elapsed)
        write_meta(meeting_path(s.id), video_map=s.screen.anchors)
    hub.emit({"type": "state", "state": public_state()})
    return {"paused": s.recorder.paused}


# ================================================================ 想法（碎碎念）
NOTE_MAX_SEC = 180
note_rec = {}                     # {"id", "recorder"}
note_q = queue.Queue()
note_lock = threading.Lock()


def remember_mic(index):
    if index is None:
        return
    try:
        mics, _, _, _ = list_devices()
        name = next((d["name"] for d in mics if d["index"] == index), "")
        if name:
            save_settings(mic_name=name)
    except Exception:  # noqa: BLE001
        pass


def note_mic():
    mics, _, dmic, _ = list_devices()
    name = load_settings().get("mic_name")
    hit = next((d["index"] for d in mics if d["name"] == name), None)
    return hit if hit is not None else (dmic if dmic is not None and dmic >= 0 else (mics[0]["index"] if mics else None))


def public_note():
    r = note_rec.get("recorder")
    return {"id": note_rec["id"], "elapsed": r.elapsed} if r and r.running else None


def _beep(freqs):
    sysutil.beep(freqs)


def toggle_note(source="button", mic=None):
    """开始 / 结束记一条想法。返回 {"recording": bool, "id": ...}。"""
    import notes
    with note_lock:
        r = note_rec.get("recorder")
        if r and r.running:                                  # 结束
            r.stop()
            nid = note_rec.pop("id")
            note_rec.clear()
            notes.update(nid, status="queued", duration=r.elapsed)
            note_q.put(nid)
            _beep([660, 440])
            hub.emit({"type": "note", "id": nid, "status": "queued"})
            hub.emit({"type": "state", "state": public_state()})
            return {"recording": False, "id": nid}
        if state["models"] != "ready":
            raise HTTPException(409, "识别模型还在加载，请稍等")
        mic = mic if mic is not None else note_mic()
        if mic is None:
            raise HTTPException(400, "没有找到麦克风")
        it = notes.new(source)
        rec_ = Recorder(notes.NOTES_DIR / it["audio"], mic, None)
        try:
            rec_.start()
        except Exception as e:  # noqa: BLE001
            notes.delete(it["id"])
            raise HTTPException(500, f"麦克风打不开：{e}")
        note_rec.update(id=it["id"], recorder=rec_)
        _beep([880])
        hub.emit({"type": "note", "id": it["id"], "status": "recording"})
        hub.emit({"type": "state", "state": public_state()})
        return {"recording": True, "id": it["id"]}


def note_worker():
    import notes
    while True:
        nid = note_q.get()
        while state["models"] == "loading":
            time.sleep(0.5)
        hub.emit({"type": "note", "id": nid, "status": "transcribing"})
        lang = LANGUAGES[load_settings()["language"]][0]
        it = notes.process(nid, active_provider(), lang, " ".join(get_hotwords()["words"]))
        hub.emit({"type": "note", "id": nid, "status": (it or {}).get("status", "error"), "note": it})


@app.put("/api/hotkey")
def set_hotkey(body: dict = Body(...)):
    import hotkey
    try:
        st = hotkey.change(body.get("label", ""))
    except (ValueError, RuntimeError) as e:
        raise HTTPException(400, str(e))
    save_settings(hotkey=st["wanted"])
    hub.emit({"type": "state", "state": public_state()})
    return st


@app.get("/api/notes")
def list_notes(q: str = "", tag: str = ""):
    import notes
    items = notes.load()
    q = q.strip().lower()
    if q:
        items = [x for x in items if q in (x.get("text", "") + x.get("title", "") + " ".join(x.get("tags", []))).lower()]
    if tag:
        items = [x for x in items if tag in x.get("tags", []) or tag == x.get("kind")]
    return items


@app.post("/api/notes/toggle")
def api_toggle_note(body: dict = Body(default={})):
    if body.get("mic") is not None:
        remember_mic(body["mic"])
    return toggle_note("button", body.get("mic"))


@app.post("/api/notes/{nid}")
def edit_note(nid: str, body: dict = Body(...)):
    import notes
    upd = {k: body[k] for k in ("text", "title", "kind") if k in body}
    if "tags" in body:
        upd["tags"] = [str(t).strip()[:12] for t in body["tags"] if str(t).strip()][:5]
    if "kind" in upd and upd["kind"] not in notes.KINDS:
        raise HTTPException(400, "不支持的类型")
    it = notes.update(nid, **upd)
    if not it:
        raise HTTPException(404, "没有这条想法")
    return it


@app.post("/api/notes/{nid}/retry")
def retry_note(nid: str):
    import notes
    if not notes.update(nid, status="queued"):
        raise HTTPException(404, "没有这条想法")
    note_q.put(nid)
    return {"ok": True}


@app.delete("/api/notes/{nid}")
def del_note(nid: str):
    import notes
    if note_rec.get("id") == nid:
        raise HTTPException(409, "这条还在录")
    if not notes.delete(nid):
        raise HTTPException(404, "没有这条想法")
    return {"ok": True}


@app.get("/api/notes/{nid}/audio")
def note_audio(nid: str):
    import notes
    it = next((x for x in notes.load() if x["id"] == nid), None)
    f = notes.NOTES_DIR / it["audio"] if it and it.get("audio") else None
    if not f or not f.is_file():
        raise HTTPException(404, "找不到录音")
    return FileResponse(str(f), media_type="audio/wav")


# ================================================================ 手机传录音
def receive_file(target, filename, path):
    """手机或电脑导入的一个文件：会议录音进整理队列，想法进想法队列。"""
    import models
    import notes
    path = Path(path)
    if target == "note":
        try:
            it = notes.import_file(path, "phone")
        except Exception:  # noqa: BLE001
            raise HTTPException(400, f"「{filename}」不是能识别的音频")
        notes.update(it["id"], title=Path(filename).stem[:24])
        note_q.put(it["id"])
        hub.emit({"type": "note", "id": it["id"], "status": "queued"})
        return {"type": "note", "id": it["id"]}
    stem = safe_name(Path(filename).stem, "手机录音")
    d = new_meeting_dir(stem)
    dst = d / f"source{path.suffix.lower() or '.bin'}"
    shutil.copyfile(path, dst)
    write_meta(d, title=stem, created=dt.datetime.now().isoformat(timespec="seconds"),
               source="phone", original=filename, language=load_settings()["language"])
    enqueue(d.name, dst)
    hub.emit({"type": "meetings"})
    hub.emit({"type": "received", "title": stem})
    return {"type": "meeting", "id": d.name}


def mobile_info():
    import mobile
    st = load_settings()
    on = mobile.running()
    info = {"enabled": on, "port": mobile.PORT}
    if on:
        u = mobile.url(st["mobile_token"])
        info.update(url=u, qr=mobile.qr_data_url(u), ip=mobile.lan_ip())
    return info


def mobile_start():
    import secrets
    import mobile
    st = load_settings()
    token = st.get("mobile_token") or secrets.token_hex(8)
    save_settings(mobile_token=token, mobile_enabled=True)
    mobile.start(token, receive_file)


@app.get("/api/agent")
def agent_config():
    """给 Claude / Trae / WorkBuddy 等 Agent 用的 MCP 配置。"""
    py = sysutil.venv_python()
    script = str(ROOT / "mcp_server.py")
    cfg = {"mcpServers": {"huisheng": {"command": py, "args": [script]}}}
    return {
        "python": py, "script": script,
        "json": json.dumps(cfg, ensure_ascii=False, indent=2),
        "claude_code": f'claude mcp add huisheng --scope user -- "{py}" "{script}"',
        "folder": str(RECORDINGS_DIR),
    }


@app.get("/api/mobile")
def get_mobile():
    return mobile_info()


@app.put("/api/mobile")
def put_mobile(body: dict = Body(...)):
    import mobile
    if body.get("enabled"):
        mobile_start()
        time.sleep(0.5)
    else:
        mobile.stop()
        save_settings(mobile_enabled=False)
    return mobile_info()


@app.post("/api/mobile/reset")
def reset_mobile():
    import secrets
    import mobile
    save_settings(mobile_token=secrets.token_hex(8))
    if mobile.running():
        mobile.start(load_settings()["mobile_token"], receive_file)
    return mobile_info()


# ================================================================ 导入
@app.post("/api/import")
def import_files(files: list[UploadFile] = File(...), target: str = "meeting", language: str = ""):
    import tempfile
    if target == "note":
        out = []
        for f in files:
            tmp = Path(tempfile.mkdtemp()) / f"in{Path(f.filename or '').suffix.lower() or '.bin'}"
            with open(tmp, "wb") as fh:
                shutil.copyfileobj(f.file, fh)
            try:
                out.append(receive_file("note", f.filename or "录音", tmp)["id"])
            finally:
                shutil.rmtree(tmp.parent, ignore_errors=True)
        return {"ids": out}
    ids = []
    for f in files:
        stem = safe_name(Path(f.filename or "录音").stem, "录音")
        d = new_meeting_dir(stem)
        dst = d / f"source{Path(f.filename or '').suffix.lower() or '.bin'}"
        with open(dst, "wb") as out:
            shutil.copyfileobj(f.file, out)
        lang = language if language == "auto" or language in LANGUAGES else load_settings()["language"]
        write_meta(d, title=stem, created=dt.datetime.now().isoformat(timespec="seconds"), source="import",
                   original=f.filename, language=lang, kind="video" if target == "video" else "meeting")
        if target == "video" and dst.suffix in (".mp4", ".mov", ".mkv", ".webm", ".m4v"):
            try:                       # 视频文件：留一份能在界面里播放的
                os.link(dst, d / f"video{dst.suffix if dst.suffix in ('.mp4', '.webm', '.mkv') else '.mp4'}")
            except OSError:
                shutil.copyfile(dst, d / "video.mp4")
        enqueue(d.name, dst)
        ids.append(d.name)
    hub.emit({"type": "meetings"})
    return {"ids": ids}


# ================================================================ 会议
@app.get("/api/meetings")
def meetings(q: str = "", kind: str = ""):
    return list_meetings(q, kind)


@app.get("/api/meetings/{mid}")
def meeting(mid: str):
    d = mdir(mid)
    s = meeting_summary(d)
    result = load_result(d)
    meta0 = read_meta(d)
    vid = video_file(d)
    out = {**s, "people": [], "paragraphs": [], "segments": [], "naming": [], "marks": [], "minutes": None,
           "video": bool(vid), "video_url": meta0.get("video_url", ""), "uploader": meta0.get("uploader", ""),
           "error": meta0.get("error") or "",
           "download": job_for(mid)["stage"] if job_for(mid) and job_for(mid)["status"] == "downloading" else "",
           "chapters": [], "chat": [], "usage": None, "title_before": "",
           "ai": {"status": "none", "error": ""},
           "markdown": "", "plain": "", "live": ""}
    if (d / "live.md").exists():
        out["live"] = (d / "live.md").read_text(encoding="utf-8", errors="ignore")
    if not result:
        return out
    # 以“姓名”聚合发言人（起了同一个名字即同一人）
    labels, dur = [], {}
    for sent in result["sentences"]:
        lab = result["speakers"][sent["spk"]]["label"]
        if lab not in labels:
            labels.append(lab)
        dur[lab] = dur.get(lab, 0) + sent["end"] - sent["start"]
    total = sum(dur.values()) or 1
    pending = set(needs_naming(result))
    for lab in labels:
        spks = [k for k, i in result["speakers"].items() if i["label"] == lab]
        known = any(result["speakers"][k].get("matched") or result["speakers"][k].get("named") for k in spks)
        out["people"].append({"label": lab, "minutes": round(dur[lab] / 60, 1),
                              "share": round(dur[lab] / total, 3), "known": known,
                              "pending": any(k in pending for k in spks), "spks": spks})
    idx = {lab: i for i, lab in enumerate(labels)}
    for sent in result["sentences"]:
        p = idx[result["speakers"][sent["spk"]]["label"]]
        out["segments"].append([p, round(sent["start"], 2), round(sent["end"], 2)])
        paras = out["paragraphs"]
        orig = sent.get("orig", sent["text"])
        if paras and paras[-1]["p"] == p and len(paras[-1]["text"]) < PARA_CHARS:
            paras[-1]["text"] = join(paras[-1]["text"], sent["text"])
            paras[-1]["orig"] = join(paras[-1]["orig"], orig)
            paras[-1]["zh"] += sent.get("zh", "")
            paras[-1]["fixed"] = paras[-1]["fixed"] or "orig" in sent
            paras[-1]["end"] = sent["end"]
        else:
            paras.append({"p": p, "start": sent["start"], "end": sent["end"], "text": sent["text"],
                          "orig": orig, "fixed": "orig" in sent, "zh": sent.get("zh", "")})
    out["kind"] = kind_of(meta0)
    out["vmap"] = meta0.get("video_map") or []
    if out["kind"] == "video":
        pending = set()
        for p_ in out["people"]:
            p_["pending"] = False
    for k in result["speakers"]:
        if k in pending:
            i = result["speakers"][k]
            out["naming"].append({"spk": k, "label": i["label"], "p": idx.get(i["label"], 0),
                                  "minutes": round(sum(x["end"] - x["start"] for x in result["sentences"]
                                                       if x["spk"] == k) / 60, 1),
                                  "sample": i.get("sample"), "sample_text": i.get("sample_text", "")})
    import offline
    mins = d / "minutes.json"
    out["minutes"] = json.loads(mins.read_text(encoding="utf-8")) if mins.exists() else None
    out["ai"] = ai_jobs.get(mid) or {"status": "done" if out["minutes"] else "none", "stage": "", "error": ""}
    out["proofread"] = result.get("proofread")
    import minutes as _m
    meta = read_meta(d)
    out["chapters"] = _m.chapters(out["minutes"])
    out["title_before"] = meta.get("title_before", "") if meta.get("title_by") == "ai" else ""
    out["chat"] = _m.load_chat(d).get("turns", [])
    out["usage"] = meeting_usage(mid)
    out["language"] = result.get("language") or meta.get("language", "")
    out["foreign"] = out["language"] in FOREIGN
    out["translated"] = result.get("translated")
    out["subs"] = [[round(x["start"], 2), round(x["end"], 2), x["text"], x.get("zh", "")] for x in result["sentences"]]
    if not (d / "marks.json").exists():      # 旧会议第一次打开：补上建议重点
        offline.save_marks(d, offline.suggest_marks(result["sentences"]))
    out["marks"] = [{**m, "text": offline.mark_text(m, result["sentences"])}
                    for m in offline.load_marks(d) if m.get("status") != "dismissed"]
    for name, key in (("transcript.md", "markdown"), ("transcript.txt", "plain")):
        if (d / name).exists():
            out[key] = (d / name).read_text(encoding="utf-8")
    return out


@app.post("/api/meetings/{mid}/speakers")
def set_speakers(mid: str, body: dict = Body(...)):
    import offline
    d = mdir(mid)
    if load_result(d) is None:
        raise HTTPException(409, "这场会议还没精校完")
    offline.name_speakers(d, body.get("names", {}), db, body.get("skip", []))
    hub.emit({"type": "meetings"})
    return meeting(mid)


@app.post("/api/meetings/{mid}/rename")
def rename_meeting(mid: str, body: dict = Body(...)):
    import offline
    d = mdir(mid)
    title = safe_name(body.get("title"), "")
    if not title:
        raise HTTPException(400, "会议名称不能为空")
    write_meta(d, title=title, title_by="user", title_before="")
    res = load_result(d)
    if res:
        res["meeting"] = title
        (d / "result.json").write_text(json.dumps(res, ensure_ascii=False, indent=2), encoding="utf-8")
        offline.write_outputs(d)
    hub.emit({"type": "meetings"})
    return {"ok": True}


@app.post("/api/meetings/{mid}/process")
def reprocess(mid: str):
    d = mdir(mid)
    audio = next((d / n for n in ("audio.wav",) if (d / n).exists()), None) or next(d.glob("source.*"), None)         or video_file(d)
    if not audio:
        meta = read_meta(d)
        if meta.get("video_url"):               # 视频还没下载下来：重新下载
            write_meta(d, error=None)
            start_download(mid, meta["video_url"])
            hub.emit({"type": "meetings"})
            return {"ok": True}
        raise HTTPException(404, "找不到这场会议的录音文件")
    write_meta(d, error=None)
    enqueue(mid, audio)
    hub.emit({"type": "meetings"})
    return {"ok": True}


@app.delete("/api/meetings/{mid}")
def delete_meeting(mid: str):
    d = mdir(mid)
    if rec and rec.id == mid:
        raise HTTPException(409, "正在录音的会议不能删除")
    j = job_for(mid)
    if j and j["status"] in ("queued", "running"):
        raise HTTPException(409, "正在精校的会议不能删除")
    def _retry(func, path, _exc):
        os.chmod(path, 0o666)
        func(path)
    try:
        shutil.rmtree(d, onexc=_retry) if sys.version_info >= (3, 12) else shutil.rmtree(d, onerror=_retry)
    except OSError as e:
        raise HTTPException(409, f"有文件正被别的程序占用，没删干净：{e.filename or e}。关掉占用它的程序后再试")
    hub.emit({"type": "meetings"})
    return {"ok": True}


@app.post("/api/meetings/{mid}/open")
def open_file(mid: str, body: dict = Body(...)):
    d = mdir(mid)
    target = {"md": d / "transcript.md", "docx": d / "transcript.docx", "folder": d}.get(body.get("what"))
    if not target or not target.exists():
        raise HTTPException(404, "文件还没生成")
    sysutil.open_path(target)
    return {"ok": True}


@app.get("/api/meetings/{mid}/clip")
def clip(mid: str, start: float, end: float):
    d = mdir(mid)
    path = next((d / n for n in ("audio_mono16k.wav", "audio.wav") if (d / n).exists()), None)
    if not path:
        raise HTTPException(404, "找不到录音")
    start, end = max(0.0, start), max(start + 0.2, min(end, start + 120))
    with sf.SoundFile(str(path)) as f:
        f.seek(min(int(start * f.samplerate), f.frames))
        x = f.read(int((end - start) * f.samplerate), dtype="float32", always_2d=True)
        sr = f.samplerate
    buf = io.BytesIO()
    sf.write(buf, x.mean(axis=1), sr, format="WAV", subtype="PCM_16")
    return Response(buf.getvalue(), media_type="audio/wav")


@app.post("/api/meetings/{mid}/reassign")
def reassign(mid: str, body: dict = Body(...)):
    """把一段话改成另一个人说的（只改这段，不动声纹库）。"""
    import offline
    d = mdir(mid)
    res = load_result(d)
    if res is None:
        raise HTTPException(409, "这场会议还没整理完")
    label = safe_name(body.get("label"), "")
    if not label:
        raise HTTPException(400, "名字不能为空")
    start, end = float(body["start"]), float(body["end"])
    spk = next((k for k, i in res["speakers"].items() if i["label"] == label), None)
    if spk is None:
        spk = str(max([int(k) for k in res["speakers"] if k.isdigit()] + [-1]) + 1)
        res["speakers"][spk] = {"label": label, "matched": None, "score": None, "named": True,
                                "sample": [start * 1000, end * 1000], "sample_text": ""}
    hit = 0
    for sent in res["sentences"]:
        if sent["start"] >= start - 0.01 and sent["end"] <= end + 0.01:
            sent["spk"] = spk
            hit += 1
    if not hit:
        raise HTTPException(404, "没找到这段话")
    (d / "result.json").write_text(json.dumps(res, ensure_ascii=False, indent=2), encoding="utf-8")
    offline.write_outputs(d)
    hub.emit({"type": "meetings"})
    return meeting(mid)


@app.post("/api/meetings/{mid}/marks")
def edit_marks(mid: str, body: dict = Body(...)):
    """重点：add（标记一段）/ accept（采纳建议）/ dismiss（忽略建议）/ remove（取消）。"""
    import offline
    d = mdir(mid)
    marks = offline.load_marks(d)
    act = body.get("action")
    if act == "add":
        kind = "闪念" if body.get("kind") == "闪念" else "手动"
        marks.append({"start": float(body["start"]), "end": float(body["end"]), "kind": kind,
                      "status": "on", "text": (body.get("text") or "")[:500]})
    elif act == "edit":
        m = next((x for x in marks if x.get("id") == body.get("id")), None)
        if not m:
            raise HTTPException(404, "没找到这条")
        m["text"] = (body.get("text") or "")[:500]
    else:
        m = next((x for x in marks if x.get("id") == body.get("id")), None)
        if not m:
            raise HTTPException(404, "没找到这个重点")
        if act == "accept":
            m["status"] = "on"
        elif act == "dismiss":
            m["status"] = "dismissed"
        elif act == "remove":
            marks.remove(m)
        else:
            raise HTTPException(400, "不支持的操作")
    offline.save_marks(d, marks)
    if load_result(d):
        offline.write_outputs(d)
    return meeting(mid)


@app.post("/api/meetings/{mid}/edit")
def edit_text(mid: str, body: dict = Body(...)):
    """改一段文字稿：这段里的几句话合并成一句，用新文字替换。"""
    import offline
    d = mdir(mid)
    res = load_result(d)
    if res is None:
        raise HTTPException(409, "这场会议还没整理完")
    text = (body.get("text") or "").strip()
    start, end = float(body["start"]), float(body["end"])
    idx = [i for i, x in enumerate(res["sentences"]) if x["start"] >= start - 0.01 and x["end"] <= end + 0.01]
    if not idx:
        raise HTTPException(404, "没找到这段话")
    first = res["sentences"][idx[0]]
    keep = {**first, "end": res["sentences"][idx[-1]]["end"], "text": text, "edited": True}
    keep.pop("orig", None)          # 手动改过的以手动为准，不再显示“已校对”
    res["sentences"] = [x for i, x in enumerate(res["sentences"]) if i not in idx[1:]]
    res["sentences"][idx[0]] = keep
    if not text:
        res["sentences"].pop(idx[0])
    (d / "result.json").write_text(json.dumps(res, ensure_ascii=False, indent=2), encoding="utf-8")
    offline.write_outputs(d)
    hub.emit({"type": "meetings"})
    return meeting(mid)


# ---------------- 模型服务商
def _providers():
    st = load_settings()
    provs = st.get("providers") or {}
    if not provs and st.get("ai_key"):          # 兼容旧设置：之前只能填 Claude 的 Key
        provs = {"anthropic": {"preset": "anthropic", "api_key": st["ai_key"],
                               "model": st.get("ai_model") or "claude-opus-5-5",
                               "proxy": st.get("ai_proxy") or "system", "base_url": st.get("ai_base_url") or ""}}
        save_settings(providers=provs, active_provider="anthropic", ai_key="")
    return provs


def provider_full(pid):
    import llm
    provs = _providers()
    if pid not in provs:
        return None
    raw = provs[pid]
    preset = next((x for x in llm.PRESETS if x["id"] == raw.get("preset", pid)), {})
    p = {"id": pid, "preset": preset.get("id", pid), "protocol": preset.get("protocol", "openai"),
         "name": preset.get("name", pid), "base_url": preset.get("base_url", ""), "proxy": preset.get("proxy", "none"),
         "model": "", "api_key": ""}
    p.update({k: v for k, v in raw.items() if v not in (None, "") or k in ("api_key", "model")})
    if not p.get("base_url"):
        p["base_url"] = preset.get("base_url", "")
    return p


def active_provider():
    pid = load_settings().get("active_provider")
    p = provider_full(pid) if pid else None
    return p if p and p.get("api_key") and p.get("model") else None


def public_settings():
    import llm
    st = load_settings()
    for k in ("ai_key", "ai_model", "ai_proxy", "ai_base_url"):
        st.pop(k, None)
    provs = _providers()
    out = []
    for pid in provs:
        p = provider_full(pid)
        k = p.get("api_key", "")
        pr = llm.price_of(p, p.get("model"))
        out.append({**{x: p.get(x) for x in ("id", "preset", "name", "protocol", "base_url", "model", "proxy",
                                              "price_in", "price_out", "price_hit", "currency")},
                    "price_known": bool(pr), "price_auto": bool(pr) and p.get("price_in") in (None, ""),
                    "key_hint": f"…{k[-4:]}" if k else "", "ready": bool(k and p.get("model"))})
    st["providers"] = out
    st["active_provider"] = st.get("active_provider") if st.get("active_provider") in provs else ""
    st["presets"] = llm.PRESETS
    st["system_proxy"] = llm.system_proxy()
    return st


@app.get("/api/settings")
def get_settings():
    return public_settings()


@app.put("/api/settings")
def put_settings(body: dict = Body(...)):
    upd = {}
    if "language" in body:
        if body["language"] not in LANGUAGES:
            raise HTTPException(400, "不支持的语言")
        upd["language"] = body["language"]
    for k in ("ai_auto", "ai_proofread", "ai_translate", "live_translate"):
        if k in body:
            upd[k] = bool(body[k])
    if "active_provider" in body:
        if body["active_provider"] and body["active_provider"] not in _providers():
            raise HTTPException(400, "没有这个模型服务")
        upd["active_provider"] = body["active_provider"]
    save_settings(**upd)
    return public_settings()


@app.post("/api/providers")
def add_provider(body: dict = Body(...)):
    import llm
    preset = next((x for x in llm.PRESETS if x["id"] == body.get("preset")), None)
    if not preset:
        raise HTTPException(400, "不认识这个服务商")
    provs = _providers()
    pid, n = preset["id"], 2
    while pid in provs:
        pid, n = f"{preset['id']}-{n}", n + 1
    provs[pid] = {"preset": preset["id"], "name": preset["name"] if not preset.get("custom") else f"{preset['name']} {n - 1}",
                  "model": (preset.get("models") or [""])[0], "proxy": preset.get("proxy", "none"),
                  "base_url": preset.get("base_url", ""), "api_key": ""}
    upd = {"providers": provs}
    if not load_settings().get("active_provider"):
        upd["active_provider"] = pid
    save_settings(**upd)
    return {"id": pid, **public_settings()}


@app.put("/api/providers/{pid}")
def edit_provider(pid: str, body: dict = Body(...)):
    provs = _providers()
    if pid not in provs:
        raise HTTPException(404, "没有这个模型服务")
    raw = provs[pid]
    for k in ("name", "model", "proxy", "base_url"):
        if k in body:
            raw[k] = (body[k] or "").strip()
    for k in ("price_in", "price_out", "price_hit"):
        if k in body:
            v = str(body[k] if body[k] is not None else "").strip()
            try:
                raw[k] = float(v) if v else ""
            except ValueError:
                raise HTTPException(400, "价格要填数字（每百万 token 多少钱）") from None
    if "currency" in body:
        raw["currency"] = "$" if body["currency"] == "$" else "¥"
    if raw.get("base_url"):
        raw["base_url"] = raw["base_url"].rstrip("/")
        if not raw["base_url"].startswith(("http://", "https://")):
            raise HTTPException(400, "接口地址要以 http:// 或 https:// 开头")
    if raw.get("proxy") not in ("system", "none") and not str(raw.get("proxy", "")).startswith(("http://", "https://", "socks5://")):
        raise HTTPException(400, "代理地址要以 http:// 或 socks5:// 开头")
    if (body.get("api_key") or "").strip():
        raw["api_key"] = body["api_key"].strip()
    upd = {"providers": provs}
    if not load_settings().get("active_provider"):
        upd["active_provider"] = pid
    save_settings(**upd)
    return public_settings()


@app.delete("/api/providers/{pid}")
def del_provider(pid: str):
    provs = _providers()
    provs.pop(pid, None)
    upd = {"providers": provs}
    if load_settings().get("active_provider") == pid:
        upd["active_provider"] = next(iter(provs), "")
    save_settings(**upd)
    return public_settings()


@app.post("/api/providers/{pid}/test")
def test_provider(pid: str):
    import llm
    p = provider_full(pid)
    if not p:
        raise HTTPException(404, "没有这个模型服务")
    if not p.get("api_key"):
        raise HTTPException(400, "还没有填写 API Key")
    if not p.get("model"):
        raise HTTPException(400, "还没有选择模型")
    try:
        return {"reply": llm.test(p), "model": p["model"], "name": p["name"]}
    except llm.LLMError as e:
        raise HTTPException(502, str(e))


@app.post("/api/providers/{pid}/models")
def provider_models(pid: str):
    import llm
    p = provider_full(pid)
    if not p or not p.get("api_key"):
        raise HTTPException(400, "先填写并保存 API Key")
    try:
        return {"models": llm.list_models(p)}
    except llm.LLMError as e:
        raise HTTPException(502, str(e))


# ---------------- AI 流水线：校对 → 纪要
ai_jobs = {}            # 会议 id -> {"status": running|error|done, "stage": str, "error": str}


def run_ai(mid, do_proofread=False, do_minutes=True, do_translate=False):
    import llm
    import minutes
    import offline
    import proofread
    d = meeting_path(mid)
    p = active_provider()
    if not p or load_result(d) is None or ai_jobs.get(mid, {}).get("status") == "running":
        return False
    title = read_meta(d)["title"]
    ai_jobs[mid] = {"status": "running", "stage": "准备中", "error": ""}

    def stage(t):
        ai_jobs[mid]["stage"] = t
        hub.emit({"type": "minutes", "id": mid, "status": "running", "stage": t})

    def work():
        words = " ".join(get_hotwords()["words"])
        msg = []
        try:
            if do_proofread:
                stage("AI 校对文字稿")
                try:
                    n, _ = proofread.proofread(d, p, words, progress=stage)
                    offline.write_outputs(d)
                    msg.append(f"校对改了 {n} 处")
                except llm.LLMError as e:     # 校对失败不影响翻译和纪要
                    msg.append(f"校对没做成（{e}）")
            if do_translate:
                import translate
                stage("翻译成中文")
                n = translate.translate(d, p, words, progress=stage,
                                        on_batch=lambda items: hub.emit({"type": "translation", "id": mid, "items": items}))
                offline.write_outputs(d)
                msg.append(f"翻译了 {n} 句")
            if do_minutes:
                stage("生成纪要")
                m = minutes.generate(d, p, words)
                marks = [x for x in offline.load_marks(d) if x.get("kind") in ("手动", "闪念")]
                offline.save_marks(d, marks + minutes.to_marks(m))
                renamed = apply_meeting_info(d, m["data"])
                offline.write_outputs(d)
                msg.append(f"纪要生成好了，会议名改成了「{renamed}」" if renamed else "纪要生成好了")
            ai_jobs[mid] = {"status": "done", "stage": "", "error": ""}
            hub.emit({"type": "minutes", "id": mid, "status": "done", "title": title, "note": "，".join(msg)})
        except Exception as e:  # noqa: BLE001
            err = str(e) if isinstance(e, llm.LLMError) else f"AI 处理失败：{e}"
            traceback.print_exc()
            ai_jobs[mid] = {"status": "error", "stage": "", "error": err}
            hub.emit({"type": "minutes", "id": mid, "status": "error", "error": err})
        hub.emit({"type": "meetings"})

    threading.Thread(target=work, daemon=True).start()
    return True


def apply_meeting_info(d, data):
    """把纪要里的会议名、类型、标签写进会议信息。用户自己改过名的不动；返回新名字（没改名返回空）。"""
    meta = read_meta(d)
    upd = {"category": data.get("category", ""), "summary": (data.get("summary") or "")[:300]}
    if kind_of(meta) == "video":           # 视频保留原标题
        data = {**data, "title": ""}
        upd.pop("category")
    old_tags = meta.get("tags") or []
    upd["tags"] = old_tags + [t for t in data.get("tags", []) if t not in old_tags] if meta.get("tags_by") == "user" \
        else data.get("tags", [])
    new = safe_name(data.get("title"), "")
    renamed = ""
    if new and meta.get("title_by") != "user" and new != meta["title"]:
        upd.update(title=new, title_by="ai", title_before=meta.get("title_before") or meta["title"])
        res = load_result(d)
        if res:
            res["meeting"] = new
            (d / "result.json").write_text(json.dumps(res, ensure_ascii=False, indent=2), encoding="utf-8")
        renamed = new
    write_meta(d, **upd)
    return renamed


@app.post("/api/meetings/{mid}/info")
def edit_info(mid: str, body: dict = Body(...)):
    d = mdir(mid)
    upd = {}
    if "tags" in body:
        tags = []
        for t in body["tags"] or []:
            t = safe_name(str(t), "")[:12]
            if t and t not in tags:
                tags.append(t)
        upd.update(tags=tags[:12], tags_by="user")
    if "category" in body:
        upd["category"] = safe_name(body["category"], "")[:12]
    write_meta(d, **upd)
    hub.emit({"type": "meetings"})
    return meeting(mid)


@app.post("/api/meetings/{mid}/title/revert")
def revert_title(mid: str):
    import offline
    d = mdir(mid)
    meta = read_meta(d)
    if not meta.get("title_before"):
        raise HTTPException(409, "没有可以恢复的名字")
    old = meta["title_before"]
    write_meta(d, title=old, title_by="user", title_before="")
    res = load_result(d)
    if res:
        res["meeting"] = old
        (d / "result.json").write_text(json.dumps(res, ensure_ascii=False, indent=2), encoding="utf-8")
        offline.write_outputs(d)
    hub.emit({"type": "meetings"})
    return meeting(mid)


# ---------------- 录屏：显示器
@app.get("/api/screens")
def screens():
    import screen
    return screen.monitors()


@app.post("/api/screens/pick")
def pick_region(body: dict = Body(...)):
    """在选中的屏幕上拖出录屏区域。会弹出一层半透明遮罩，选完自动关掉。"""
    import subprocess
    import screen
    mons = screen.monitors()
    if not mons:
        raise HTTPException(400, "这台电脑上暂时不能录屏")
    mon = next((m for m in mons if m["index"] == int(body.get("screen") or 0)), mons[0])
    try:
        r = subprocess.run([sys.executable, str(ROOT / "region_picker.py"), str(mon["x"]), str(mon["y"]), str(mon["w"]), str(mon["h"])],
                           capture_output=True, text=True, timeout=300)
        rg = json.loads((r.stdout or "{}").strip().splitlines()[-1] or "{}")
    except (subprocess.TimeoutExpired, ValueError, IndexError):
        rg = {}
    return {"region": rg or None}


# ---------------- 收藏、清理
def _busy(mid):
    j = job_for(mid)
    return (rec and rec.id == mid) or (j and j["status"] in ("queued", "running", "downloading")) or \
        ai_jobs.get(mid, {}).get("status") == "running"


@app.post("/api/meetings/{mid}/favorite")
def set_favorite(mid: str, body: dict = Body(...)):
    """收藏：整个会议文件夹挪到 data/favorites，单独存放，清理时不会动。"""
    d = mdir(mid)
    on = bool(body.get("on"))
    if (d.parent == FAVORITES_DIR) == on:
        return meeting(mid)
    if _busy(mid):
        raise HTTPException(409, "这场会议正在录音或整理，等整理完再收藏")
    dst = (FAVORITES_DIR if on else RECORDINGS_DIR) / mid
    try:
        d.rename(dst)
    except OSError as e:
        raise HTTPException(409, f"挪不动文件夹（可能有文件正被打开，比如 Word 或播放器）：{e}") from e
    hub.emit({"type": "meetings"})
    return meeting(mid)


MEDIA = ("audio.wav", "video.mp4", "video.webm", "video.mkv")


def _media_files(d):
    return [f for f in d.iterdir() if f.is_file() and (f.name in MEDIA or f.name.startswith("source."))]


def _size(paths):
    return sum(f.stat().st_size for f in paths if f.exists())


@app.get("/api/storage")
def storage():
    out = {"meetings": 0, "favorites": 0, "total": 0, "media": 0, "fav_bytes": 0, "by_age": {}}
    now = time.time()
    for d in all_meeting_dirs():
        files = [f for f in d.rglob("*") if f.is_file()]
        size = _size(files)
        out["total"] += size
        if d.parent == FAVORITES_DIR:
            out["favorites"] += 1
            out["fav_bytes"] += size
            continue
        out["meetings"] += 1
        if load_result(d) is None:
            continue
        media = _size(_media_files(d))
        out["media"] += media
        age = (now - d.stat().st_mtime) / 86400
        for days in (7, 30, 90):
            if age >= days:
                out["by_age"][days] = out["by_age"].get(days, 0) + media
    out["folder"] = str(DATA)
    return out


@app.post("/api/storage/clean")
def storage_clean(body: dict = Body(...)):
    """删掉 N 天前会议的原始录音和视频，文字稿、纪要和用来回放的压缩音频都保留；收藏的会议不动。"""
    days = int(body.get("days") or 30)
    now, freed, n = time.time(), 0, 0
    for d in RECORDINGS_DIR.iterdir():
        if not d.is_dir() or load_result(d) is None or _busy(d.name):
            continue
        if (now - d.stat().st_mtime) / 86400 < days:
            continue
        files = _media_files(d)
        if not files:
            continue
        freed += _size(files)
        for f in files:
            try:
                f.unlink()
            except OSError:
                pass
        write_meta(d, media_cleaned=dt.datetime.now().isoformat(timespec="seconds"))
        n += 1
    hub.emit({"type": "meetings"})
    return {"meetings": n, "freed": freed, **storage()}


# ---------------- 纪要编辑
@app.put("/api/meetings/{mid}/minutes")
def edit_minutes(mid: str, body: dict = Body(...)):
    """手动改纪要：整份替换 data（摘要、各条内容可增删改），重新生成重点和导出文件。"""
    import minutes
    import offline
    d = mdir(mid)
    m = minutes.load(d)
    if not m:
        raise HTTPException(409, "这场会议还没有纪要")
    data = body.get("data")
    if not isinstance(data, dict):
        raise HTTPException(400, "纪要格式不对")
    m["data"] = minutes.normalize({**m["data"], **data})
    m["edited"] = dt.datetime.now().isoformat(timespec="seconds")
    (d / "minutes.json").write_text(json.dumps(m, ensure_ascii=False, indent=2), encoding="utf-8")
    marks = [x for x in offline.load_marks(d) if x.get("kind") in ("手动", "闪念")]
    offline.save_marks(d, marks + minutes.to_marks(m))
    offline.write_outputs(d)
    return meeting(mid)


# ---------------- 日程
@app.get("/api/calendar")
def cal_list(start: str = "", end: str = ""):
    import calendar_store
    xs = calendar_store.between(start, end) if start and end else calendar_store.load()
    for x in xs:
        x["recorded"] = [{"id": m, "title": read_meta(meeting_path(m))["title"]}
                         for m in x.get("meetings", []) if (meeting_path(m)).is_dir()]
    return xs


@app.get("/api/calendar/now")
def cal_now():
    import calendar_store
    return calendar_store.current()


@app.post("/api/calendar")
def cal_add(body: dict = Body(...)):
    import calendar_store
    try:
        e = calendar_store.add(body)
    except ValueError as err:
        raise HTTPException(400, str(err)) from err
    hub.emit({"type": "calendar"})
    return e


@app.put("/api/calendar/{eid}")
def cal_edit(eid: str, body: dict = Body(...)):
    import calendar_store
    try:
        e = calendar_store.update(eid, body)
    except ValueError as err:
        raise HTTPException(400, str(err)) from err
    if not e:
        raise HTTPException(404, "没有这个日程")
    reminded.discard(eid)
    hub.emit({"type": "calendar"})
    return e


@app.delete("/api/calendar/{eid}")
def cal_del(eid: str):
    import calendar_store
    calendar_store.delete(eid)
    hub.emit({"type": "calendar"})
    return {"ok": True}


reminded = set()


def check_reminders():
    """日程开始前 remind 分钟提醒一次（界面弹出“开始录音”）。"""
    import calendar_store
    now = dt.datetime.now()
    for e in calendar_store.load():
        if e["id"] in reminded or e.get("meetings"):
            continue
        try:
            start = dt.datetime.fromisoformat(e["start"])
        except ValueError:
            continue
        lead = dt.timedelta(minutes=e.get("remind") or 0)
        if start - lead <= now < start + dt.timedelta(minutes=10):
            reminded.add(e["id"])
            hub.emit({"type": "event_soon", "event": e})
            sysutil.chime()


# ---------------- 导出纪要
@app.post("/api/meetings/{mid}/export")
def export_minutes(mid: str, body: dict = Body(...)):
    import export
    d = mdir(mid)
    if not (d / "minutes.json").exists():
        raise HTTPException(409, "这场会议还没有纪要")
    kind = body.get("kind")
    name = safe_name(read_meta(d)["title"], "会议") + " 纪要"
    try:
        if kind == "md_text":
            return {"text": export.markdown(d)}
        if kind == "md":
            path = d / f"{name}.md"
            path.write_text(export.markdown(d), encoding="utf-8")
        elif kind in ("image", "copy_image"):
            path = export.image(d, d / f"{name}.png")
            if kind == "copy_image":
                export.copy_image_to_clipboard(path)
                return {"ok": True, "path": str(path)}
        else:
            raise HTTPException(400, "不支持的导出格式")
    except export.ExportError as e:
        raise HTTPException(500, str(e)) from e
    if body.get("reveal", True):
        export.reveal(path)
    return {"ok": True, "path": str(path)}


# ---------------- 视频链接
login_hook = None       # main.py 设置：打开登录窗口 / 读取登录状态（只有桌面窗口可用）


def video_file(d):
    for n in ("video.mp4", "video.webm", "video.mkv"):
        if (d / n).exists():
            return d / n
    return None


def video_proxy(site):
    import llm
    import video
    if site in video.SITES and not video.SITES[site]["proxy"]:
        return ""
    return llm.system_proxy()


@app.get("/api/meetings/{mid}/video")
def meeting_video(mid: str):
    v = video_file(mdir(mid))
    if not v:
        raise HTTPException(404, "没有视频")
    return FileResponse(v, media_type="video/mp4" if v.suffix == ".mp4" else None)


@app.post("/api/video/probe")
def video_probe(body: dict = Body(...)):
    import video
    try:
        return video.probe(body.get("url", ""), video_proxy)
    except video.VideoError as e:
        raise HTTPException(400, str(e)) from e


def _download(mid, url, job):
    import video
    d = meeting_path(mid)

    def prog(pct, text):
        job["stage"] = text
        job["pct"] = pct
        hub.emit({"type": "jobs", "jobs": public_jobs()})

    try:
        v = video.download(url, d, video_proxy, prog)
    except Exception as e:  # noqa: BLE001
        err = str(e)
        write_meta(d, error=err)
        job.update(status="error", stage=f"失败：{err}")
        hub.emit({"type": "jobs", "jobs": public_jobs()})
        hub.emit({"type": "meetings"})
        hub.emit({"type": "video_error", "id": mid, "error": err})
        return
    with lock:
        job.update(status="queued", stage="排队中", audio=str(v))
    job_q.put(job)
    hub.emit({"type": "jobs", "jobs": public_jobs()})
    hub.emit({"type": "meetings"})


def start_download(mid, url):
    with lock:
        j = {"id": mid, "title": read_meta(meeting_path(mid))["title"], "audio": None,
             "status": "downloading", "stage": "开始下载"}
        jobs.append(j)
        del jobs[:-30]
    threading.Thread(target=_download, args=(mid, url, j), daemon=True).start()
    hub.emit({"type": "jobs", "jobs": public_jobs()})


@app.post("/api/video/import")
def video_import(body: dict = Body(...)):
    import video
    info = body.get("info") or {}
    try:
        if not info.get("url"):
            info = video.probe(body.get("url", ""), video_proxy)
    except video.VideoError as e:
        raise HTTPException(400, str(e)) from e
    lang = body.get("language") or "auto"
    if lang != "auto" and lang not in LANGUAGES:
        raise HTTPException(400, "不支持的语言")
    d = new_meeting_dir(info["title"])
    write_meta(d, title=safe_name(info["title"], "视频"), created=dt.datetime.now().isoformat(timespec="seconds"),
               source="video", site=info.get("site", ""), video_url=info["url"], uploader=info.get("uploader", ""),
               thumbnail=info.get("thumbnail", ""), language=lang,
               num_speakers=int(body["num_speakers"]) if body.get("num_speakers") else None)
    video.save_info(d, info)
    start_download(d.name, info["url"])
    hub.emit({"type": "meetings"})
    return {"id": d.name}


@app.post("/api/meetings/{mid}/redownload")
def video_redownload(mid: str):
    d = mdir(mid)
    meta = read_meta(d)
    if not meta.get("video_url"):
        raise HTTPException(400, "这场不是视频")
    write_meta(d, error=None)
    start_download(mid, meta["video_url"])
    return {"ok": True}


@app.get("/api/video/accounts")
def video_accounts():
    import video
    return {"accounts": video.accounts(), "can_login": login_hook is not None}


@app.post("/api/video/login")
def video_login(body: dict = Body(...)):
    import video
    site = body.get("site")
    if site not in video.SITES:
        raise HTTPException(400, "不支持这个网站")
    if not login_hook:
        raise HTTPException(409, "只有在会声的桌面窗口里才能直接登录；也可以导入 cookies.txt")
    login_hook["open"](site)
    return {"ok": True}


def login_finished(site, cookies):
    """登录窗口关闭前调用：保存 cookies，通知界面。"""
    import video
    ok = video.save_cookies(site, cookies)
    hub.emit({"type": "video_login", "site": site, "ok": ok})
    return ok


@app.post("/api/video/login/done")
def video_login_done(body: dict = Body(...)):
    if not login_hook:
        raise HTTPException(409, "没有打开的登录窗口")
    ok = login_hook["done"](body.get("site"))
    return {"ok": ok, **video_accounts()}


@app.post("/api/video/cookies")
async def video_cookies(site: str, file: UploadFile = File(...)):
    import video
    if site not in video.SITES:
        raise HTTPException(400, "不支持这个网站")
    try:
        ok = video.import_cookies_txt(site, (await file.read()).decode("utf-8", errors="ignore"))
    except video.VideoError as e:
        raise HTTPException(400, str(e)) from e
    return {"ok": ok, **video_accounts()}


@app.delete("/api/video/accounts/{site}")
def video_logout(site: str):
    import video
    if site in video.SITES:
        video.logout(site)
    return video_accounts()


# ---------------- 会后追问
chat_busy = set()


@app.post("/api/meetings/{mid}/chat")
def chat(mid: str, body: dict = Body(...)):
    import llm
    import minutes
    d = mdir(mid)
    if load_result(d) is None:
        raise HTTPException(409, "这场会议还没整理完")
    p = active_provider()
    if not p:
        raise HTTPException(400, "还没有可用的 AI 模型，请先到设置里添加并填好 API Key")
    if mid in chat_busy:
        raise HTTPException(409, "上一个问题还在回答")
    chat_busy.add(mid)
    try:
        turn = minutes.ask(d, p, body.get("question", ""), " ".join(get_hotwords()["words"]))
    except llm.LLMError as e:
        raise HTTPException(502, str(e)) from e
    finally:
        chat_busy.discard(mid)
    return {"turn": turn, "usage": meeting_usage(mid)}


@app.delete("/api/meetings/{mid}/chat")
def clear_chat(mid: str):
    d = mdir(mid)
    f = d / "chat.json"
    if f.is_file():
        f.unlink()
    return {"ok": True}


# ---------------- 用量
def _agg(rows):
    out = {"calls": len(rows), "input": 0, "cache_read": 0, "cache_write": 0, "output": 0, "cost": {}}
    for r in rows:
        out["input"] += r.get("input_tokens", 0)
        out["cache_read"] += r.get("cache_read", 0)
        out["cache_write"] += r.get("cache_write", 0)
        out["output"] += r.get("output_tokens", 0)
        if r.get("cost") is not None:
            cur = r.get("currency") or "$"
            out["cost"][cur] = round(out["cost"].get(cur, 0) + r["cost"], 5)
    total_in = out["input"] + out["cache_read"] + out["cache_write"]
    out["hit_rate"] = round(out["cache_read"] / total_in, 3) if total_in else 0
    out["unpriced"] = sum(1 for r in rows if r.get("cost") is None)
    return out


def meeting_usage(mid):
    import llm
    rows = [r for r in llm.load_usage() if r.get("meeting") == mid]
    return _agg(rows) if rows else None


@app.get("/api/usage")
def usage(days: int = 30):
    import llm
    rows = llm.load_usage()
    if days > 0:
        since = (dt.datetime.now() - dt.timedelta(days=days - 1)).strftime("%Y-%m-%d")
        rows = [r for r in rows if r.get("ts", "")[:10] >= since]
    groups = {}
    for key, name in (("by_model", lambda r: f"{r.get('provider', '')}|{r.get('model', '')}"),
                      ("by_purpose", lambda r: r.get("purpose") or "其他"),
                      ("by_day", lambda r: r.get("ts", "")[:10])):
        g = {}
        for r in rows:
            g.setdefault(name(r), []).append(r)
        groups[key] = [{"key": k, **_agg(v)} for k, v in g.items()]
    groups["by_model"].sort(key=lambda x: -(x["input"] + x["cache_read"] + x["output"]))
    groups["by_purpose"].sort(key=lambda x: -x["calls"])
    groups["by_day"].sort(key=lambda x: x["key"])
    titles = {}
    recent = []
    for r in reversed(rows[-30:]):
        m = r.get("meeting", "")
        if m and m not in titles:
            dd = meeting_path(m)
            titles[m] = read_meta(dd)["title"] if dd.is_dir() else "（已删除的会议）"
        recent.append({**{k: r.get(k) for k in ("ts", "provider", "model", "purpose", "input_tokens", "cache_read",
                                                   "cache_write", "output_tokens", "cost", "currency", "seconds")},
                       "meeting": titles.get(m, "")})
    return {"days": days, "total": _agg(rows), **groups, "recent": recent}


def _need_ai(mid):
    d = mdir(mid)
    if load_result(d) is None:
        raise HTTPException(409, "这场会议还没整理完")
    if not active_provider():
        raise HTTPException(400, "还没有可用的 AI 模型，请先到设置里添加并填好 API Key")
    if ai_jobs.get(mid, {}).get("status") == "running":
        raise HTTPException(409, "这场会议正在进行 AI 处理")
    return d


@app.post("/api/meetings/{mid}/minutes")
def make_minutes(mid: str):
    _need_ai(mid)
    run_ai(mid, do_proofread=False, do_minutes=True)
    return {"status": "running"}


@app.post("/api/meetings/{mid}/translate")
def make_translate(mid: str):
    _need_ai(mid)
    run_ai(mid, do_proofread=False, do_minutes=False, do_translate=True)
    return {"status": "running"}


@app.post("/api/meetings/{mid}/proofread")
def make_proofread(mid: str):
    _need_ai(mid)
    run_ai(mid, do_proofread=True, do_minutes=False)
    return {"status": "running"}


@app.post("/api/meetings/{mid}/proofread/revert")
def revert_proofread(mid: str):
    import offline
    import proofread
    d = mdir(mid)
    proofread.revert(d)
    offline.write_outputs(d)
    return meeting(mid)


# ================================================================ 声纹 & 热词
@app.get("/api/voiceprints")
def voiceprints():
    if not db:
        return []
    return [{"name": n, "count": db.index[n]["count"]} for n in db.names()]


@app.post("/api/voiceprints/{name}/rename")
def rename_voiceprint(name: str, body: dict = Body(...)):
    import offline
    new = safe_name(body.get("name"), "")
    if not db or name not in db.vecs:
        raise HTTPException(404, "声纹库里没有这个人")
    if not new:
        raise HTTPException(400, "名字不能为空")
    merged = new in db.vecs and new != name
    db.rename(name, new)
    changed = 0
    for d in all_meeting_dirs():                # 过去会议里认出来/起过名的这个人，也一起改
        res = load_result(d) if d.is_dir() else None
        if not res:
            continue
        hit = False
        for sp in res["speakers"].values():
            if sp.get("label") == name and (sp.get("matched") or sp.get("named")):
                sp["label"] = new
                hit = True
        if hit:
            (d / "result.json").write_text(json.dumps(res, ensure_ascii=False, indent=2), encoding="utf-8")
            try:
                offline.write_outputs(d)
            except Exception:  # noqa: BLE001
                traceback.print_exc()
            changed += 1
    hub.emit({"type": "meetings"})
    return {"voiceprints": voiceprints(), "meetings": changed, "merged": merged}


@app.delete("/api/voiceprints/{name}")
def del_voiceprint(name: str):
    if db:
        db.remove(name)
    return voiceprints()


@app.get("/api/hotwords")
def api_hotwords():
    return get_hotwords()


def get_hotwords():
    lines = HOTWORDS_FILE.read_text(encoding="utf-8").splitlines() if HOTWORDS_FILE.exists() else []
    return {"words": [l.strip() for l in lines if l.strip() and not l.startswith("#")]}


@app.put("/api/hotwords")
def put_hotwords(body: dict = Body(...)):
    words = [w.strip() for w in body.get("words", []) if w.strip()]
    HOTWORDS_FILE.write_text("# 每行一个热词：参会人姓名、公司名、产品名、专业术语等\n" + "\n".join(words) + "\n",
                             encoding="utf-8")
    return {"words": words}


@app.middleware("http")
async def no_cache(request, call_next):
    # 界面文件每次都向服务器确认，更新程序后窗口里不会还跑旧代码
    resp = await call_next(request)
    if not request.url.path.startswith("/api/"):
        resp.headers["Cache-Control"] = "no-cache"
    return resp


app.mount("/", StaticFiles(directory=str(WEB), html=True), name="web")

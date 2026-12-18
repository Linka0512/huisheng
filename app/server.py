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
import hashlib
import sys
import threading
import time
import traceback
from pathlib import Path
from contextlib import contextmanager
from functools import wraps
from typing import Annotated
from fastapi import Request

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
        "archived": bool(meta.get("archived")) or (d / "archive.json").exists(),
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
        db = models.VoiceprintDB()
        # 实时字幕只依赖 VAD 和实时识别模型。声纹、标点和离线整理模型
        # 体积较大，延后到后台加载，避免启动窗口长时间停在“加载中”。
        models.vad(); models.live_asr()
        state.update(models="ready", device="GPU" if "cuda" in models.DEVICE else "CPU")
        hub.emit({"type": "state", "state": public_state()})

        def warm_secondary():
            try:
                models.spk()
            except Exception:
                # 声纹识别失败不应阻塞录音和实时转写，使用未命名发言人继续。
                pass

        threading.Thread(target=warm_secondary, name="warm-secondary-models", daemon=True).start()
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
        import asr_models
        asr_model = asr_models.selected()
        err = None
        # 这台机器 CPU 偶发不稳定：子进程崩了就自动重试，最多 3 次
        for attempt in range(1, 4):
            err = None
            try:
                with open(d / "offline.log", "a" if attempt > 1 else "w", encoding="utf-8") as log:
                    p = subprocess.Popen(
                        [sys.executable, str(ROOT / "offline_worker.py"), j["audio"], str(d), str(n or ""), lang, asr_model],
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
            "finals": rec.finals, "partial": rec.partial, "marks": rec.marks, "captions": bool(rec.live),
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
        br = brain_rec.get("recorder")
        if br and br.running and k % 2 == 0:
            hub.emit({"type": "brain_tick", "id": brain_rec["id"], "t": round(brain_rec["offset"] + br.elapsed, 1),
                      "level": round(max(br.levels), 4)})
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
    with lock:
        if rec:
            raise HTTPException(409, "已经在录音了")
        if brain_rec:
            raise HTTPException(409, "脑暴正在听你说话，先在脑暴里点「停」")
        mic, sysd = body.get("mic"), body.get("sys")
        if mic is None and sysd is None:
            raise HTTPException(400, "至少选择一个声音来源")
        remember_mic(mic)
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

        captions = state["models"] == "ready" and db is not None
        tr_on = captions and bool(body.get("translate")) and lang in FOREIGN and active_provider()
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

        if captions:
            from live_asr import LiveTranscriber
            s.live = LiveTranscriber(db, on_partial, on_final, language=LANGUAGES[lang][0],
                                     max_speakers=int(n) if n else None, on_merge=on_merge)
        s.recorder = Recorder(d / "audio.wav", mic, sysd, on_audio=s.live.feed if s.live else None)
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
            if s.live:
                s.live.close()
            if s.tr:
                s.tr.close()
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
        if s.live:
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
    if "line" in body:
        index = body["line"]
        if body.get("mid") != s.id or type(index) is not int or not 0 <= index < len(s.finals):
            raise HTTPException(409, "会议或原话已变更，未保存闪念")
        t = s.finals[index]["start"]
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
import_lock = threading.RLock()


def file_digest(stream):
    digest = hashlib.sha256()
    while block := stream.read(1024 * 1024):
        digest.update(block)
    return digest.hexdigest()


def existing_import(target, digest, size):
    if target == "note":
        import notes
        return next((x["id"] for x in notes.load() if x.get("source_hash") == digest), None)
    for d in all_meeting_dirs():
        meta = read_meta(d)
        if kind_of(meta) != target or meta.get("source") not in ("import", "phone"):
            continue
        key = meta.get("source_hash")
        if not key:
            # Legacy imports still have the original file. Only hash size matches.
            src = next(d.glob("source.*"), None)
            if src and src.stat().st_size == size:
                with src.open("rb") as stream:
                    key = file_digest(stream)
        if key == digest:
            return d.name


def receive_file(target, filename, path, origin="phone", language=""):
    import notes
    path = Path(path)
    with path.open("rb") as stream:
        digest = file_digest(stream)
    with import_lock:
        old = existing_import(target, digest, path.stat().st_size)
        if old:
            if target != "note":
                folder = mdir(old)
                source = next(folder.glob("source.*"), None)
                if not source:
                    source = folder / ("source" + (path.suffix.lower() or ".bin"))
                    shutil.copyfile(path, source)
                if meeting_summary(folder)["status"] in ("failed", "unprocessed"):
                    write_meta(folder, error=None)
                    enqueue(old, source)
                    hub.emit({"type":"meetings"})
                    return {"type":target, "id":old, "retried":True}
            return {"type": target, "id": old, "duplicate": True}
        if target == "note":
            try:
                it = notes.import_file(path, origin)
            except Exception as error:
                raise HTTPException(400, f"「{filename}」不是能识别的音频") from error
            notes.update(it["id"], title=Path(filename).stem[:24], original=filename, source_hash=digest)
            note_q.put(it["id"])
            hub.emit({"type": "note", "id": it["id"], "status": "queued"})
            return {"type": "note", "id": it["id"]}
        stem = safe_name(Path(filename).stem, "录音")
        d = new_meeting_dir(stem)
        dst = d / f"source{path.suffix.lower() or '.bin'}"
        try:
            shutil.copyfile(path, dst)
            lang = language if language == "auto" or language in LANGUAGES else load_settings()["language"]
            write_meta(d, title=stem, created=dt.datetime.now().isoformat(timespec="seconds"),
                       source=origin, original=filename, source_hash=digest, language=lang, kind=target)
            if target == "video" and dst.suffix in (".mp4", ".mov", ".mkv", ".webm", ".m4v"):
                vid = d / ("video" + (dst.suffix if dst.suffix in (".webm", ".mkv") else ".mp4"))
                try:
                    os.link(dst, vid)
                except OSError:
                    shutil.copyfile(dst, vid)
        except Exception:
            shutil.rmtree(d, ignore_errors=True)
            raise
        enqueue(d.name, dst)
    hub.emit({"type": "meetings"})
    if origin == "phone":
        hub.emit({"type": "received", "title": stem})
    return {"type": target, "id": d.name}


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
    if target not in ("meeting", "video", "note"):
        raise HTTPException(400, "未知的导入类型")
    ids, duplicates = [], []
    for f in files:
        with tempfile.TemporaryDirectory() as folder:
            tmp = Path(folder) / ("in" + (Path(f.filename or "").suffix.lower() or ".bin"))
            with tmp.open("wb") as out:
                shutil.copyfileobj(f.file, out)
            result = receive_file(target, f.filename or "录音", tmp, "import", language)
            (duplicates if result.get("duplicate") else ids).append(result["id"])
    return {"ids": ids, "duplicates": duplicates}


@app.get("/api/import/history")
def import_history():
    import notes
    rows = []
    for d in all_meeting_dirs():
        meta = read_meta(d)
        if meta.get("source") not in ("import", "phone", "video"):
            continue
        j = job_for(d.name) or {}
        ai = ai_jobs.get(d.name, {})
        status = j.get("status") or ("error" if meta.get("error") else
                                     "done" if (d / "result.json").exists() else "unprocessed")
        stage = j.get("stage", "")
        if ai.get("status") in ("running", "error"):
            status, stage = ai["status"], ai.get("error") or ai["stage"]
        rows.append(dict(id=d.name, title=meta["title"], created=meta["created"], status=status,
                         stage=stage, original=meta.get("original") or meta.get("video_url", ""),
                         kind="video" if kind_of(meta) == "video" else "meet"))
    for n in notes.load():
        if n.get("source") in ("phone", "import"):
            rows.append(dict(id=n["id"], title=n.get("title") or "短语音", created=n["created"],
                             status=n["status"], original=n.get("original", ""), kind="notes"))
    return sorted(rows, key=lambda r: r["created"], reverse=True)


# ================================================================ 会议
import reading
import meeting_archive


@app.get("/api/reader/search")
def search_library(q: str):
    return reading.search(q, all_meeting_dirs(), read_meta, load_result)


@app.post("/api/reader/task/{mid}")
def task_progress(mid: str, body: dict = Body(...)):
    if not isinstance(body.get("done"), bool):
        raise HTTPException(400, "待办状态不正确")
    reading.toggle(mdir(mid), body.get("key"), body["done"])
    return {"ok": True}


def reader_items():
    for d in all_meeting_dirs():
        meta = read_meta(d)
        yield d, dict(id=d.name, title=meta["title"], date=meta["created"],
                      kind="video" if kind_of(meta) == "video" else "meet")


@app.get("/api/reader/tasks")
def calendar_tasks():
    return [t for d, item in reader_items() for t in reading.meeting_tasks(d, item)]


@app.put("/api/reader/task/{mid}")
def task_schedule(mid: str, body: dict = Body(...)):
    reading.schedule(mdir(mid), body.get("key"), body.get("start"), body.get("end"))
    return {"ok": True}


@app.get("/api/reader/home")
def reading_home():
    import notes
    recent, tasks, attention = [], [], []
    with ai_job_lock:
        jobs = {k: dict(v) for k, v in ai_jobs.items()}
    for d, item in reader_items():
        meta = read_meta(d)
        if not meta.get("archived") and not (d / "archive.json").exists():
            recent.append(item)
        job = jobs.get(d.name, {})
        if job.get("status") in ("error", "running") or meta.get("error"):
            attention.append(dict(item, text=job.get("error") or job.get("stage") or meta.get("error"),
                                  tab="read" if job.get("task") == "proofread" else "minutes"))
        tasks.extend(t for t in reading.meeting_tasks(d, item) if not t["done"])
    latest = sorted(recent, key=lambda r: r["date"], reverse=True)[:5]
    ideas = [dict(kind="notes", id=n["id"], title=n.get("title") or n["text"][:30],
                  date=n["created"]) for n in notes.load() if n.get("text")][:4]
    return dict(recent=latest, tasks=tasks, attention=attention, ideas=ideas)


@app.get("/api/meetings")
def meetings(q: str = "", kind: str = ""):
    return list_meetings(q, kind)


@app.post("/api/meetings/{mid}/archive")
def archive_meeting(mid: str, body: dict = Body(...)):
    d = mdir(mid)
    meta = read_meta(d)
    if kind_of(meta) != "meeting":
        raise HTTPException(400, "请选择会议")
    if body.get("local") is True:
        write_meta(d, archived=True)
        return {"archived": True}
    return meeting_archive.archive(d, meta, body.get("revision"), body.get("selected"))


@app.post("/api/meetings/{mid}/obsidian")
def export_obsidian(mid: str, body: dict = Body(...)):
    import minutes
    import vault
    import export
    d = mdir(mid)
    with minutes.revision_lock:
        item = minutes.load(d)
        if not item or minutes.revision_id(item) != body.get("revision"):
            raise HTTPException(409, "纪要已更新，请刷新后导出")
        path = vault.archive_meeting(d, {}, read_meta(d), markdown=export.markdown(d))
        if not path:
            raise HTTPException(409, "请先连接 Obsidian 知识库")
        return {"path": path}


@app.delete("/api/meetings/{mid}/archive")
def reopen_meeting(mid: str):
    import minutes
    with minutes.revision_lock:
        d = mdir(mid)
        write_meta(d, archived=False)
        (d / "archive.json").unlink(missing_ok=True)
    return {"ok": True}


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
    for si, sent in enumerate(result["sentences"]):
        p = idx[result["speakers"][sent["spk"]]["label"]]
        out["segments"].append([p, round(sent["start"], 2), round(sent["end"], 2)])
        paras = out["paragraphs"]
        orig = sent.get("orig", sent["text"])
        if paras and paras[-1]["p"] == p and len(paras[-1]["text"]) < PARA_CHARS:
            paras[-1]["text"] = join(paras[-1]["text"], sent["text"])
            paras[-1]["orig"] = join(paras[-1]["orig"], orig)
            paras[-1]["zh"] += sent.get("zh", "")
            paras[-1]["fixed"] = paras[-1]["fixed"] or "orig" in sent
            paras[-1]["last"] = si
            paras[-1]["edited"] |= bool(sent.get("edited"))
            paras[-1]["end"] = sent["end"]
        else:
            paras.append({"p": p, "start": sent["start"], "end": sent["end"], "text": sent["text"],
                          "orig": orig, "fixed": "orig" in sent, "zh": sent.get("zh", ""),
                          "first": si, "last": si, "edited": bool(sent.get("edited"))})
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
    if out["minutes"]:
        from summary_format import as_html
        import minutes
        version = out["minutes"].get("source")
        out["minutes_stale"] = bool(version and version != minutes.source_id(result))
        analyzed = out["minutes"].get("analysis_source") or version
        out["analysis_stale"] = bool(analyzed and analyzed != minutes.source_id(result))
        out["minutes_revision"] = minutes.revision_id(out["minutes"])
        if out["kind"] == "meeting":
            out["archive"] = meeting_archive.load(d)
            out["archive_choices"] = meeting_archive.choices(d, out["minutes"])
        out["task_state"] = reading.progress(d, out["minutes"]["data"].get("todos", []))
        out["summary_html"] = as_html(out["minutes"]["data"].get("summary") or "")
    with ai_job_lock:
        current_ai = dict(ai_jobs.get(mid) or {})
    out["ai"] = current_ai or {"status": "done" if out["minutes"] else "none", "stage": "", "error": ""}
    out["proofread"] = result.get("proofread")
    import proofread
    out["correction_examples"] = len(proofread.examples(result["sentences"]))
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
    stored_marks = offline.load_marks(d)
    # 历史版本把每条纪要都算作重点，并把一句建议延长到后面几句。
    # 复用已有 id，采纳、忽略和手动标注仍对应原记录。
    important = {(m["kind"], m["start"], m["text"]) for m in _m.to_marks(out["minutes"])} if out["minutes"] else None
    suggestions = {(m["kind"], m["start"]): m for m in offline.suggest_marks(result["sentences"])} if any(
        m.get("status") == "suggested" for m in stored_marks) else {}
    out["marks"] = []
    for mark in stored_marks:
        if mark.get("status") == "dismissed":
            continue
        if mark.get("source") == "ai" and important is not None and (mark["kind"], mark["start"], mark["text"]) not in important:
            continue
        if mark.get("status") == "suggested" and not mark.get("source"):
            suggestion = suggestions.get((mark["kind"], mark["start"]))
            if not suggestion:
                continue
            mark = {**mark, **suggestion}
        out["marks"].append({**mark, "text": offline.mark_text(mark, result["sentences"])})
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
    import proofread
    with proofread.result_lock:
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
    meeting_sets.forget(mid)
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
    import proofread
    with lock, proofread.result_lock:
        if _busy(mid):
            raise HTTPException(409, "正在处理这场会议，完成后再保存修改")
        return _edit_text(mid, body)


def _edit_text(mid, body):
    import offline
    import proofread
    d = mdir(mid)
    res = load_result(d)
    if res is None:
        raise HTTPException(409, "这场会议还没整理完")
    if "edits" in body:
        if not isinstance(body["edits"], list):
            raise HTTPException(400, "请提交逐句修改")
        for row in body["edits"]:
            if not isinstance(row, dict) or type(row.get("index")) is not int or not isinstance(row.get("text"), str):
                raise HTTPException(400, "句子修改无效")
            i = row["index"]
            if not 0 <= i < len(res["sentences"]):
                raise HTTPException(409, "文字稿已更新，请重新打开这一段")
            s = res["sentences"][i]
            if [round(s[k], 2) for k in ("start", "end")] != [row.get("start"), row.get("end")]:
                raise HTTPException(409, "句子时间已改变，请重新打开这一段")
            text = row["text"].strip()
            if text == s["text"]:
                continue
            if s["text"] != row.get("before"):
                raise HTTPException(409, "这句话已有其他修改，请重新打开这一段")
            s.setdefault("orig", s["text"])
            s.setdefault("edit_before", s["text"])
            s.update(text=text, edited=True)
        proofread.write_result(d / "result.json", res)
        offline.write_outputs(d)
        hub.emit({"type": "meetings"})
        return meeting(mid)
    text = (body.get("text") or "").strip()
    start, end = float(body["start"]), float(body["end"])
    idx = [i for i, x in enumerate(res["sentences"]) if x["start"] >= start - 0.01 and x["end"] <= end + 0.01]
    if not idx:
        raise HTTPException(404, "没找到这段话")
    first = res["sentences"][idx[0]]
    keep = {**first, "end": res["sentences"][idx[-1]]["end"], "text": text, "edited": True}
    keep["orig"] = keep["edit_before"] = ""
    for i in idx:
        sent = res["sentences"][i]
        keep["orig"] = join(keep["orig"], sent.get("orig", sent["text"]))
        keep["edit_before"] = join(keep["edit_before"], sent.get("edit_before", sent["text"]))
    res["sentences"] = [x for i, x in enumerate(res["sentences"]) if i not in idx[1:]]
    res["sentences"][idx[0]] = keep
    if not text:
        res["sentences"].pop(idx[0])
    (d / "result.json").write_text(json.dumps(res, ensure_ascii=False, indent=2), encoding="utf-8")
    offline.write_outputs(d)
    hub.emit({"type": "meetings"})
    return meeting(mid)


# ---------------- 模型服务商
_provider_lock = threading.RLock()


def serialized_provider_update(fn):
    @wraps(fn)
    def guarded(*args, **kwargs):
        with _provider_lock:
            return fn(*args, **kwargs)
    return guarded


@serialized_provider_update
def _providers():
    st = load_settings()
    provs = st.get("providers") or {}
    if not provs and st.get("ai_key"):          # 兼容旧设置：之前只能填 Claude 的 Key
        provs = {"anthropic": {"preset": "anthropic", "api_key": st["ai_key"],
                               "model": st.get("ai_model") or "claude-opus-5-5",
                               "proxy": st.get("ai_proxy") or "system", "base_url": st.get("ai_base_url") or ""}}
        save_settings(providers=provs, active_provider="anthropic", ai_key="")
    return provs


def model_catalog(raw):
    models = list(raw.get("models") or [])
    default = raw.get("model")
    if default and not any(m["id"] == default for m in models):
        models.append({"id": default, "name": default})
    return models


def read_model_catalog(items):
    if not isinstance(items, list):
        raise HTTPException(400, "模型目录需要列表")
    result = {}
    for item in items:
        if isinstance(item, str):
            item = {"id": item}
        if not isinstance(item, dict) or not isinstance(item.get("id"), str) or not item["id"].strip():
            raise HTTPException(400, "请填写模型 ID")
        mid = item["id"].strip()
        name = item.get("name", "")
        if not isinstance(name, str) or mid in result:
            raise HTTPException(400, "显示名需要文本，模型 ID 不可重复")
        result[mid] = {"id": mid, "name": name.strip() or mid}
    return list(result.values())


def provider_full(pid, raw=None):
    import llm
    if raw is None:
        raw = _providers().get(pid)
    if raw is None:
        return None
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
    if p and p.get("api_key") and p.get("model"):
        p["skill_defaults"] = skill_library.prompt_snapshot()
        return p


def public_settings():
    import llm
    provs = _providers()
    st = load_settings()
    for k in ("ai_key", "ai_model", "ai_proxy", "ai_base_url"):
        st.pop(k, None)
    out = []
    for pid, raw in provs.items():
        p = provider_full(pid, raw)
        k = p.get("api_key", "")
        pr = llm.price_of(p, p.get("model"))
        out.append({**{x: p.get(x) for x in ("id", "preset", "name", "protocol", "base_url", "model", "proxy",
                                              "price_in", "price_out", "price_hit", "currency")},
                    "models": model_catalog(raw), "price_known": bool(pr), "price_auto": bool(pr) and p.get("price_in") in (None, ""),
                    "key_hint": f"…{k[-4:]}" if k else "", "ready": bool(k and p.get("model"))})
    st["providers"] = out
    st["models"] = [{"provider": p["id"], "provider_name": p["name"], "model": m["id"], "name": m["name"],
                     "ready": p["ready"], "default": m["id"] == p["model"]} for p in out for m in p["models"]]
    st["active_provider"] = st.get("active_provider") if st.get("active_provider") in provs else ""
    st["presets"] = llm.PRESETS
    st["system_proxy"] = llm.system_proxy()
    return st


@app.get("/api/asr-models")
def asr_model_status():
    import asr_models
    return asr_models.state()


@app.post("/api/asr-models/download")
def download_asr_model():
    import asr_models
    return asr_models.start_download()


@app.put("/api/asr-models")
def set_asr_model(body: dict = Body(...)):
    import asr_models
    try:
        return asr_models.select(body.get("model"))
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(409, str(exc)) from exc


@app.get("/api/settings")
def get_settings():
    return public_settings()


@app.put("/api/settings")
def put_settings(body: dict = Body(...)):
    upd = {}
    if "brain_view" in body:
        if body["brain_view"] not in ("outline", "canvas", "ideas"):
            raise HTTPException(400, "不支持的脑暴视图")
        upd["brain_view"] = body["brain_view"]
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
@serialized_provider_update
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
@serialized_provider_update
def edit_provider(pid: str, body: dict = Body(...)):
    provs = _providers()
    if pid not in provs:
        raise HTTPException(404, "没有这个模型服务")
    raw = provs[pid]
    if "models" in body or "model" in body:
        catalog = read_model_catalog(body["models"]) if "models" in body else model_catalog(raw)
        model_ids = [m["id"] for m in catalog]
        default = body.get("model", raw.get("model", ""))
        if not isinstance(default, str):
            raise HTTPException(400, "默认模型需要模型 ID")
        default = default.strip()
        if "models" not in body and not default:
            catalog = [m for m in catalog if m["id"] != raw.get("model")]
        if default and default not in model_ids:
            if "models" not in body:  # 旧界面仅提交默认模型 ID
                catalog.append({"id": default, "name": default})
            elif "model" in body:
                raise HTTPException(400, "默认模型必须在该服务的模型目录中")
            else:
                default = ""
        raw["model"] = default or (catalog[0]["id"] if catalog else "")
        raw["models"] = catalog
    for k in ("name", "proxy", "base_url"):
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
@serialized_provider_update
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
ai_job_lock = threading.RLock()
def ai_job_running(mid):
    with ai_job_lock:
        return ai_jobs.get(mid, {}).get("status") == "running"


def set_ai_job(mid, expected_run=None, **fields):
    with ai_job_lock:
        job = dict(ai_jobs.get(mid) or {})
        if expected_run is not None and job.get("run_id") != expected_run:
            return None
        job.update(fields)
        ai_jobs[mid] = job
        return dict(job)


def run_ai(mid, do_proofread=False, do_minutes=True, do_translate=False, feedback="", similar_words=False, retry_run=""):
    import llm
    import minutes
    import offline
    import proofread
    d = meeting_path(mid)
    p = active_provider()
    if not p or load_result(d) is None:
        return False
    title = read_meta(d)["title"]
    with ai_job_lock:
        previous = ai_jobs.get(mid, {})
        if retry_run:
            if (previous.get("run_id") != retry_run or previous.get("task") != "proofread"
                    or previous.get("status") not in ("running", "error")):
                return False
            similar_words = previous["similar_words"]
            do_minutes = previous["then_minutes"]
            do_translate = previous["then_translate"]
        elif ai_job_running(mid):
            return False
        now = time.time()
        run_id = f"{mid}:{time.time_ns()}"
        ai_jobs[mid] = {"status": "running", "task": "proofread" if do_proofread else "translate" if do_translate else "minutes",
                        "stage": "准备中", "error": "",
                        "started_at": now, "updated_at": now, "finished_at": None,
                        "run_id": run_id, "similar_words": similar_words,
                        "then_minutes": do_minutes, "then_translate": do_translate}

    class Superseded(Exception):
        pass

    @contextmanager
    def active_run():
        with ai_job_lock:
            if ai_jobs[mid]["run_id"] != run_id:
                raise Superseded()
            yield

    def stage(t, task=None):
        with active_run():
            job = ai_jobs[mid]
            job.update(stage=t, updated_at=time.time())
            if task:
                job["task"] = task
            hub.emit({"type": "minutes", "id": mid, **job})

    def work():
        msg = []
        proof_error = ""
        try:
            words = " ".join(get_hotwords()["words"])
            if do_proofread:
                stage("AI 校对文字稿")
                try:
                    n, _ = proofread.proofread(d, p, words, progress=stage, similar_words=similar_words,
                                               commit_guard=active_run)
                    with active_run():
                        offline.write_outputs(d)
                    msg.append(f"校对改了 {n} 处")
                except llm.LLMError as e:     # 校对失败不影响翻译和纪要
                    if not do_minutes and not do_translate:
                        raise
                    proof_error = str(e)
                    msg.append(f"校对没做成（{e}）")
            if do_translate:
                import translate
                stage("翻译成中文", "translate")
                n = translate.translate(d, p, words, progress=stage,
                                        on_batch=lambda items: hub.emit({"type": "translation", "id": mid, "items": items}))
                offline.write_outputs(d)
                msg.append(f"翻译了 {n} 句")
            if do_minutes:
                stage("按反馈修订纪要" if feedback else "生成纪要", "minutes")
                m = minutes.generate(d, p, words, feedback=feedback, progress=stage)
                marks = [x for x in offline.load_marks(d) if x.get("kind") in ("手动", "闪念")]
                offline.save_marks(d, marks + minutes.to_marks(m))
                renamed = apply_meeting_info(d, m["data"])
                offline.write_outputs(d)
                msg.append(f"纪要生成好了，会议名改成了「{renamed}」" if renamed else "纪要生成好了")
            if proof_error:
                with active_run():
                    ai_jobs[mid].update(status="error", task="proofread", stage="", error=proof_error,
                                        then_minutes=False, then_translate=False, finished_at=time.time())
                    hub.emit({"type": "minutes", "id": mid, "status": "error", "error": proof_error})
            elif set_ai_job(mid, expected_run=run_id, status="done", stage="", error="", updated_at=time.time(), finished_at=time.time()):
                hub.emit({"type": "minutes", "id": mid, "status": "done", "title": title, "note": "，".join(msg),
                          "revised": bool(feedback)})
        except Superseded:
            return
        except Exception as e:  # noqa: BLE001
            err = str(e) if isinstance(e, llm.LLMError) else f"AI 处理失败：{e}"
            traceback.print_exc()
            if set_ai_job(mid, expected_run=run_id, status="error", stage="", error=err, updated_at=time.time(), finished_at=time.time()):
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
        ai_job_running(mid)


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
@app.get("/api/meetings/{mid}/minutes/history")
def minutes_history(mid: str):
    import minutes
    return [{"id": minutes.revision_id(m), "at": m.get("saved_at") or m.get("edited") or m.get("created"),
             "kind": m.get("revision_kind") or "原有纪要", "data": m["data"]}
            for m in minutes.revisions(mdir(mid))]


@app.put("/api/meetings/{mid}/minutes")
def edit_minutes(mid: str, body: dict = Body(...)):
    """手动改纪要：整份替换 data（摘要、各条内容可增删改），重新生成重点和导出文件。"""
    import minutes
    import offline
    d = mdir(mid)
    data = body.get("data")
    restore = body.get("restore")
    if not restore and not isinstance(data, dict):
        raise HTTPException(400, "纪要格式不对")
    with lock, ai_job_lock, minutes.revision_lock:
        if _busy(mid):
            raise HTTPException(409, "正在进行 AI 处理，请稍后再保存")
        m = minutes.load(d)
        if not m:
            raise HTTPException(409, "这场会议还没有纪要")
        if body.get("revision") and minutes.revision_id(m) != body["revision"]:
            raise HTTPException(409, "纪要已更新，请刷新后再操作")
        if restore:
            m = next((item for item in minutes.revisions(d)[1:] if minutes.revision_id(item) == restore), None)
            if not m:
                raise HTTPException(409, "该版本不可用，请刷新版本列表")
            m["revision_kind"] = "恢复历史版本"
        else:
            m["data"] = minutes.normalize({**m["data"], **data})
            m["revision_kind"] = "手动编辑"
        m["edited"] = dt.datetime.now().isoformat(timespec="seconds")
        marks = [x for x in offline.load_marks(d) if x.get("kind") in ("手动", "闪念")]
        marks += minutes.to_marks(m)
        minutes.save(d, m)
        offline.save_marks(d, marks)
        write_meta(d, summary=(m["data"].get("summary") or "")[:300])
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
    scope = body.get("scope")
    if scope is not None:
        if not isinstance(scope, dict) or not isinstance(scope.get("sections"), list):
            raise HTTPException(400, "导出范围无效")
        name = (name if "title" in scope["sections"] else "会议纪要") + " 选段"
    try:
        if kind == "md_text":
            return {"text": export.markdown(d, scope)}
        if kind == "md":
            path = d / f"{name}.md"
            path.write_text(export.markdown(d, scope), encoding="utf-8")
        elif kind in ("image", "copy_image"):
            path = export.image(d, d / f"{name}.png", scope)
            if kind == "copy_image":
                export.copy_image_to_clipboard(path)
                return {"ok": True, "path": str(path)}
        else:
            raise HTTPException(400, "不支持的导出格式")
    except ValueError as e:
        raise HTTPException(400, str(e)) from e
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
    with import_lock:
        for existing in all_meeting_dirs():
            if read_meta(existing).get("video_url") == info["url"]:
                return {"id": existing.name, "duplicate": True}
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


# ---------------- 脑暴
brain_rec = {}            # 正在听的脑暴：{"id", "recorder", "live", "offset"}
brain_busy = {}           # 脑暴 id -> 正在整理
brain_last = {}           # 脑暴 id -> 最后一句话的时间
brain_importing = set()   # 导入的整段音频占用该会话的时间轴
BRAIN_AUTO_PAUSE = 8      # 停下来多少秒自动整理一轮
BRAIN_AUTO_CHARS = 30     # 至少新说了这么多字才自动整理
BRAIN_AUTO_FORCE = 400    # 一直在说、攒了这么多字也整理一轮


def _brain_public(sid):
    import brainstorm
    import divergence
    s = brainstorm.load(sid)
    if not s:
        raise HTTPException(404, "没有这次脑暴")
    s["listening"] = brain_rec.get("id") == sid
    s["importing"] = sid in brain_importing
    s["organizing"] = bool(brain_busy.get(sid))
    s["table_running"] = brainstorm.table_running(s)
    if any("skill_id" not in x and x.get("skill") for x in s.get("table_seats", [])):
        from skill_library import link_legacy_seats
        link_legacy_seats(s["table_seats"])
    s.setdefault("kind", "brainstorm")
    s.setdefault("table_marks", [])
    s.setdefault("records", [])
    s.setdefault("table_host", {})
    s.setdefault("table_rounds", {})
    s.setdefault("auto", False)
    s["pending"] = brainstorm.pending_chars(s)
    s["divergence"] = divergence.snapshot(s)
    s["diverging"] = sid in divergence.busy
    return s


def _brain_emit(sid):
    try:
        hub.emit({"type": "brain", "session": _brain_public(sid)})
    except HTTPException:
        pass


def brain_organize(sid, manual=False):
    """在后台整理一轮。正在整理时直接返回 False。"""
    import brainstorm
    import llm
    p = active_provider()
    if not p:
        if manual:
            raise HTTPException(400, "还没有可用的 AI 模型，请先到设置里添加并填好 API Key")
        return False
    if brain_busy.get(sid):
        return False
    brain_busy[sid] = True
    _brain_emit(sid)

    def work():
        try:
            brainstorm.organize(sid, p)
        except llm.LLMError as e:
            hub.emit({"type": "brain_error", "id": sid, "error": str(e)})
        except Exception as e:  # noqa: BLE001
            traceback.print_exc()
            hub.emit({"type": "brain_error", "id": sid, "error": f"整理失败：{e}"})
        finally:
            brain_busy[sid] = False
            _brain_emit(sid)
    threading.Thread(target=work, daemon=True).start()
    return True


def brain_watch():
    """自动整理：说话停下来几秒、或者一直说攒够了字，就整理一轮。"""
    import brainstorm
    while True:
        time.sleep(1.5)
        sid = brain_rec.get("id")
        if not sid or brain_busy.get(sid):
            continue
        s = brainstorm.load(sid)
        if not s or not s.get("auto") or not active_provider():
            continue
        n = brainstorm.pending_chars(s)
        quiet = time.time() - brain_last.get(sid, time.time())
        if (n >= BRAIN_AUTO_CHARS and quiet >= BRAIN_AUTO_PAUSE) or n >= BRAIN_AUTO_FORCE:
            brain_organize(sid)


threading.Thread(target=brain_watch, daemon=True).start()


@app.get("/api/brain")
def brain_list(kind: str = ""):
    import brainstorm
    if kind not in ("", "brainstorm", "roundtable"):
        raise HTTPException(400, "未知记录类型")
    return brainstorm.listing(kind)


@app.post("/api/brain")
def brain_new(body: dict = Body(default={})):
    import brainstorm
    kind = body.get("kind", "brainstorm")
    if kind not in ("brainstorm", "roundtable"):
        raise HTTPException(400, "未知记录类型")
    s = brainstorm.new(safe_name(body.get("title"), ""), kind, body.get("roster_from"))
    if kind == "brainstorm" and isinstance(body.get("seed"), str) and body["seed"].strip():
        brainstorm.add_line(s["id"], body["seed"], src="text")
    return _brain_public(s["id"])


@app.get("/api/brain/{sid}")
def brain_get(sid: str):
    return _brain_public(sid)


@app.delete("/api/brain/{sid}")
def brain_del(sid: str):
    import brainstorm
    import divergence
    import roundtable_host
    with lock, brainstorm._lock:
        if (brain_rec.get("id") == sid or sid in brain_importing or brain_busy.get(sid)
                or sid in divergence.busy or any(k[0] == sid for k in roundtable_host.summarizing)):
            raise HTTPException(409, "正在录音、导入或整理，结束后才能删除")
        try:
            brainstorm.delete(sid)
        except KeyError:
            raise HTTPException(404, "讨论已不存在")
        except ValueError as exc:
            raise HTTPException(409, str(exc)) from exc
    return {"ok": True}


@app.put("/api/brain/{sid}")
def brain_edit(sid: str, body: dict = Body(...)):
    import brainstorm
    s = brainstorm.load(sid)
    if not s:
        raise HTTPException(404, "没有这次脑暴")
    if "title" in body:
        brainstorm.update_fields(sid, title=safe_name(body["title"], "")[:24], title_by="user")
    if "auto" in body:
        brainstorm.update_fields(sid, auto=bool(body["auto"]))
    return _brain_public(sid)


@app.post("/api/brain/{sid}/listen")
def brain_listen(sid: str, body: dict = Body(default={})):
    """开始 / 停止听。"""
    with lock:
        if sid in brain_importing and body.get("on", True):
            raise HTTPException(409, "正在导入音频，完成后可以接着说")
        return _brain_listen(sid, body)


def _brain_listen(sid, body):
    import brainstorm
    from live_asr import LiveTranscriber
    if not body.get("on", True):
        if brain_rec.get("id") == sid:
            brain_stop()
        return _brain_public(sid)
    s = brainstorm.load(sid)
    if not s:
        raise HTTPException(404, "没有这次脑暴")
    if state["models"] != "ready":
        raise HTTPException(409, "识别模型还在加载，请稍等")
    if rec:
        raise HTTPException(409, "正在录会议，先停掉会议录音")
    if brain_rec:
        if brain_rec["id"] == sid:
            return _brain_public(sid)
        brain_stop()
    mic = body.get("mic") if body.get("mic") is not None else note_mic()
    if mic is None:
        raise HTTPException(400, "没有找到麦克风")
    offset = float(s.get("recorded") or 0)
    lang = load_settings()["language"]

    def on_partial(p):
        hub.emit({"type": "brain_partial", "id": sid, "partial": p and {"text": p["text"], "t": offset + p["start"]}})

    def on_final(seg):
        ln = brainstorm.add_line(sid, seg["text"], offset + seg["start"])
        brain_last[sid] = time.time()
        if ln:
            hub.emit({"type": "brain_line", "id": sid, "line": ln})

    live = LiveTranscriber(db, on_partial, on_final, language=LANGUAGES[lang][0], max_speakers=1)
    audio_n = s.get("audio_n", 0) + 1
    brainstorm.update_fields(sid, audio_n=audio_n)
    r = Recorder(brainstorm.DIR / sid / f"audio_{audio_n}.wav", mic, None, on_audio=live.feed)
    try:
        r.start()
    except Exception as e:  # noqa: BLE001
        live.close()
        raise HTTPException(500, f"麦克风打不开：{e}") from e
    brain_rec.update(id=sid, recorder=r, live=live, offset=offset)
    brain_last[sid] = time.time()
    _brain_emit(sid)
    return _brain_public(sid)


def brain_stop():
    import brainstorm
    if not brain_rec:
        return
    sid, r, live, offset = brain_rec["id"], brain_rec["recorder"], brain_rec["live"], brain_rec["offset"]
    brain_rec.clear()
    r.stop()
    brainstorm.update_fields(sid, recorded=round(offset + r.elapsed, 1))

    def finish():
        live.close()                     # 把最后一句认完
        brain_last[sid] = time.time() - BRAIN_AUTO_PAUSE
        _brain_emit(sid)
        session = brainstorm.load(sid)
        if session and session.get("auto") and active_provider() and brainstorm.pending_chars(session) >= 1:
            brain_organize(sid)
    threading.Thread(target=finish, daemon=True).start()
    _brain_emit(sid)


@app.post("/api/brain/{sid}/import")
def brain_import(sid: str, file: UploadFile = File(...)):
    import brainstorm
    import subprocess
    import tempfile

    with lock:
        if not brainstorm.load(sid):
            raise HTTPException(404, "没有这次脑暴")
        if brain_rec.get("id") == sid:
            raise HTTPException(409, "请先停止这次脑暴的录音，再导入音频")
        if sid in brain_importing:
            raise HTTPException(409, "这次脑暴正在导入音频")
        brain_importing.add(sid)
    try:
        _brain_emit(sid)
        with tempfile.TemporaryDirectory(dir=brainstorm.DIR) as tmp:
            name = Path(file.filename or "录音").name
            ext = Path(name).suffix.lower()
            audio_types = {".wav", ".mp3", ".m4a", ".aac", ".flac", ".ogg", ".opus", ".amr",
                           ".3gp", ".silk", ".caf", ".mp4", ".mov", ".wma", ".webm", ".aiff", ".m4b"}
            source = Path(tmp) / ("source" + (ext if ext in audio_types else ".bin"))
            with source.open("wb") as f:
                shutil.copyfileobj(file.file, f)
            if not source.stat().st_size:
                raise HTTPException(400, "音频文件为空")
            output = Path(tmp) / "transcription.json"
            language = LANGUAGES.get(load_settings()["language"], ("auto",))[0]
            proc = subprocess.run([sys.executable, str(ROOT / "brain_audio.py"), str(source),
                                   str(output), language], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                  creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
            if proc.returncode or not output.exists():
                raise HTTPException(500, "本地转写进程意外退出，请重试")
            result = json.loads(output.read_text(encoding="utf-8"))
            if "error" in result:
                raise HTTPException(422, f"音频转写失败：{result['error']}")
            try:
                brainstorm.append_import(sid, source, name, result)
            except FileNotFoundError as exc:
                raise HTTPException(404, "这次脑暴已被删除") from exc
    finally:
        with lock:
            brain_importing.discard(sid)
        _brain_emit(sid)
    if (brainstorm.load(sid) or {}).get("auto") and active_provider():
        brain_organize(sid)
    return {"lines": len(result["segments"])}


@app.post("/api/brain/{sid}/roundtable/messages")
def brain_roundtable_message(sid: str, body: dict = Body(...)):
    import brainstorm
    text, request_id = body.get("text"), body.get("request_id")
    if not isinstance(text, str) or not text.strip():
        raise HTTPException(400, "请输入发言内容")
    if not isinstance(request_id, str) or not request_id.strip():
        raise HTTPException(400, "缺少发言编号")
    try:
        brainstorm.table_message(sid, text.strip(), request_id)
    except KeyError:
        raise HTTPException(404, "没有这次脑暴")
    _brain_emit(sid)
    return _brain_public(sid)


def table_skill(member):
    key = member.get("skill_id") or ""
    text = member.get("skill", "")
    if not isinstance(key, str) or not isinstance(text, str):
        raise HTTPException(400, "请从设置的 Skill 库选择指令")
    if key:
        from skill_library import get_skill
        entry = get_skill(key)
        if entry:
            text = entry["instructions"]
        elif not text:
            raise HTTPException(400, "所选 Skill 已移除，请重新选择")
    return {"skill_id": key, "skill": text}


def resolve_table_host(config):
    if not config:
        return active_provider()
    if not isinstance(config, dict) or not isinstance(config.get("provider"), str):
        raise HTTPException(400, "请选择主持人模型服务")
    provider = provider_full(config["provider"])
    model = config.get("model")
    if not provider or not provider.get("api_key") or not isinstance(model, str) or not model.strip():
        raise HTTPException(400, "主持人模型不可用，请检查设置")
    return {**provider, "model": model.strip(), **table_skill(config)}


def discussion_options(body):
    from roundtable_agents import MODES
    scope = body.get("scope", None if "memory" in body else "当前分支")
    mode = body.get("mode", "自由发散")
    materials = body.get("materials", [])
    if scope not in (None, "仅本轮", "当前分支", "全部讨论"):
        raise HTTPException(400, "请选择有效的讨论范围")
    if not isinstance(mode, str) or mode not in MODES:
        raise HTTPException(400, "请选择有效的讨论方式")
    if not isinstance(materials, list) or any(not isinstance(x, str) for x in materials) or sum(map(len, materials)) > 48000:
        raise HTTPException(400, "讨论材料需为文本，且总字数不超过 48000")
    memory = body.get("memory", True) if scope is None else scope != "仅本轮"
    if type(memory) is not bool:
        raise HTTPException(400, "记忆设置无效")
    return memory, {"scope": scope, "mode": mode, "materials": [x.strip() for x in materials if x.strip()]}


@app.post("/api/brain/{sid}/preview")
def discussion_preview(sid: str, body: dict = Body(...)):
    import brainstorm
    import roundtable_agents
    s = brainstorm.load(sid)
    if not s:
        raise HTTPException(404, "没有这场讨论")
    memory, options = discussion_options(body)
    brainstorm.prepare_turn(s, str(body.get("topic") or "").strip(), memory, options)
    data, _ = roundtable_agents.context(s, "independent")
    parts = ["讨论方式：" + data["讨论方式"]]
    for key, value in data.items():
        if not value or key in ("发言", "讨论方式"):
            continue
        if key == "其他分支的公开发言":
            for branch in value:
                parts.append("其他分支：" + branch["分支"] + "\n" + "\n".join(
                    x["发言人"] + "：" + x["内容"] for x in branch["发言"]))
        elif isinstance(value, list) and all(isinstance(x, str) for x in value):
            parts.append(key + "：\n" + "\n".join(value))
        else:
            parts.append(key + "：" + (value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)))
    parts.extend(x["发言人"] + "：" + x["内容"] for x in data["发言"])
    return {"text": "\n\n".join(parts)}


@app.post("/api/brain/{sid}/records")
def discussion_record(sid: str, body: dict = Body(...)):
    import brainstorm
    with brainstorm._lock:
        s = brainstorm.load(sid)
        if not s:
            raise HTTPException(404, "没有这场讨论")
        records = s.setdefault("records", [])
        if "remove" in body:
            s["records"] = [r for r in records if r["id"] != body["remove"]]
        else:
            text = body.get("text")
            if not isinstance(text, str) or not text.strip():
                raise HTTPException(400, "请输入记录内容")
            records.append({"id": brainstorm._id(s, "r"), "text": text.strip(), "turn": s.get("table_round", 0)})
        brainstorm.save(s)
    _brain_emit(sid)
    return _brain_public(sid)


@app.post("/api/brain/{sid}/roundtable")
def brain_roundtable(sid: str, body: dict = Body(...)):
    import brainstorm
    import roundtable_agents
    import uuid
    seats = body.get("seats")
    if not isinstance(seats, list):
        raise HTTPException(400, "席位配置无效")
    start = body.get("start") is True
    memory, options = discussion_options(body)
    participants = []
    roster = []
    used = set()
    for item in seats:
        if not isinstance(item, dict) or not isinstance(item.get("provider"), str):
            raise HTTPException(400, "请选择模型服务")
        role = item.get("role")
        if not isinstance(role, str) or not role.strip():
            raise HTTPException(400, "请给每个席位填写人设或角度")
        pid = item["provider"]
        p = provider_full(pid)
        enabled, speak = item.get("enabled", True), item.get("speak", True)
        if type(enabled) is not bool or type(speak) is not bool:
            raise HTTPException(400, "席位状态无效")
        model = item.get("model", (p or {}).get("model", ""))
        if not isinstance(model, str) or not model.strip():
            raise HTTPException(400, "请填写模型名称")
        identity = item.get("id") or uuid.uuid4().hex
        if not isinstance(identity, str) or identity in used:
            raise HTTPException(400, "席位编号重复或无效")
        used.add(identity)
        seat = {"id": identity, "provider": pid, "role": role.strip(), "model": model.strip(), **table_skill(item),
                "enabled": enabled, "speak": speak}
        roster.append(seat)
        if start and enabled and speak:
            if not p or not p.get("api_key"):
                raise HTTPException(400, "发言席位的模型服务不可用，请检查设置")
            p["model"] = model.strip()
            participants.append((seat, p))
    if start and not participants:
        raise HTTPException(400, "请至少选择一个在桌席位发言")
    config = body.get("host", (brainstorm.load(sid) or {}).get("table_host_config"))
    host = resolve_table_host(config) if start or config else None
    if start and host is None:
        host = participants[0][1]
    host_spec = {"provider": host["id"], "model": host["model"], "skill_id": host.get("skill_id", ""),
                 "skill": host.get("skill", "")} if host else {}
    saved_host = host_spec if config else {}
    try:
        brainstorm.configure_table(sid, roster, str(body.get("topic") or "").strip(), start, memory, saved_host, host_spec, options)
    except KeyError:
        raise HTTPException(404, "没有这次脑暴")
    except ValueError as exc:
        raise HTTPException(409, str(exc)) from exc
    if start:
        try:
            threading.Thread(target=roundtable_agents.run_round, args=(sid, participants, host, _brain_emit), daemon=True).start()
        except RuntimeError as exc:
            with brainstorm._lock:
                brainstorm.round_active.discard(sid)
            _brain_emit(sid)
            raise HTTPException(503, "暂时无法启动讨论，请重试") from exc
    _brain_emit(sid)
    return _brain_public(sid)


@app.post("/api/brain/{sid}/divergence")
def brain_divergence(sid: str, body: dict = Body(...)):
    import divergence
    import llm
    try:
        if body.get("op") in ("generate", "review", "explore"):
            provider = active_provider()
            if not provider:
                raise HTTPException(400, "请先在设置中选择可用的 AI 模型")
            if body.get("op") == "review":
                import idea_review
                idea_review.analyze(sid, provider)
            else:
                divergence.generate(sid, body, provider)
        else:
            divergence.mutate(sid, body)
    except KeyError as exc:
        raise HTTPException(404, "没有这次脑暴或缺少必要字段") from exc
    except ValueError as exc:
        raise HTTPException(409, str(exc)) from exc
    except llm.LLMError as exc:
        raise HTTPException(502, str(exc)) from exc
    finally:
        _brain_emit(sid)
    return _brain_public(sid)


@app.get("/api/brain/{sid}/connections")
def historical_connections(sid: str):
    import brainstorm
    import idea_review
    session = brainstorm.load(sid)
    if not session:
        raise HTTPException(404, "记录不存在")
    return idea_review.connections(session, all_meeting_dirs())


@app.get("/api/brain/{sid}/review/source")
def review_source(sid: str, finding: int, citation: int):
    import idea_review
    try:
        return idea_review.locate(sid, finding, citation)
    except (IndexError, KeyError) as exc:
        raise HTTPException(404, "未找到这条引用") from exc
    except ValueError as exc:
        raise HTTPException(409, str(exc)) from exc


@app.post("/api/brain/{sid}/organize")
def brain_organize_now(sid: str):
    import brainstorm
    s = brainstorm.load(sid)
    if not s:
        raise HTTPException(404, "没有这次脑暴")
    if not s["lines"] and not s.get("meeting_refs") and not s["nodes"] and not s.get("divergence", {}).get("ideas"):
        raise HTTPException(400, "还没有内容，先说几句")
    if not brain_organize(sid, manual=True):
        raise HTTPException(409, "正在整理，等这一轮完成")
    return _brain_public(sid)


@app.post("/api/brain/{sid}/text")
def brain_text(sid: str, body: dict = Body(...)):
    import brainstorm
    s = brainstorm.load(sid)
    if not s:
        raise HTTPException(404, "没有这次脑暴")
    t = brain_rec["offset"] + brain_rec["recorder"].elapsed if brain_rec.get("id") == sid else float(s.get("recorded") or 0)
    ln = brainstorm.add_line(sid, body.get("text", ""), t, src="text")
    if ln:
        brain_last[sid] = time.time()
        hub.emit({"type": "brain_line", "id": sid, "line": ln})
    return _brain_public(sid)


@app.put("/api/brain/{sid}/lines/{lid}")
def brain_line_edit(sid: str, lid: str, body: dict = Body(...)):
    import brainstorm
    brainstorm.edit_line(sid, lid, body.get("text", ""))
    return _brain_public(sid)


@app.post("/api/brain/{sid}/nodes")
def brain_node_add(sid: str, body: dict = Body(...)):
    import brainstorm
    brainstorm.add_node(sid, body.get("parent", ""), body.get("label", ""), body.get("note", ""))
    _brain_emit(sid)
    return _brain_public(sid)


@app.put("/api/brain/{sid}/nodes/{nid}")
def brain_node_edit(sid: str, nid: str, body: dict = Body(...)):
    import brainstorm
    brainstorm.edit_node(sid, nid, **{k: body[k] for k in ("label", "note", "pinned", "mode", "parent") if k in body})
    _brain_emit(sid)
    return _brain_public(sid)


@app.delete("/api/brain/{sid}/nodes/{nid}")
def brain_node_del(sid: str, nid: str):
    import brainstorm
    brainstorm.delete_node(sid, nid)
    _brain_emit(sid)
    return _brain_public(sid)


@app.put("/api/brain/{sid}/questions/{qid}")
def brain_q(sid: str, qid: str, body: dict = Body(...)):
    import brainstorm
    brainstorm.set_question(sid, qid, body.get("status", "dismissed"))
    return _brain_public(sid)


@app.post("/api/brain/{sid}/export")
def brain_export(sid: str, body: dict = Body(...)):
    import brainstorm
    import export
    s = brainstorm.load(sid)
    if not s:
        raise HTTPException(404, "没有这次脑暴")
    kind = body.get("kind")
    md = brainstorm.markdown(s)
    if kind == "md_text":
        return {"text": md}
    name = safe_name(s["title"], "脑暴")
    folder = brainstorm.DIR / sid
    try:
        if kind == "md":
            out = folder / f"{name}.md"
            out.write_text(md, encoding="utf-8")
        elif kind in ("image", "copy_image"):
            out = folder / f"{name}.png"
            if "graph_png" in body:
                import divergence
                try:
                    divergence.save_png(body["graph_png"], out)
                except ValueError as exc:
                    raise HTTPException(400, str(exc)) from exc
            else:
                html, w = body.get("html") or "", int(body.get("width") or 1200)
                if not html:
                    raise HTTPException(400, "没有画布内容")
                w, h = min(max(w, 400), 6000), min(max(int(body.get("height") or 800), 300), 6000)
                css = (ROOT / "web" / "app.css").read_text(encoding="utf-8")
                export.shot(export.brain_page(html, css, w, h), out, w)
            if kind == "copy_image":
                export.copy_image_to_clipboard(out)
                return {"ok": True, "path": str(out)}
        else:
            raise HTTPException(400, "不支持的导出格式")
    except export.ExportError as e:
        raise HTTPException(500, str(e)) from e
    if body.get("reveal", True):
        export.reveal(out)
    return {"ok": True, "path": str(out)}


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


def _need_ai(mid, retry_run=""):
    d = mdir(mid)
    if load_result(d) is None:
        raise HTTPException(409, "这场会议还没整理完")
    if not active_provider():
        raise HTTPException(400, "还没有可用的 AI 模型，请先到设置里添加并填好 API Key")
    if not retry_run and ai_job_running(mid):
        raise HTTPException(409, "这场会议正在进行 AI 处理")
    return d


@app.post("/api/meetings/{mid}/minutes")
def make_minutes(mid: str, feedback: Annotated[str, Body(embed=True)] = ""):
    d = _need_ai(mid)
    feedback = feedback.strip()
    if feedback and not (d / "minutes.json").is_file():
        raise HTTPException(409, "请先生成一份纪要")
    if not run_ai(mid, feedback=feedback):
        raise HTTPException(409, "未能启动纪要生成，请刷新后重试")
    return {"status": "running"}


insights_active = set()


@app.post("/api/meetings/{mid}/insights")
def analyze_minutes(mid: str):
    """Backfill observations without regenerating the user's minutes."""
    import llm
    import meeting_insights
    import minutes
    d = _need_ai(mid)
    with ai_job_lock, minutes.revision_lock:
        previous = minutes.load(d)
        if not previous or kind_of(read_meta(d)) == "video":
            raise HTTPException(409, "请先生成会议纪要")
        if mid in insights_active:
            raise HTTPException(409, "正在分析这场会议")
        transcript = load_result(d)
        source = minutes.source_id(transcript)
        instructions = minutes.context(d)
        insights_active.add(mid)
    try:
        try:
            raw, _ = llm.call(active_provider(), instructions,
                              [{"role": "user", "content": meeting_insights.PROMPT}],
                              meeting_insights.SCHEMA, max_tokens=16000, purpose="会议观察", meeting=mid)
        except llm.LLMError as exc:
            raise HTTPException(502, str(exc)) from exc
        checked = meeting_insights.verified(raw, transcript) if isinstance(raw, dict) else {}
        if len(checked) != 2 or any(raw[k] and not checked[k] for k in checked):
            raise HTTPException(502, "分析格式或原话无法核实，未覆盖原有内容，请重试")
        with ai_job_lock, minutes.revision_lock:
            if (ai_job_running(mid) or minutes.load(d) != previous or
                    not load_result(d) or minutes.source_id(load_result(d)) != source):
                raise HTTPException(409, "会议已更新，请刷新并重试")
            previous["data"].update(checked)
            previous.update(analysis_source=source, revision_kind="更新会议观察",
                            edited=dt.datetime.now().isoformat(timespec="seconds"))
            minutes.save(d, previous)
        return meeting(mid)
    finally:
        with ai_job_lock:
            insights_active.discard(mid)


source_slots = asyncio.Semaphore(2)


@app.get("/api/meetings/{mid}/terms")
def meeting_word_counts(mid: str):
    from meeting_terms import word_counts
    result = load_result(mdir(mid)) or {}
    return word_counts(result.get("sentences", []))


@app.post("/api/meetings/{mid}/diagram-source")
async def diagram_source(mid: str, request: Request, body: dict = Body(...)):
    import diagram_source as search
    import llm
    import minutes
    import offline
    d = mdir(mid)
    diagram = ((minutes.load(d) or {}).get("data", {}).get("diagram") or {})
    path = body.get("path")
    if not isinstance(path, list) or len(path) > 2 or any(type(i) is not int or i < 0 for i in path):
        raise HTTPException(400, "节点位置无效")
    try:
        labels = [diagram["root"]]
        nearby = [b["label"] for b in diagram["branches"]]
        if path:
            branch = diagram["branches"][path[0]]
            labels.append(branch["label"])
            nearby = branch["items"]
        if len(path) == 2:
            labels.append(nearby[path[1]])
    except (IndexError, KeyError, TypeError):
        raise HTTPException(409, "结构图已更新，请刷新纪要")
    if labels[-1] != body.get("label"):
        raise HTTPException(409, "节点已更新，请刷新纪要")
    provider = active_provider()
    if not provider:
        raise HTTPException(400, "语义定位需要可用的 AI 模型，请先到设置里添加")
    result = load_result(d)
    if not result:
        raise HTTPException(409, "没有可供定位的文字稿")
    try:
        async with source_slots:
            return await search.locate(provider, mid, {"path": labels, "related": nearby},
                                       offline.paragraphs(result), request.is_disconnected)
    except asyncio.CancelledError:
        return Response(status_code=499)
    except llm.LLMError as e:
        raise HTTPException(502, str(e))


@app.post("/api/meetings/{mid}/translate")
def make_translate(mid: str):
    _need_ai(mid)
    run_ai(mid, do_proofread=False, do_minutes=False, do_translate=True)
    return {"status": "running"}


@app.post("/api/meetings/{mid}/proofread")
def make_proofread(mid: str, similar_words: bool = False, retry_run: str = ""):
    import proofread
    d = _need_ai(mid, retry_run)
    if similar_words and not proofread.examples(load_result(d)["sentences"]):
        raise HTTPException(409, "请先在文字稿中修改并保存一个用词")
    if not run_ai(mid, do_proofread=True, do_minutes=False, similar_words=similar_words, retry_run=retry_run):
        raise HTTPException(409, "任务状态已更新，请刷新后重试")
    return {"status": "running"}


@app.post("/api/meetings/{mid}/proofread/revert")
def revert_proofread(mid: str):
    import offline
    import proofread
    d = mdir(mid)
    with lock, proofread.result_lock:
        if _busy(mid):
            raise HTTPException(409, "这场会议正在处理，请稍后再撤销")
        proofread.revert(d)
        offline.write_outputs(d)
    return meeting(mid)


# ================================================================ 声纹 & 热词
import people


app.include_router(people.router(lambda: db.names() if db else [], all_meeting_dirs, read_meta, load_result))


@app.get("/api/people/network")
def person_network(name: str):
    from person_network import network
    return network(name, db.names() if db else [], all_meeting_dirs(), read_meta, load_result)


@app.get("/api/voiceprints")
def voiceprints():
    if not db:
        return []
    with people.lock:
        profiles = people.load()["profiles"]
        return [{"name": n, "count": db.index[n]["count"], **profiles.get(n, {})} for n in db.names()]


@app.post("/api/voiceprints/{name}/rename")
def rename_voiceprint(name: str, body: dict = Body(...)):
    import offline
    new = str(body.get("name") or "").strip()
    if not new or new != safe_name(new, ""):
        raise HTTPException(400, "请输入有效的姓名，最多 60 个字")
    with people.lock:
        if not db or name not in db.vecs:
            raise HTTPException(404, "声纹库里没有这个人")
        if any(n != new and n.casefold() == new.casefold() for n in db.names()):
            raise HTTPException(409, "姓名仅大小写不同，请使用可区分的名字")
        merged = new in db.vecs and new != name
        if merged and body.get("merge") is False:
            raise HTTPException(409, "姓名已存在，请刷新后确认合并")
        db.rename(name, new)
        people.relabel(name, new)
        import calendar_store
        calendar_store.rename_attendee(name, new)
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
    with people.lock:
        if not db or name not in db.vecs:
            raise HTTPException(404, "声纹库里没有这个人")
        db.remove(name)
        people.relabel(name)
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


import meeting_sets
import reconstruction
import skill_library
import review_hub
import briefing
app.include_router(briefing.router(all_meeting_dirs, read_meta, load_result))
app.include_router(review_hub.router(all_meeting_dirs, read_meta, load_result))
app.include_router(skill_library.routes)
app.include_router(reconstruction.router(mdir, active_provider))
app.include_router(meeting_sets.router(mdir, read_meta, active_provider, _brain_emit))
import roundtable_host
import idea_studio
import vault
app.include_router(vault.routes)
app.include_router(idea_studio.router(active_provider))
app.include_router(roundtable_host.router(_brain_public, _brain_emit, resolve_table_host))
app.mount("/", StaticFiles(directory=str(WEB), html=True), name="web")

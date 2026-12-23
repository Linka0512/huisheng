"""模型加载（单例）与声纹工具。"""
import json
import os
import threading

from config import (MODEL_CACHE, VOICEPRINT_DIR, LIVE_ASR_MODEL, VAD_MODEL, SPK_MODEL,
                    OFFLINE_ASR_MODEL, PUNC_MODEL, ENROLLED_MATCH_TH, ENROLLED_MARGIN, SR)

os.environ.setdefault("MODELSCOPE_CACHE", str(MODEL_CACHE))

import numpy as np  # noqa: E402
import torch  # noqa: E402
from funasr import AutoModel  # noqa: E402

DEVICE = "cuda:0" if torch.cuda.is_available() else "cpu"
_lock = threading.Lock()
_embed_lock = threading.Lock()
_cache = {}


# FunASR 简称 -> ModelScope 模型 ID。模型下载过一次后直接从本地文件夹加载，不再联网：
# 联网检查时 ModelScope 的后台下载线程会和模型加载同时跑，实测会偶发内存损坏导致崩溃。
_HUB_IDS = {
    "paraformer-zh": "iic/speech_seaco_paraformer_large_asr_nat-zh-cn-16k-common-vocab8404-pytorch",
    "fsmn-vad": "iic/speech_fsmn_vad_zh-cn-16k-common-pytorch",
    "ct-punc": "iic/punc_ct-transformer_cn-en-common-vocab471067-large",
    "cam++": "iic/speech_campplus_sv_zh-cn_16k-common",
}


def _local(name):
    hub = _HUB_IDS.get(name, name)
    d = MODEL_CACHE / "models" / hub.replace("/", "--") / "snapshots" / "master"
    return str(d) if (d / "config.yaml").exists() and (d / "model.pt").exists() or         (d / "config.yaml").exists() and any(d.glob("*.bin")) else name


def _get(key, **kw):
    if key in _cache:
        return _cache[key]
    with _lock:
        if key not in _cache:
            for k in ("model", "vad_model", "punc_model", "spk_model"):
                if k in kw:
                    kw[k] = _local(kw[k])
            _cache[key] = AutoModel(device=DEVICE, disable_update=True, log_level="ERROR", **kw)
        return _cache[key]


def live_asr():
    return _get("live_asr", model=LIVE_ASR_MODEL)


def vad():
    return _get("vad", model=VAD_MODEL)


def spk():
    return _get("spk", model=SPK_MODEL)


def _patch_jieba():
    """标点模型加载时要把 30 多万个词逐个加进 jieba，纯 CPU 计算约 20 秒。
    部分 Intel 13/14 代 CPU 在这种持续高负载下会偶发崩溃，所以第一次成功后把结果缓存起来，之后直接读取。"""
    import pickle
    import jieba
    if getattr(jieba, "_cached_patch", False):
        return
    orig = jieba.load_userdict

    def load_userdict(f):
        st = os.stat(f)
        cache = MODEL_CACHE / f"jieba_userdict_{st.st_size}_{int(st.st_mtime)}.pkl"
        dt = jieba.dt
        if cache.exists():
            try:
                dt.check_initialized()
                with open(cache, "rb") as fh:
                    dt.FREQ, dt.total, dt.user_word_tag_tab = pickle.load(fh)
                return
            except Exception:  # noqa: BLE001  缓存损坏就重新计算
                cache.unlink(missing_ok=True)
        orig(f)
        tmp = cache.with_suffix(".tmp")
        with open(tmp, "wb") as fh:
            pickle.dump((dt.FREQ, dt.total, dt.user_word_tag_tab), fh, protocol=pickle.HIGHEST_PROTOCOL)
        os.replace(tmp, cache)

    jieba.load_userdict = load_userdict
    jieba._cached_patch = True


def offline_asr():
    _patch_jieba()
    return _get("offline", model=OFFLINE_ASR_MODEL, vad_model=VAD_MODEL,
                punc_model=PUNC_MODEL)


# ---------------- 声纹 ----------------

def embed(audio16k: np.ndarray) -> np.ndarray:
    """提取单位化的说话人向量。"""
    with _embed_lock:
        res = spk().generate(input=audio16k.astype(np.float32), disable_pbar=True)
    e = res[0]["spk_embedding"]
    e = e.detach().cpu().numpy() if hasattr(e, "detach") else np.asarray(e)
    e = e.reshape(-1).astype(np.float32)
    return e / (np.linalg.norm(e) + 1e-8)


def trim_speech(audio16k: np.ndarray, min_rms: float = 0.008) -> np.ndarray:
    """去掉声纹片段首尾的静音，避免录音底噪影响 CAM++ 向量。"""
    x = np.asarray(audio16k, dtype=np.float32).reshape(-1)
    if len(x) < SR // 2:
        return x
    frame = max(160, SR // 50)
    n = len(x) // frame
    rms = np.sqrt(np.mean(x[:n * frame].reshape(n, frame) ** 2, axis=1))
    # 相对底噪和绝对阈值取较大值，避免空调声被当成语音。
    threshold = max(float(min_rms), float(np.percentile(rms, 25)) * 2.2)
    voiced = np.flatnonzero(rms >= threshold)
    if not len(voiced):
        return x
    left = max(0, int(voiced[0]) - 2) * frame
    right = min(n, int(voiced[-1]) + 3) * frame
    return x[left:right] if right - left >= SR // 2 else x


def embed_robust(audio16k: np.ndarray) -> np.ndarray:
    """从有效语音区域提取声纹，保留原始 embed 作为单次模型调用入口。"""
    return embed(trim_speech(audio16k))


def cos(a, b):
    return float(np.dot(a, b) / (np.linalg.norm(a) * np.linalg.norm(b) + 1e-8))


class VoiceprintDB:
    """声纹库：voiceprints/<姓名>.npy + index.json（记录样本次数，用于滑动平均）。"""

    def __init__(self):
        self.index_file = VOICEPRINT_DIR / "index.json"
        self.reload()

    def reload(self):
        self.index = (json.loads(self.index_file.read_text(encoding="utf-8"))
                      if self.index_file.exists() else {})
        self.vecs = {}
        for name in list(self.index):
            f = VOICEPRINT_DIR / f"{name}.npy"
            if f.exists():
                self.vecs[name] = np.load(f)
            else:
                self.index.pop(name)

    def names(self):
        return sorted(self.vecs)

    def add(self, name, vec):
        name = name.strip()
        vec = vec / (np.linalg.norm(vec) + 1e-8)
        n = self.index.get(name, {}).get("count", 0)
        if name in self.vecs:
            vec = self.vecs[name] * n + vec
            vec = vec / (np.linalg.norm(vec) + 1e-8)
        self.vecs[name] = vec.astype(np.float32)
        self.index[name] = {"count": n + 1}
        np.save(VOICEPRINT_DIR / f"{name}.npy", self.vecs[name])
        self._save()

    def rename(self, old, new):
        """改名；新名字已经有声纹时合并成一个人（按样本次数加权平均）。"""
        new = new.strip()
        if old not in self.vecs or not new or new == old:
            return
        vec, n = self.vecs[old], self.index[old]["count"]
        if new in self.vecs:
            m = self.index[new]["count"]
            vec = self.vecs[new] * m + vec * n
            vec = vec / (np.linalg.norm(vec) + 1e-8)
            n += m
        self.vecs[new] = vec.astype(np.float32)
        self.index[new] = {"count": n}
        np.save(VOICEPRINT_DIR / f"{new}.npy", self.vecs[new])
        self.remove(old)

    def remove(self, name):
        self.vecs.pop(name, None)
        self.index.pop(name, None)
        f = VOICEPRINT_DIR / f"{name}.npy"
        if f.exists():
            f.unlink()
        self._save()

    def _save(self):
        self.index_file.write_text(json.dumps(self.index, ensure_ascii=False, indent=2),
                                   encoding="utf-8")

    def match(self, vec, th=ENROLLED_MATCH_TH, margin=ENROLLED_MARGIN):
        """返回 (姓名, 相似度)。够像、且明显比第二像的人更像，才算认出；否则 (None, 最高分)。"""
        scores = sorted(((cos(vec, v), n) for n, v in self.vecs.items()), reverse=True)
        if not scores:
            return None, -1.0
        score, best = scores[0]
        # 只有一个已存声纹时也必须有足够高的绝对分数，不能让“最像的人”变成默认人。
        second = scores[1][0] if len(scores) > 1 else 0.0
        return (best, score) if score >= th and score - second >= margin else (None, score)


def load_audio(path) -> np.ndarray:
    """读取任意音频/视频为 16k 单声道 float32（多声道直接混合）。"""
    import subprocess
    from pathlib import Path
    import soundfile as sf
    import soxr
    head = open(path, "rb").read(16)
    if b"#!SILK" in head:                       # 微信 / QQ 的 silk 语音
        import tempfile
        try:
            import pilk
        except ImportError:
            raise RuntimeError("这个版本还不能导入微信 / QQ 的语音文件（silk 格式）") from None
        with tempfile.TemporaryDirectory() as tmp:
            src = Path(tmp) / "in.silk"
            data = open(path, "rb").read()
            src.write_bytes(data[1:] if data[:1] == b"\x02" else data)   # 微信的文件头多一个 0x02
            pcm = Path(tmp) / "out.pcm"
            pilk.decode(str(src), str(pcm), pcm_rate=24000)
            x = np.frombuffer(pcm.read_bytes(), dtype=np.int16).astype(np.float32) / 32768
        return soxr.resample(x, 24000, SR).astype(np.float32)
    try:
        x, sr = sf.read(str(path), dtype="float32", always_2d=True)
        x = x.mean(axis=1)
        if sr != SR:
            x = soxr.resample(x, sr, SR)
        return x.astype(np.float32)
    except Exception:
        out = subprocess.run(
            ["ffmpeg", "-nostdin", "-loglevel", "error", "-i", str(path),
             "-ac", "1", "-ar", str(SR), "-f", "f32le", "-"],
            capture_output=True, check=True).stdout
        return np.frombuffer(out, dtype=np.float32).copy()

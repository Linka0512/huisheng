"""全局配置。"""
from pathlib import Path

import os  # noqa: E402
import threading

# 目录结构：
#   会声/            启动.bat、安装.bat、说明文档
#   会声/app/        程序（ROOT）
#   会声/data/       你的数据：会议、声纹、想法、日程、设置、模型……（DATA）
ROOT = Path(__file__).resolve().parent
BASE = ROOT.parent if ROOT.name == "app" else ROOT
DATA = Path(os.environ["HUISHENG_DATA"]) if os.environ.get("HUISHENG_DATA") else BASE / "data"   # 测试时可指定别的数据目录
DATA_ITEMS = ["recordings", "favorites", "voiceprints", "notes", "cookies", "models", "logs", "hotwords.txt",
              "settings.json", "calendar.json", "usage.jsonl", "crash.log"]


def _migrate():
    """旧版本把数据放在程序旁边：第一次启动新版本时挪进 data 文件夹（同一个盘里改名，瞬间完成，不复制不删除）。"""
    DATA.mkdir(parents=True, exist_ok=True)
    if os.environ.get("HUISHENG_DATA"):
        return {}
    moved = {}
    for name in DATA_ITEMS:
        dst = DATA / name
        for old in (BASE / name, ROOT / name):
            if old == dst or not old.exists() or dst.exists():
                continue
            try:
                old.rename(dst)
            except OSError:
                moved[name] = old             # 挪不动（被占用）：这次先继续用旧位置
            break
    return moved


_left = _migrate()


def data_path(name):
    return _left.get(name, DATA / name)


RECORDINGS_DIR = data_path("recordings")       # 每场会议一个子文件夹
FAVORITES_DIR = data_path("favorites")         # 收藏的会议：单独放，不参与清理
VOICEPRINT_DIR = data_path("voiceprints")      # 声纹库
HOTWORDS_FILE = data_path("hotwords.txt")      # 热词（人名、术语），提升识别率
MODEL_CACHE = data_path("models")              # 模型下载缓存
NOTES_DIR = data_path("notes")
COOKIE_DIR = data_path("cookies")
CALENDAR_FILE = data_path("calendar.json")
USAGE_FILE = data_path("usage.jsonl")
LOG_DIR = data_path("logs")
CRASH_LOG = data_path("crash.log")


def meeting_path(mid):
    """会议文件夹：收藏的在 favorites，其余在 recordings。"""
    f = FAVORITES_DIR / mid
    return f if f.is_dir() else RECORDINGS_DIR / mid


_vf = next((p for p in (BASE / "VERSION", ROOT / "VERSION") if p.exists()), None)
VERSION = _vf.read_text(encoding="utf-8").strip() if _vf else "dev"

SR = 16000                                # 统一采样率

# ---- 实时转写 ----
LIVE_ASR_MODEL = "iic/SenseVoiceSmall"    # 快速、支持中英日韩粤混说
VAD_MODEL = "fsmn-vad"
SPK_MODEL = "cam++"
PARTIAL_INTERVAL = 0.8                    # 说话过程中每隔多少秒刷新一次临时字幕
MAX_SEGMENT_SEC = 15.0                    # 单句最长时长，超过则强制断句
VAD_END_SILENCE_MS = 500                  # 停顿多久算一句话结束（越小越容易在换人处断开）
NEW_SPK_MIN_SEC = 2.0                     # 至少这么长的一句话，才可能被认成“新的说话人”
MERGE_TH = 0.60                           # 实时：两个说话人的声纹相似度超过它就合并成一个人
MIN_SPK_SEC = 1.0                         # 短于此时长的片段不单独判断说话人

# ---- 会后精校 ----
OFFLINE_ASR_MODEL = "paraformer-zh"       # Paraformer-large（支持热词）
PUNC_MODEL = "ct-punc"

# ---- 说话人匹配阈值（余弦相似度）----
ENROLLED_MATCH_TH = 0.62                  # 与声纹库中某人匹配的阈值（宁可不认，也不认错）
ENROLLED_MARGIN = 0.12                    # 最像的人要比第二像的人高出这么多，才算认出
LIVE_NAME_MIN_SEC = 2.0                   # 实时字幕里，至少这么长的一句话才拿去和声纹库比对
ONLINE_CLUSTER_TH = 0.50                  # 实时聚类：归为已有说话人的阈值
OFFLINE_CLUSTER_TH = 0.45                 # 精校聚类：两段声音相似度高于此值视为同一人

SETTINGS_FILE = data_path("settings.json")
LANGUAGES = {                             # 设置项 -> (实时 SenseVoice 语种, 精校用的模型)
    "zh": ("zh", "paraformer"),           # 中文（推荐）
    "mixed": ("auto", "paraformer"),      # 中英混合
    "en": ("en", "sensevoice"),
    "yue": ("yue", "sensevoice"),         # 粤语
    "ja": ("ja", "sensevoice"),           # 日语
    "ko": ("ko", "sensevoice"),           # 韩语
}
LANG_NAMES = {"zh": "中文", "mixed": "中英混合", "en": "英文", "yue": "粤语", "ja": "日语", "ko": "韩语"}
FOREIGN = {"en", "ja", "ko"}              # 这些语种的内容会翻译成中文


def load_settings():
    import json
    d = {"language": "zh", "providers": {}, "active_provider": "", "ai_auto": True, "ai_proofread": True, "ai_translate": True,
         "ai_key": ""}
    if SETTINGS_FILE.exists():
        try:
            d.update(json.loads(SETTINGS_FILE.read_text(encoding="utf-8")))
        except ValueError:
            pass
    if d["language"] not in LANGUAGES:
        d["language"] = "zh"
    return d


_settings_lock = threading.Lock()


def save_settings(**kw):
    import json
    with _settings_lock:
        d = load_settings()
        d.update(kw)
        tmp = SETTINGS_FILE.with_suffix(".tmp")
        tmp.write_text(json.dumps(d, ensure_ascii=False, indent=2), encoding="utf-8")
        tmp.replace(SETTINGS_FILE)
        return d


for d in (RECORDINGS_DIR, FAVORITES_DIR, VOICEPRINT_DIR, MODEL_CACHE, NOTES_DIR, COOKIE_DIR, LOG_DIR):
    d.mkdir(parents=True, exist_ok=True)

if not HOTWORDS_FILE.exists():
    HOTWORDS_FILE.write_text(
        "# 每行一个热词：参会人姓名、公司名、产品名、专业术语等\n", encoding="utf-8")

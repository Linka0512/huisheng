"""全局配置。"""
from pathlib import Path

ROOT = Path(__file__).resolve().parent
RECORDINGS_DIR = ROOT / "recordings"      # 每场会议一个子文件夹
VOICEPRINT_DIR = ROOT / "voiceprints"     # 声纹库
HOTWORDS_FILE = ROOT / "hotwords.txt"     # 热词（人名、术语），提升精校识别率
MODEL_CACHE = ROOT / "models"             # 模型下载缓存

VERSION = (ROOT / "VERSION").read_text(encoding="utf-8").strip() if (ROOT / "VERSION").exists() else "dev"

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

SETTINGS_FILE = ROOT / "settings.json"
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


def save_settings(**kw):
    import json
    d = load_settings()
    d.update(kw)
    SETTINGS_FILE.write_text(json.dumps(d, ensure_ascii=False, indent=2), encoding="utf-8")
    return d


for d in (RECORDINGS_DIR, VOICEPRINT_DIR, MODEL_CACHE):
    d.mkdir(parents=True, exist_ok=True)

if not HOTWORDS_FILE.exists():
    HOTWORDS_FILE.write_text(
        "# 每行一个热词：参会人姓名、公司名、产品名、专业术语等\n", encoding="utf-8")

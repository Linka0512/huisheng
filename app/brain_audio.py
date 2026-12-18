"""脑暴音频导入的独立识别进程，复用随手记的本地分段转写。"""
import json
import sys
from pathlib import Path


def transcribe(path, language):
    import models
    import notes
    from config import SR

    audio = models.load_audio(path)
    duration = len(audio) / SR
    if duration < 0.2:
        raise ValueError("音频太短或为空")
    segments = list(notes.transcribe_segments(audio, language))
    if not segments:
        raise ValueError("音频中没有识别到说话内容")
    return {"duration": duration, "segments": segments}


if __name__ == "__main__":
    try:
        result = transcribe(sys.argv[1], sys.argv[3])
    except Exception as exc:
        result = {"error": str(exc) or type(exc).__name__}
    Path(sys.argv[2]).write_text(json.dumps(result, ensure_ascii=False), encoding="utf-8")

"""Verify the APK's packaged model on a host CPU. This does not exercise Android JNI or UI."""
import difflib
import re
import subprocess
import tempfile
import zipfile
from pathlib import Path

import sherpa_onnx
import soundfile as sf

sentence = "大家好，今天我们讨论项目的进度和下周的计划。"
voices = subprocess.check_output(["say", "-v", "?"], text=True).splitlines()
with tempfile.TemporaryDirectory() as tmp:
    wav = Path(tmp) / "sample.wav"
    for row in voices:
        if "zh_CN" not in row and "zh_TW" not in row:
            continue
        wav.unlink(missing_ok=True)
        subprocess.run(["say", "-v", row.split()[0], "--file-format=WAVE", "--data-format=LEI16@16000",
                        "-o", str(wav), sentence], check=False)
        if wav.is_file() and sf.info(wav).duration > 1.5:
            break
    else:
        raise RuntimeError("缺少中文语音")
    samples, rate = sf.read(wav, dtype="float32")
    apk, = Path.cwd().glob("*.apk")
    with zipfile.ZipFile(apk) as archive:
        model = archive.extract("assets/model.int8.onnx", tmp)
        tokens = archive.extract("assets/tokens.txt", tmp)
    recognizer = sherpa_onnx.OfflineRecognizer.from_sense_voice(
        model, tokens, num_threads=2, language="auto", use_itn=True)
    stream = recognizer.create_stream()
    stream.accept_waveform(rate, samples)
    recognizer.decode_stream(stream)
    text = stream.result.text
    ratio = difflib.SequenceMatcher(None, re.sub(r"\W", "", sentence), re.sub(r"\W", "", text)).ratio()
    print(apk.name, text, f"相似度 {ratio:.2f}")
    if ratio < 0.7:
        raise RuntimeError("APK 模型识别结果与测试句相差过大")

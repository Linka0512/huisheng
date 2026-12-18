"""Verify the APK's packaged model on a host CPU. This does not exercise Android JNI or UI."""
import difflib
import re
import tempfile
import zipfile
from pathlib import Path

import sherpa_onnx
import soundfile as sf

sentence = "欢迎大家来体验达摩院推出的语音识别模型。"
with tempfile.TemporaryDirectory() as tmp:
    samples, rate = sf.read("sample.wav", dtype="float32")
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

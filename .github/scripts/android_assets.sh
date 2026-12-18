#!/bin/bash
set -euo pipefail
assets=android/src/main/assets
mkdir -p "$assets" android/libs
download() {
  curl -fsSL --retry 2 --connect-timeout 15 --max-time 600 "$1" -o "$2"
}
sherpa=https://github.com/k2-fsa/sherpa-onnx/releases/download
download "$sherpa/v1.13.2/sherpa-onnx-1.13.2.aar" android/libs/sherpa.aar
echo 'aa5505c0ec4f8bdaee5f214a64ba3012be64f2aecc022e82a64f33392b8dd245  android/libs/sherpa.aar' | sha256sum -c -

cd "$assets"
name=sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17
hf="https://huggingface.co/csukuangfj/$name/resolve/6a65851692da9706cbddfac66ea9b96ebb1dee21"
if ! (download "$hf/model.int8.onnx" model.int8.onnx && download "$hf/tokens.txt" tokens.txt); then
  archive="$(mktemp)"
  download "$sherpa/asr-models/$name.tar.bz2" "$archive"
  tar -xjf "$archive" --strip-components=1 "$name/model.int8.onnx" "$name/tokens.txt"
fi
echo 'c71f0ce00bec95b07744e116345e33d8cbbe08cef896382cf907bf4b51a2cd51  model.int8.onnx' | sha256sum -c -
test "$(wc -l < tokens.txt)" -gt 1000
download https://raw.githubusercontent.com/modelscope/FunASR/dcaf47aef68d58aeb5496e8a072955b4bbf907e7/MODEL_LICENSE FunASR-LICENSE.txt
download https://raw.githubusercontent.com/k2-fsa/sherpa-onnx/v1.13.2/LICENSE sherpa-onnx-LICENSE.txt
download https://raw.githubusercontent.com/microsoft/onnxruntime/main/LICENSE onnxruntime-LICENSE.txt

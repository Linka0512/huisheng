#!/bin/bash
# 会声 macOS（Apple 芯片）一键安装 / 更新：装 uv → Python 3.11 → 依赖 → ffmpeg
# 识别模型不在这里下载，第一次启动时自动下载到 data/models。
APP_DIR="$(cd "$(dirname "$0")" && pwd)" || exit 1
cd "${HUISHENG_RUNTIME:-$APP_DIR/..}" || exit 1
BASE="$(pwd)"

say_() { printf '\n\033[36m==> %s\033[0m\n' "$1"; }
fail() { printf '\n\033[31m[失败] %s\033[0m\n' "$1"; [ -t 0 ] && read -r -p "按回车关闭" _; exit 1; }

[ "$(uname -s)" = "Darwin" ] || fail "这个脚本只用于 macOS；Windows 请双击 安装.bat"
[ "$(uname -m)" = "arm64" ] || fail "macOS 版只支持 Apple 芯片（M1/M2/M3/M4…）的 Mac"

# 国内网络加速：Python 安装包、PyPI 走国内镜像；失败再回到官方源
PY_MIRROR="https://registry.npmmirror.com/-/binary/python-build-standalone"
PIP_MIRROR="https://pypi.tuna.tsinghua.edu.cn/simple"
PIP_OFFICIAL="https://pypi.org/simple"
export UV_LINK_MODE=copy

# 1. uv（Python 包管理器）
UV="$(command -v uv || true)"
[ -z "$UV" ] && [ -x "$HOME/.local/bin/uv" ] && UV="$HOME/.local/bin/uv"
if [ -z "$UV" ]; then
  say_ "安装 uv（Python 包管理器）"
  uv_script="$(mktemp)" || fail "无法创建临时文件"
  if ! curl -LsSf https://astral.sh/uv/install.sh -o "$uv_script" || ! sh "$uv_script"; then
    say_ "官方地址不通，改用清华镜像安装 uv"
    command -v python3 >/dev/null || fail "装不上 uv。请检查网络后重试。"
    python3 -m pip install --user -U uv -i "$PIP_MIRROR" || fail "装不上 uv。请检查网络后重试。"
    UV="$(python3 -c 'import site,os;print(os.path.join(site.USER_BASE,"bin","uv"))')"
  fi
  rm -f "$uv_script"
  [ -z "$UV" ] && UV="$HOME/.local/bin/uv"
  [ -x "$UV" ] || fail "uv 安装后找不到，请重新运行 安装.command"
fi

# 2. Python 3.11 虚拟环境
if [ ! -x ".venv/bin/python" ]; then
  say_ "创建 Python 3.11 环境"
  UV_PYTHON_INSTALL_MIRROR="$PY_MIRROR" "$UV" venv --python 3.11 .venv \
    || "$UV" venv --python 3.11 .venv || fail "创建 Python 环境失败"
fi
PY="$BASE/.venv/bin/python"

pipi() {   # 先走镜像，不行再走官方源
  "$UV" pip install --python "$PY" "$@" --index-url "$PIP_MIRROR" \
    || "$UV" pip install --python "$PY" "$@" --index-url "$PIP_OFFICIAL"
}

# 3. PyTorch（Mac 上用 CPU 版，Apple 芯片跑得动）
if [ "$("$PY" -c 'import torch,sys;sys.stdout.write(torch.__version__)' 2>/dev/null)" != "2.6.0" ]; then
  say_ "安装 PyTorch（约 100 MB）"
  pipi "torch==2.6.0" "torchaudio==2.6.0" || fail "PyTorch 安装失败，请检查网络后重新运行 安装.command"
fi

# 4. 其余依赖 + ffmpeg（导入音视频要用；用 pip 包自带的，不需要 Homebrew）
say_ "安装其余依赖"
pipi -r "$APP_DIR/requirements.txt" "imageio-ffmpeg==0.8.2" || fail "依赖安装失败，请检查网络后重新运行 安装.command"
FF="$("$PY" -c 'import imageio_ffmpeg;print(imageio_ffmpeg.get_ffmpeg_exe())' 2>/dev/null)"
[ -x "$FF" ] && ln -sf "$FF" .venv/bin/ffmpeg || fail "ffmpeg 安装失败"

# DMG 版的程序包只读，运行环境安装在用户目录。
if [ -n "${HUISHENG_RUNTIME:-}" ]; then
  exit 0
fi

# 5. 下载来的文件带“隔离”标记，会被系统拦住；去掉本文件夹里的标记
xattr -dr com.apple.quarantine "$BASE" 2>/dev/null || true

osacompile -o "$BASE/会声.app" "$BASE/app/launch.applescript" || fail "无法创建会声.app，请重新运行安装程序。"
say_ "安装完成。双击「会声.app」打开；第一次启动会自动下载识别模型（约 2–3 GB）。"
say_ "第一次录音时 macOS 会问要不要允许使用麦克风，选「允许」。"
[ -t 0 ] && read -r -p "按回车关闭" _
exit 0

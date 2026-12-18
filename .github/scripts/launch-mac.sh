#!/bin/bash
set -eu
root="$(cd "$(dirname "$0")/huisheng" && pwd)"
export HUISHENG_RUNTIME="$HOME/Library/Application Support/Huisheng"
export HUISHENG_DATA="$HUISHENG_RUNTIME/data"
export PATH="$HUISHENG_RUNTIME/.venv/bin:$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
export PYTHONDONTWRITEBYTECODE=1
export LANG=en_US.UTF-8
mkdir -p "$HUISHENG_DATA/logs"
cd "$HUISHENG_RUNTIME"
exec >>data/logs/app.log 2>&1
failed() {
  osascript -e 'display alert "会声启动失败" message "请检查网络后重试。日志位于 ~/Library/Application Support/Huisheng/data/logs/app.log"'
}
trap failed ERR

if ! cmp -s "$root/VERSION" installed-version || [ ! -x .venv/bin/python ]; then
  osascript -e 'display dialog "首次启动或更新需要联网安装运行环境，可能需要几分钟。完成后会声会自动打开。" buttons {"取消", "继续"} default button "继续" cancel button "取消" with title "会声"' || exit 0
  /bin/bash "$root/app/install.sh"
  cp "$root/VERSION" installed-version
fi
.venv/bin/python "$root/app/main.py"

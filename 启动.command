#!/bin/bash
# 会声 macOS 启动：双击打开。第一次请先双击 安装.command
cd "$(dirname "$0")" || exit 1
if [ ! -x ".venv/bin/python" ]; then
  echo "还没安装。请先双击「安装.command」。"
  read -r -p "按回车关闭" _
  exit 1
fi
export PATH="$(pwd)/.venv/bin:$PATH"     # 让程序找得到自带的 ffmpeg
mkdir -p data/logs
nohup .venv/bin/python app/main.py >> data/logs/app.log 2>&1 &
echo "会声正在启动，窗口稍后出现。这个终端窗口可以关掉。"
sleep 2
osascript -e 'tell application "Terminal" to close (every window whose name contains "启动.command")' >/dev/null 2>&1 &
exit 0

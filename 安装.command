#!/bin/bash
# 会声 macOS 安装 / 更新：双击运行
cd "$(dirname "$0")" || exit 1
exec /bin/bash app/install.sh


---
### 下载哪个

| 设备 | 下载 |
|---|---|
| Windows 10 / 11 | **`huisheng-{V}-windows-setup.exe`**（安装程序，推荐） |
| Mac（Apple 芯片） | **`huisheng-{V}-macos-arm64.dmg`** |
| Mac 原目录升级 | `huisheng-{V}-macos-arm64.zip` |
| Android 8.0 及以上（ARM64） | **`huisheng-{V}-android-arm64-preview.apk`**（预览版） |
| Windows 免安装版 | `huisheng-{V}-windows.zip`（解压后双击 `安装.bat`） |

**Windows**：双击安装程序，一路「下一步」。安装时会联网装运行环境（第一次 10–30 分钟，会弹出一个窗口显示进度），装完桌面上有「会声」图标。
第一次打开会自动下载识别模型（约 3 GB）。Windows 可能提示“已保护你的电脑”，点「更多信息 → 仍要运行」。

**Mac** 打开 DMG，把「会声」拖进「应用程序」。首次启动需联网安装运行环境和模型。应用使用本地签名，未经 Apple 公证，系统可能阻止打开。DMG 版把数据保存在 `~/Library/Application Support/Huisheng/data`。如需沿用旧版数据，请继续使用 ZIP 版在原目录升级。
Mac 版暂时没有录屏会议和全局快捷键；要录线上会议里对方的声音，需要先装免费的虚拟声卡 BlackHole。

**Android** 安装后允许使用麦克风，录音时请保持前台。离开前台会停止录音。包内含 FunAudioLLM / FunASR 的 SenseVoiceSmall 量化模型，使用 sherpa-onnx 在本机转写。暂不支持桌面版的说话人区分、AI 纪要与同步。临时签名的预览包无法跨构建覆盖安装，卸载会清除所有本地录音和文字稿，请先导出。

**更新** Windows 直接运行新版安装程序，Mac DMG 版替换「应用程序」中的会声，ZIP 版在原目录覆盖后重新运行安装脚本。

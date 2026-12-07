# 会声 一键安装 / 更新：装 uv → Python 3.11 → 依赖（自动选显卡版或 CPU 版）→ ffmpeg
# 识别模型不在这里下载，第一次启动时自动下载到 data\models 文件夹。
# 用退出码判断成败；PowerShell 5.1 会把原生程序的 stderr 当成错误，所以不能用 Stop
$ErrorActionPreference = "Continue"
# 本脚本在 app 文件夹里；环境（.venv）装在上一层，也就是会声的根目录
Set-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

function Say($m) { Write-Host "`n==> $m" -ForegroundColor Cyan }
function Fail($m) { Write-Host "`n[失败] $m" -ForegroundColor Red; Read-Host "按回车关闭"; exit 1 }

# 国内网络加速：Python 安装包、PyPI 走国内镜像；失败再回到官方源
$PyMirror = "https://registry.npmmirror.com/-/binary/python-build-standalone"
$PipMirror = "https://pypi.tuna.tsinghua.edu.cn/simple"
$PipOfficial = "https://pypi.org/simple"
$env:UV_LINK_MODE = "copy"

# 1. uv（Python 包管理器）
$uv = (Get-Command uv -ErrorAction SilentlyContinue).Source
if (-not $uv) {
    $local = Join-Path $env:USERPROFILE ".local\bin\uv.exe"
    if (Test-Path $local) { $uv = $local }
}
if (-not $uv) {
    Say "安装 uv（Python 包管理器）"
    try {
        Invoke-RestMethod https://astral.sh/uv/install.ps1 | Invoke-Expression
    } catch {
        Say "官方地址不通，改用清华镜像安装 uv"
        $py = (Get-Command python -ErrorAction SilentlyContinue).Source
        if (-not $py) { Fail "装不上 uv。请检查网络后重试，或先安装 Python 3.11+ 再运行。" }
        & $py -m pip install -U uv -i $PipMirror
    }
    $uv = Join-Path $env:USERPROFILE ".local\bin\uv.exe"
    if (-not (Test-Path $uv)) { $uv = (Get-Command uv -ErrorAction SilentlyContinue).Source }
    if (-not $uv) { Fail "uv 安装后找不到，请关闭窗口重新运行 安装.bat" }
}

# 2. Python 3.11 虚拟环境
if (-not (Test-Path ".venv\Scripts\python.exe")) {
    Say "创建 Python 3.11 环境"
    $env:UV_PYTHON_INSTALL_MIRROR = $PyMirror
    & $uv venv --python 3.11 .venv
    if ($LASTEXITCODE -ne 0) {
        Remove-Item Env:UV_PYTHON_INSTALL_MIRROR
        & $uv venv --python 3.11 .venv
        if ($LASTEXITCODE -ne 0) { Fail "创建 Python 环境失败" }
    }
}
$py = (Resolve-Path ".venv\Scripts\python.exe").Path

# 3. PyTorch：有 NVIDIA 显卡装 CUDA 版，否则 CPU 版
$gpu = $false
try { & nvidia-smi -L *> $null; if ($LASTEXITCODE -eq 0) { $gpu = $true } } catch {}
$torchIndex = if ($gpu) { "https://download.pytorch.org/whl/cu124" } else { "https://download.pytorch.org/whl/cpu" }
$have = & $py -c "import torch,sys;sys.stdout.write(torch.__version__)" 2>&1 | Out-String
$have = $have.Trim()
$want = if ($gpu) { "2.6.0+cu124" } else { "2.6.0+cpu" }
if ($have -ne $want) {
    if ($gpu) { Say "检测到 NVIDIA 显卡，安装显卡版 PyTorch（约 2.5 GB，请耐心等）" }
    else { Say "没有检测到 NVIDIA 显卡，安装 CPU 版 PyTorch（识别会慢一些）" }
    & $uv pip install --python $py "torch==$want" "torchaudio==$want" --index-url $torchIndex
    if ($LASTEXITCODE -ne 0) { Fail "PyTorch 安装失败，请检查网络后重新运行 安装.bat（已下载的部分不会重复下载）" }
}

# 4. 其余依赖
Say "安装其余依赖"
& $uv pip install --python $py -r app/requirements.txt --index-url $PipMirror
if ($LASTEXITCODE -ne 0) {
    Say "镜像失败，改用官方源"
    & $uv pip install --python $py -r app/requirements.txt --index-url $PipOfficial
    if ($LASTEXITCODE -ne 0) { Fail "依赖安装失败，请检查网络后重新运行 安装.bat" }
}

# 5. ffmpeg（导入音视频、录屏要用）
if (-not (Get-Command ffmpeg -ErrorAction SilentlyContinue)) {
    Say "安装 ffmpeg"
    $ok = $false
    $winget = (Get-Command winget -ErrorAction SilentlyContinue).Source
    if (-not $winget) { $w = Join-Path $env:LOCALAPPDATA "Microsoft\WindowsApps\winget.exe"; if (Test-Path $w) { $winget = $w } }
    if ($winget) {
        & $winget install --id Gyan.FFmpeg -e --accept-source-agreements --accept-package-agreements
        $ok = ($LASTEXITCODE -eq 0)
    }
    if (-not $ok) {
        Write-Host "没能自动安装 ffmpeg。录音和实时字幕不受影响；导入音视频文件、录屏需要它。" -ForegroundColor Yellow
        Write-Host "可以从 https://www.gyan.dev/ffmpeg/builds/ 下载，把 bin 文件夹加到系统 PATH。" -ForegroundColor Yellow
    }
}

Say "安装完成。双击「启动.bat」打开会声；第一次启动会自动下载识别模型（约 2–3 GB）。"
Read-Host "按回车关闭"

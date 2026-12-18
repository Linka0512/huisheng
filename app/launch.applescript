on run
    set bundlePath to POSIX path of (path to me)
    set commandText to "cd " & quoted form of (bundlePath & "/..") & " && export PATH=\"$PWD/.venv/bin:$PATH\" && mkdir -p data/logs && .venv/bin/python app/main.py </dev/null >>data/logs/app.log 2>&1 &"
    do shell script "(" & commandText & ") </dev/null >/dev/null 2>&1"
end run

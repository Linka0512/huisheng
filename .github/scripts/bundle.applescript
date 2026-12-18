on run
    set launcher to POSIX path of (path to resource "launch-mac.sh")
    do shell script "/bin/bash " & quoted form of launcher & " </dev/null >/dev/null 2>&1 &"
end run

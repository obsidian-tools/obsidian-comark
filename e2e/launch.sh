#!/bin/sh
# Launch an isolated Obsidian (separate user-data dir, so the user's own Obsidian is untouched)
# with the test vault and a CDP port.
cd "$(dirname "$0")/.."
V="$PWD/test-vault"
D=/tmp/comark-obs
mkdir -p "$D"
python3 - "$V" "$D" <<'PY'
import json, sys, time
json.dump({"vaults": {"comarktest0001": {"path": sys.argv[1], "ts": int(time.time() * 1000), "open": True}}, "updateDisabled": True}, open(sys.argv[2] + "/obsidian.json", "w"))
PY
nohup /Applications/Obsidian.app/Contents/MacOS/Obsidian --user-data-dir="$D" --remote-debugging-port=9333 \
  --disable-backgrounding-occluded-windows --disable-renderer-backgrounding --disable-background-timer-throttling \
  > /tmp/comark-obs.log 2>&1 &
echo $! > /tmp/comark-obs.pid
for i in $(seq 1 30); do curl -s http://127.0.0.1:9333/json >/dev/null 2>&1 && break; sleep 0.5; done
sleep 3

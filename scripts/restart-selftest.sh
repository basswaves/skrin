#!/usr/bin/env bash
# Does "Restart Skrin", after an update on Linux, close Skrin as it always
# closes, and start one new Skrin? In the real app, with a film playing, in a
# headless Sway: no window on any screen, no sound.
#
#   scripts/restart-selftest.sh <library.db> <video> [exe]
#
# Passes when the first session says "Skrin closed" after the press, which it
# says last, with the player shut down and the screen given back, and exactly
# one more Skrin starts. Works in a folder of its own, on a copy of the library.
#
# Needs: sway, python3.
set -u

library="$(realpath "$1")"; video="$(realpath "$2")"
root="$(cd "$(dirname "$0")/.." && pwd)"
exe="$(realpath "${3:-$root/src-tauri/target/release/skrin}")"
dir="$(mktemp -d -t skrin-restart-XXXXXX)"
mkdir -p "$dir/data"
cp "$library" "$dir/data/library.db"

python3 - "$dir" "$video" <<'PY'
import json, sys
folder, video = sys.argv[1:]
json.dump({"path": video, "fileId": None, "titleId": None, "seconds": 40, "openAfter": 3, "actions": [
    {"at": 1.5, "do": "mpv", "args": ["set", "ao", "null"]},
    {"at": 8, "do": "call", "fn": "restartAfterUpdate"}]}, open(folder + "/plan.json", "w"))
# What the new Skrin finds: a plan that only opens and ends.
json.dump({"path": video, "fileId": None, "titleId": None, "seconds": 6, "openAfter": 60, "actions": []},
          open(folder + "/second.json", "w"))
PY

cat > "$dir/inner.sh" <<INNER
export KINEMA_SELFTEST="$dir/plan.json" GDK_BACKEND=wayland
"$exe" > "$dir/stdout.log" 2>&1 &
sleep 6
cp "$dir/second.json" "$dir/plan.json"
wait
for i in \$(seq 60); do sleep 0.5; [ -f "$dir/report.json" ] && break; done
sleep 2
swaymsg exit
INNER
cat > "$dir/sway.conf" <<SWAY
output HEADLESS-1 resolution 1600x900
exec "bash $dir/inner.sh"
SWAY

[ -d /usr/lib/wsl/lib ] && export GALLIUM_DRIVER="${GALLIUM_DRIVER:-d3d12}"
unset DISPLAY WAYLAND_DISPLAY
XDG_CURRENT_DESKTOP=sway WLR_BACKENDS=headless WLR_RENDERER=pixman WLR_LIBINPUT_NO_DEVICES=1 \
  timeout -k 5 60 dbus-run-session -- sway --unsupported-gpu -c "$dir/sway.conf" > "$dir/compositor.log" 2>&1

python3 - "$dir" <<'PY'
import pathlib, re, sys
logs = sorted((pathlib.Path(sys.argv[1]) / "data" / "logs").glob("app*.log"), key=lambda p: p.stat().st_mtime)
said = [p.read_text(errors="replace") for p in logs]
first = [t for t in said if "restarting into the new version" in t]
if len(first) != 1:
    sys.exit(f"FAIL: {len(first)} sessions asked for a restart (logs in {sys.argv[1]})")
after = first[0].split("restarting into the new version", 1)[1]
print("after the press, the old session wrote:", *(l for l in after.splitlines() if l.strip()), sep="\n  ")
wrong = []
if "--- Skrin closed ---" not in after:
    wrong.append("the old session did not close as Skrin does")
if len(said) != 2:
    wrong.append(f"{len(said) - 1} new sessions instead of one")
if "the weekly safety copy" in after:
    wrong.append("the weekly copy held the restart up")
print("FAIL: " + "; ".join(wrong) if wrong else "PASS", f"({sys.argv[1]})")
sys.exit(bool(wrong))
PY

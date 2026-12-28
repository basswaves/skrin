#!/usr/bin/env bash
# The kit, one command per job, from Windows' Git Bash or from WSL (Windows goes
# through WSL by itself). A few plain lines each; nothing needs a script of its own.
#
#   android-bench.sh status                   what is on it: version, debug or release,
#                                             library, screen timeout, what is in front
#   android-bench.sh ready [ABI]              build only if the sources changed, install
#                                             only if the device has another APK. Slow when
#                                             it builds: run it in the background. Builds in
#                                             ~/kinema-android, never in ~/kinema
#   android-bench.sh lib prepare|clean|show|query   test clips in the library, scanned; `lib
#                                             prepare names 8000` for a big one; clean takes
#                                             out only what the kit put there. `lib prepare big`
#                                             (emulator) puts a whole made-up library there in
#                                             place of its own: 139 films, 3,523 episodes,
#                                             matched, with pictures, on three folders
#   android-bench.sh play [--keys] [NAME]     a film through the real player; says whether
#                                             a picture really shows, and where the photo is
#   android-bench.sh picture [NAME]           the same question for what is on screen now
#   android-bench.sh screen show|off|on|timeout MS|restore    the old value is kept once and
#                                             put back by `restore`, by the end of a check,
#                                             and by itself after 30 minutes
#   android-bench.sh start|stop [tv|tv2|tv12|tv9]  an emulator; tv2 is a second TV 16 for when
#                                             another session has tv. Never touches a device.
#                                             BENCH_RAM=2048 before it: a TV with 2 GB.
#                                             BENCH_GPU=swangle: another way of drawing (the
#                                             emulator's -gpu), for when it dies in a film.
#                                             One already running that has grown 4 GB past its
#                                             TV's own memory is restarted first, by `start` and
#                                             by every `check`, unless something is using it
#                                             (BENCH_MEMORY_MAX=<MB>: another limit). `status`
#                                             says what it holds
#   android-bench.sh check NAME               a whole check in one call, with its build:
#                                             play subtitles sublift keepon resume seeks walk scan webview
#                                             start [N] (N cold starts, timed; 5)
#                                             blankstart (unpainted page, restart by remote; emulator only)
#                                             loststart (each message the start waits for lost once)
#                                             lostfilm (each message a film's start waits for lost once)
#                                             hungstart (one lost for good: words, then Restart Skrin; emulator only)
#                                             reconfig (screen density and text size change mid-film)
#                                             broken (a film cut short, and one damaged in the middle)
#                                             netdrop (a network drive gone 15 s mid-film; needs `share`)
#                                             slowstart (Android's main thread held 14 s at start, #86;
#                                             not on tv9, whose old WebView never shows Home)
#                                             deaddrive (a start while the drives do not answer; Android 14+)
#                                             or `all`, or `nightly`: what GitHub runs every
#                                             night (.github/workflows/nightly.yml)
#   android-bench.sh measure ...              scripts/android-measure.sh on the chosen target
#   android-bench.sh page eval 'JS' | keys ArrowDown Enter | walk    the page of a debug build
#
# Flags, before the command:
#   (none)        an emulator, never a real device
#   --tv tv2      that emulator
#   --device      the real device named in $ANDROID_HOME/bench/device.conf (address=...,
#                 library=<its library folder>), kept outside the repository. Reading only:
#                 anything that changes what its screen shows is refused without
#   --tv-free     the owner of that TV has said it is free. Say so and ask first.
#   --wipe        `ready` may uninstall to swap debug and release. Erases its library.
#   --no-build    `check` uses what is installed
# A key for matching in a test build: put a TMDB key in ~/.kinema-tmdb-key in WSL (never in
# the repository); `ready` builds it in, as a release has one, and rebuilds when it changes.
#
# The rest, one step at a time:
#
# The Android test bench: Google's Android TV emulator, run with no window, and
# the commands to drive it. Nothing appears on any screen and no real keyboard
# or mouse is used — every key press and click is made inside Android by adb —
# so the person at the computer can carry on while it runs.
#
#   scripts/android-bench.sh setup [TV...]    install the SDK pieces below, make the TVs
#                                             (tv and tv9 unless named)
#   scripts/android-bench.sh start [tv|tv2|tv12|tv9]   boot a TV (default tv) and wait for it
#   scripts/android-bench.sh stop [tv|tv2|tv12|tv9]
#   scripts/android-bench.sh build [x86_64|aarch64|armv7]   Kinema's debug APK (default
#                                             x86_64, the emulator's; aarch64 for phones and
#                                             most boxes; armv7 for a box whose Android is
#                                             32-bit — `getprop ro.product.cpu.abilist`)
#   scripts/android-bench.sh launch [--fresh] install the last build and start Kinema;
#                                             --fresh forgets its library and settings first
#   scripts/android-bench.sh selftest DIR [SHOTS]   a self-test plan (src/selftest.ts) on
#                                             the installed build: DIR/plan.json and anything
#                                             beside it go to Kinema's private selftest/
#                                             folder (/data/data/com.kinema.app/selftest, the
#                                             paths a plan names); report.json, app.log and
#                                             photos at SHOTS seconds (default 6,14) come back
#                                             into DIR
#   scripts/android-bench.sh mcp [PORT]        the installed build as an interactive self-test,
#                                             its WebView forwarded to PORT (default 9223) for
#                                             the Kinema MCP: kinema_app attach, then kinema_run
# What Kinema costs a device, read from the side: `measure ...` (scripts/android-measure.sh).
#   scripts/android-bench.sh leak DIR [EVERY]   `selftest DIR`, and every EVERY seconds
#                                             (default 20) while it runs, a row in
#                                             DIR/meminfo.csv: the app's memory from `dumpsys
#                                             meminfo` (Java and native heap, graphics, total
#                                             PSS, views, WebViews) and, for the app and for
#                                             the WebView's renderer, resident memory, threads
#                                             and open files. A plan's `leak` samples (src/
#                                             selftest.ts) and this file graph the same run
#   scripts/android-bench.sh info             Android version, screen, WebView
#   scripts/android-bench.sh key UP DOWN OK BACK HOME ...   the remote's buttons
#   scripts/android-bench.sh text 'words'     typing, as a keyboard would
#   scripts/android-bench.sh click X Y        a mouse click at a screen pixel
#   scripts/android-bench.sh scroll X Y DY    the mouse wheel (DY < 0 is down;
#                                             Android 9's `input` has no wheel)
#   scripts/android-bench.sh tap X Y          a touch
#   scripts/android-bench.sh shot FILE.png    a photo of the TV's screen
#   scripts/android-bench.sh install FILE.apk
#   scripts/android-bench.sh log [FILE]       the system log so far (logcat)
#   scripts/android-bench.sh adb ARGS...      anything else, on the chosen device
#   scripts/android-bench.sh share [VIDEO...] a network share on this computer, for
#                                             Kinema's share tests and the emulator
#                                             (Samba; asks for sudo), with these videos
#
# The TVs: `tv` is Android TV 16 (API 36, x86_64), the current system;
# `tv9` is Android TV 9 (API 28, x86), the oldest Kinema aims at — what many
# operator boxes still run. tv9's own WebView is Chrome 66, far older than the
# interface's build target (Vite's default, Chrome 107): a real box updates
# its WebView through Google Play, this image cannot. `tv12` is Android TV 12
# (API 31, x86), for what changed in between.
#
# A real device — a phone or a box with network debugging on, paired with
# `adb pair` / `adb connect` — is driven by the same commands: set
# KINEMA_ANDROID_SERIAL to its address (`adb devices` lists it). The emulator
# commands (start, stop) ignore it. Anything that changes its screen then needs --tv-free.
#
# Needs: a JDK 17 (openjdk-17-jdk-headless), unzip, and /dev/kvm usable by this
# account (the `kvm` group). Android's command-line tools unpacked into
# $ANDROID_HOME/cmdline-tools/latest (default ~/Android), from
# https://developer.android.com/studio#command-line-tools-only. `setup` then
# asks you to accept Google's SDK licences before it downloads anything.
set -eu

# On Windows: everything runs in WSL. By the script file, with no quoting through
# PowerShell, which broke every long command tried that way.
case "$(uname -s)" in MINGW*|MSYS*|CYGWIN*)
  here="$(cd "$(dirname "$0")" && pwd -W)"
  drive="${here%%:*}"
  wsl_script="/mnt/$(printf %s "$drive" | tr 'A-Z' 'a-z')${here#*:}/android-bench.sh"
  export MSYS_NO_PATHCONV=1
  # wsl.exe hands over only the variables named here.
  export WSLENV="${WSLENV:+$WSLENV:}BENCH_RAM:BENCH_MEMORY_MAX:BENCH_GPU"
  to_wsl() { wsl.exe -d Ubuntu-24.04 -e bash "$wsl_script" "$@"; }
  # Through wsl.ps1, into a copy of its own: ~/kinema is what `wsl.ps1 'npm run verify'`
  # runs from, and overwriting it mid-run took a file out from under another session.
  in_mirror() {
    q=""; for a in "$@"; do q="$q $(printf %q "$a")"; done
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$here/wsl.ps1" -Mirror kinema-android "bash scripts/android-bench.sh$q"
  }
  flags=(); no_build=0; on_device=0; args=("$@")
  while [ ${#args[@]} -gt 0 ]; do
    case "${args[0]}" in
      --tv) flags+=(--tv "${args[1]}"); args=("${args[@]:2}"); continue ;;
      --no-build) no_build=1 ;;
      --device) on_device=1; flags+=("${args[0]}") ;;
      --*) flags+=("${args[0]}") ;;
      *) break ;;
    esac
    args=("${args[@]:1}")
  done
  case "${args[0]:-}" in
    # `build` too: packing whatever the mirror last held gave three "versions" that were one.
    ready|build) in_mirror "$@"; exit $? ;;
    check)
      if [ "$no_build" = 0 ]; then
        [ "$on_device" = 1 ] || to_wsl "${flags[@]}" start >/dev/null || exit $?
        in_mirror "${flags[@]}" ready || exit $?
      fi
      to_wsl "${flags[@]}" --no-build "${args[@]}"; exit $? ;;
    *) to_wsl "$@"; exit $? ;;
  esac ;;
esac

ON_DEVICE=0; TV_FREE=0; WIPE=0; NO_BUILD=0; TV_CHOICE=""
while [ $# -gt 0 ]; do
  case "$1" in
    --device) ON_DEVICE=1 ;;
    --tv-free) TV_FREE=1 ;;
    --wipe) WIPE=1 ;;
    --no-build) NO_BUILD=1 ;;
    --tv) TV_CHOICE="$2"; shift ;;
    --*) echo "android-bench: unknown flag $1" >&2; exit 1 ;;
    *) break ;;
  esac
  shift
done

export ANDROID_HOME="${ANDROID_HOME:-$HOME/Android}"
export ANDROID_SDK_ROOT="$ANDROID_HOME"
export JAVA_HOME="${JAVA_HOME:-/usr/lib/jvm/java-17-openjdk-amd64}"
# What `build` makes and `launch` installs.
scripts_dir="$(cd "$(dirname "$0")" && pwd)"
# Run from Windows' checkout the build is in the kit's WSL copy; a checkout under /mnt
# cannot hold one.
case "$scripts_dir" in /mnt/*) build_root="$HOME/kinema-android" ;; *) build_root="$(dirname "$scripts_dir")" ;; esac
apk_dir="$build_root/src-tauri/gen/android/app/build/outputs/apk/universal/debug"
# Where avdmanager puts the TVs (it does not follow ANDROID_AVD_HOME into a
# folder that does not exist yet, so the default stays).
avd_home="${ANDROID_AVD_HOME:-$HOME/.android/avd}"
state="$ANDROID_HOME/bench"

# Pinned, so every run of the bench tests the same systems. CI builds with
# the same NDK (NDK_VERSION in .github/workflows/ci.yml).
NDK='ndk;28.2.13676358'
PLATFORM='platforms;android-36'
BUILD_TOOLS='build-tools;36.0.0'
TV_IMAGE='system-images;android-36;android-tv;x86_64'
TV9_IMAGE='system-images;android-28;android-tv;x86'
TV12_IMAGE='system-images;android-31;android-tv;x86'
export NDK_HOME="${NDK_HOME:-$ANDROID_HOME/ndk/${NDK#ndk;}}"

sdkmanager="$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager"
avdmanager="$ANDROID_HOME/cmdline-tools/latest/bin/avdmanager"
adb_bin="$ANDROID_HOME/platform-tools/adb"
emulator_bin="$ANDROID_HOME/emulator/emulator"

die() { echo "android-bench: $*" >&2; exit 1; }

# Each TV has its own console port, so both can run at once; adb names an
# emulator after its port.
port_of() { case "${1:-tv}" in tv) echo 5580 ;; tv9) echo 5582 ;; tv2) echo 5584 ;; tv12) echo 5586 ;; *) die "no TV called '$1' (tv, tv2, tv9 or tv12)" ;; esac; }
avd_of() { case "${1:-tv}" in tv) echo kinema-tv ;; tv9) echo kinema-tv9 ;; tv2) echo kinema-tv2 ;; tv12) echo kinema-tv12 ;; esac; }
image_of() { case "${1:-tv}" in tv|tv2) echo "$TV_IMAGE" ;; tv9) echo "$TV9_IMAGE" ;; tv12) echo "$TV12_IMAGE" ;; esac; }

serial() {
  if [ -n "${KINEMA_ANDROID_SERIAL:-}" ]; then echo "$KINEMA_ANDROID_SERIAL"; return; fi
  if [ -n "$TV_CHOICE" ]; then echo "emulator-$(port_of "$TV_CHOICE")"; return; fi
  # The one bench TV that is running, tv first. A busy emulator can drop out
  # of adb's sight for a few seconds ("offline"), so it gets ten.
  for _ in $(seq 1 10); do
    for t in tv tv2 tv9 tv12; do
      s="emulator-$(port_of $t)"
      if "$adb_bin" -s "$s" get-state >/dev/null 2>&1; then echo "$s"; return; fi
    done
    sleep 1
  done
  die "no TV is running (scripts/android-bench.sh start) and KINEMA_ANDROID_SERIAL is not set"
}
# In a check every call has a time limit: a TV or a page that stops answering held one for
# an hour, without a word. What ran into it is said and kept in limits.log, because many
# callers throw the error text away.
adb_dev() {
  local code=0
  ${adb_limit:+timeout --foreground "$adb_limit"} "$adb_bin" -s "$(serial)" "$@" || code=$?
  [ -z "${adb_limit:-}" ] || [ "$code" != 124 ] || limit_told "adb $*"
  return "$code"
}
limit_told() { echo "$(date +%T) no answer in time: $(printf %s "$*" | tr '\n' ' ' | head -c 200)" | tee -a "$state/limits.log" >&2; }

make_avd() {
  local t="$1" name image
  name="$(avd_of "$t")"; image="$(image_of "$t")"
  [ -f "$avd_home/$name.ini" ] && return 0
  # It prints "Could not load devices from …/devices.xml" for TV images; that
  # is about the image's own list, and the stock tv_1080p is used instead.
  echo no | "$avdmanager" create avd --name "$name" --package "$image" --device tv_1080p >/dev/null 2>&1 || true
  [ -f "$avd_home/$name.avd/config.ini" ] || die "avdmanager did not make $name"
  # A 1080p TV with enough memory for a WebView and a player; no camera, no
  # sensors — a TV box has neither.
  cat >> "$avd_home/$name.avd/config.ini" <<CONFIG
hw.ramSize=4096
disk.dataPartition.size=8G
hw.keyboard=yes
hw.dPad=yes
hw.camera.back=none
hw.camera.front=none
CONFIG
  echo "made $name ($image)"
}

# ---- starting, stopping, and the emulator's own memory

launch_tv() { # TV [MB of memory for the TV]
  local t="$1" ram="${2:-${BENCH_RAM:-}}"
  # No window, no sound card, software drawing (works everywhere, WSL
  # included); a fresh start each time, so one run cannot leave state for
  # the next. A session of its own (setsid), or it is stopped with the
  # shell that started it — under `wsl.exe`, as soon as the command ends.
  setsid nohup "$emulator_bin" -avd "$(avd_of "$t")" -port "$(port_of "$t")" \
    -no-window -no-audio -no-boot-anim -no-snapshot -gpu "${BENCH_GPU:-swiftshader_indirect}" \
    ${ram:+-memory "$ram"} \
    < /dev/null > "$state/$t.log" 2>&1 &
  echo $! > "$state/$t.pid"
}

wait_booted() { # TV
  local t="$1" s
  s="emulator-$(port_of "$t")"
  "$adb_bin" -s "$s" wait-for-device
  for _ in $(seq 1 240); do
    [ "$("$adb_bin" -s "$s" shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = 1 ] && break
    sleep 1
  done
  [ "$("$adb_bin" -s "$s" shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = 1 ] \
    || die "$t did not finish booting in 4 minutes; see $state/$t.log"
  # Screen always on, so a photo is never of a sleeping TV.
  "$adb_bin" -s "$s" shell svc power stayon true
}

stop_tv() { # TV
  local t="$1" pid
  pid="$(tv_pid "$t")"
  [ -n "$pid" ] || pid="$(cat "$state/$t.pid" 2>/dev/null || true)"
  "$adb_bin" -s "emulator-$(port_of "$t")" emu kill >/dev/null 2>&1 || true
  if [ -n "$pid" ]; then
    for _ in $(seq 1 40); do kill -0 "$pid" 2>/dev/null || break; sleep 0.5; done
    kill "$pid" 2>/dev/null || true
    # Its port and its disk are free only once it is really gone.
    for _ in $(seq 1 20); do kill -0 "$pid" 2>/dev/null || break; sleep 0.5; done
  fi
  rm -f "$state/$t.pid"
}

tv_pid() { pgrep -f "^[^ ]*qemu-system[^ ]* .*-port $(port_of "$1")( |\$)" | head -1; }

# What the emulator holds of this computer's memory, swapped out included, in MB.
tv_memory() { # PID
  awk '/^(VmRSS|VmSwap):/ { k += $2 } END { print int(k / 1024) }' "/proc/$1/status" 2>/dev/null || true
}

# The memory it was started with, if it was told (BENCH_RAM), in MB.
tv_ram_told() { tr '\0' ' ' < "/proc/$1/cmdline" 2>/dev/null | sed -n 's/.* -memory \([0-9]*\).*/\1/p'; }

tv_memory_max() { # TV PID
  local ram
  if [ -n "${BENCH_MEMORY_MAX:-}" ]; then echo "$BENCH_MEMORY_MAX"; return; fi
  ram="$(tv_ram_told "$2")"
  [ -n "$ram" ] || ram="$(sed -n 's/^hw.ramSize=\([0-9]*\).*/\1/p' "$avd_home/$(avd_of "$1").avd/config.ini" | tail -1)"
  echo $(( ${ram:-4096} + 4096 ))
}

# Who else is on this TV: another kit command, or a debugger (the Kinema MCP) on a port
# forwarded to it. Says who, or nothing.
tv_user() { # TV
  local t="$1" own pid pgid line port on
  own="$(ps -o pgid= -p $$ | tr -d ' ')"
  while read -r pid pgid line; do
    [ "$pgid" != "$own" ] || continue
    case "$line" in *qemu-system*|*" --device "*) continue ;; esac
    # Which TV it is on: the one it names, else `tv` for start and stop, else the first
    # one running, as in `serial`.
    on="$(printf %s "$line" | sed -nE 's/.* --tv ([a-z0-9]+).*/\1/p; t; s/.* (start|stop) (tv[0-9]*)( .*)?$/\2/p; t; s/.*android-bench\.sh (start|stop) *$/tv/p')"
    if [ -z "$on" ]; then
      for on in tv tv2 tv9 tv12; do [ -z "$(tv_pid "$on")" ] || break; done
    fi
    [ "$on" = "$t" ] || continue
    echo "another command of the kit (process $pid)"; return
  done < <(ps -eo pid=,pgid=,args= | grep -E 'android-(bench|measure)\.sh' | grep -v grep)
  for port in $("$adb_bin" forward --list 2>/dev/null | awk -v s="emulator-$(port_of "$t")" '$1 == s { sub("tcp:", "", $2); print $2 }'); do
    [ -z "$(ss -Htn state established "sport = :$port" 2>/dev/null)" ] || { echo "a program connected to its port $port"; return; }
  done
}

# The emulator keeps memory it no longer needs: one with a 4 GB TV held 13 GB after an
# hour's checks, and WSL with 16 GB had nothing left, which spoils every timing and can
# end other programs. Restarting it gives the memory back; what is installed stays.
keep_memory_down() { # TV
  local t="$1" pid held max user ram
  pid="$(tv_pid "$t")"; [ -n "$pid" ] || return 0
  held="$(tv_memory "$pid")"; max="$(tv_memory_max "$t" "$pid")"
  [ "${held:-0}" -gt "$max" ] || return 0
  user="$(tv_user "$t")"
  if [ -n "$user" ]; then
    echo "android-bench: $t holds $held MB (limit $max) but was not restarted: $user is using it. Timings may be wrong." >&2
    return 0
  fi
  echo "android-bench: $t holds $held MB (limit $max): restarting it, a minute or two" >&2
  ram="$(tv_ram_told "$pid")"
  timeout 20 "$adb_bin" -s "emulator-$(port_of "$t")" shell sync >/dev/null 2>&1 || true
  stop_tv "$t"
  ! kill -0 "$pid" 2>/dev/null || die "$t did not stop (process $pid)"
  launch_tv "$t" "$ram"
  wait_booted "$t"
  echo "android-bench: $t is back, holding $(tv_memory "$(tv_pid "$t")") MB" >&2
}

tv_of_serial() { local t; for t in tv tv2 tv9 tv12; do [ "$1" != "emulator-$(port_of $t)" ] || echo $t; done; }

# `dumpsys meminfo` for one app as a row of numbers: Java heap, native heap,
# graphics, total PSS (all KB), Views, WebViews. Android 9 and 16 word the
# total differently ("TOTAL:", "TOTAL PSS:"); a number that is not there is
# left empty.
meminfo_row() {
  adb_dev shell dumpsys meminfo "$1" | tr -d '\r' | awk '
    /^ *Java Heap:/ { j = $3 }
    /^ *Native Heap:/ { n = $3 }
    /^ *Graphics:/ { g = $2 }
    /^ *TOTAL:/ { t = $2 }
    /^ *TOTAL PSS:/ { t = $3 }
    /^ *Views:/ { v = $2 }
    /^ *WebViews:/ { w = $2 }
    END { printf "%s,%s,%s,%s,%s,%s", j, n, g, t, v, w }'
}

# The process ids of the app and of its WebView's renderer (sandboxed_process…),
# or empty when there is none.
pid_of_app() { adb_dev shell ps -A | tr -d '\r' | awk -v p="$1" '$NF == p { print $2; exit }'; }
pid_of_renderer() { adb_dev shell ps -A | tr -d '\r' | awk '$NF ~ /sandboxed_process/ { print $2; exit }'; }

# Resident memory (KB), threads and open files of one process, as a row. The
# app's own files need run-as, and the renderer's cannot be read at all: those
# are left empty.
proc_row() {
  local pkg="$1" pid="$2" status files
  [ -n "$pid" ] || { echo ",,"; return; }
  status="$(adb_dev shell "cat /proc/$pid/status 2>/dev/null" | tr -d '\r')"
  files="$( { adb_dev shell "ls /proc/$pid/fd 2>/dev/null"; adb_dev shell "run-as $pkg ls /proc/$pid/fd 2>/dev/null"; } | tr -d '\r' | grep -c . || true)"
  printf '%s' "$status" | awk -v f="$files" '
    /^VmRSS:/ { r = $2 }
    /^Threads:/ { t = $2 }
    END { printf "%s,%s,%s", r, t, (f > 0 ? f : "") }'
}

# ------------------------------------------------------------------ the kit
PKG=com.kinema.app
PRIVATE_LIB="/data/data/$PKG/files/lib"
PRIVATE_NAMES="/data/data/$PKG/files/libtv"
shots="$state/shots"
apk_stash="$state/apk"
device_conf="$state/device.conf"
# A TMDB key for test builds, never in the repository.
tmdb_key_file="$HOME/.kinema-tmdb-key"

tmdb_key_for_build() {
  if [ -s "$tmdb_key_file" ]; then VITE_TMDB_API_KEY="$(tr -d ' \r\n' < "$tmdb_key_file")"; export VITE_TMDB_API_KEY; fi
}

conf() { [ -f "$device_conf" ] && sed -n "s/^$1=//p" "$device_conf" | head -1; }

# The real device, by its address: adb without -s fails with an emulator also up.
connect_device() {
  local address answer
  address="$(conf address)"
  [ -n "$address" ] || die "no device named: put address=<ip:port> and library=<folder> in $device_conf"
  answer="$(timeout 15 "$adb_bin" connect "$address" 2>&1 || true)"
  case "$answer" in
    *connected*) ;;
    *) die "the device does not answer ($answer). 'No route to host' means it is off: ask the owner." ;;
  esac
  export KINEMA_ANDROID_SERIAL="$address"
}

is_real_device() { case "$(serial)" in emulator-*) return 1 ;; *) return 0 ;; esac; }

# The owner uses that TV. Nothing it would see happens unless told to.
need_tv_free() {
  is_real_device || return 0
  [ "$TV_FREE" = 1 ] || die "refused on $(serial): $1 would show on the TV the owner uses. Ask the owner, then add --tv-free."
  echo "On the TV now: $1."
}

dev_q() { adb_dev "$@" 2>/dev/null | tr -d '\r'; }
is_debug() { dev_q shell run-as "$PKG" id | grep -q '^uid='; }
installed_version() { dev_q shell dumpsys package "$PKG" | sed -n 's/^ *versionName=//p' | head -1; }
in_front() { dev_q shell dumpsys window | grep -m1 mCurrentFocus | grep -q "$PKG"; }
wakefulness() { dev_q shell dumpsys power | sed -n 's/^ *mWakefulness=//p' | head -1; }

# Windows' name for a file here, for reading it from there.
win_path() { wslpath -w "$1" 2>/dev/null || echo "$1"; }

# Read-only, on a copy pulled to this side: library.db and its write-ahead file.
lib_query() { # SQL [db path on the device]
  local d db="${2:-library.db}"
  d="$(mktemp -d)"
  adb_dev exec-out run-as "$PKG" cat "$db" > "$d/l.db" 2>/dev/null || true
  adb_dev exec-out run-as "$PKG" cat "$db-wal" > "$d/l.db-wal" 2>/dev/null || true
  python3 -I -c 'import sqlite3,sys
c=sqlite3.connect(sys.argv[1])
for r in c.execute(sys.argv[2]): print("|".join(str(x) for x in r))' "$d/l.db" "$1" 2>/dev/null || true
  rm -rf "$d"
}

page_port() { local s; s="$(serial)"; case "$s" in emulator-*) echo $(( 9400 + ${s#emulator-} % 100 )) ;; *) echo 9499 ;; esac; }
page() {
  local code=0
  node --experimental-websocket "$scripts_dir/android-page.mjs" "$(page_port)" "$@" || code=$?
  [ "$code" != 3 ] || limit_told "page $*"
  return "$code"
}

# The WebView's debugging socket, forwarded. A debug build only.
forward_page() {
  local port="${1:-$(page_port)}" pid socket=""
  for _ in $(seq 1 40); do
    pid="$(pid_of_app "$PKG")"
    [ -n "$pid" ] && socket="$(adb_dev shell cat /proc/net/unix | tr -d '\r' | grep -o "webview_devtools_remote_$pid" | head -1 || true)"
    [ -n "$socket" ] && break
    sleep 1
  done
  [ -n "$socket" ] || die "no WebView debugging socket (is the installed build a debug one? status says)"
  adb_dev forward "tcp:$port" "localabstract:$socket" >/dev/null
}

# A page that answers, with this expression truthy.
wait_page() { # EXPR [SECONDS]
  local answer="" from; from="$(date +%s)"
  for _ in $(seq 1 "${2:-40}"); do
    answer="$(page eval "!!($1)" 2>&1 || true)"
    [ "$answer" = true ] && return 0
    sleep 1
  done
  # What it said, so the next one explains itself.
  { echo "  the page did not say yes in $(( $(date +%s) - from )) s. Last answer: $(printf %s "$answer" | grep -v '^ *at ' | tr '\n' ' ' | head -c 400)"
    echo "  forwarded: $("$adb_bin" forward --list | grep "^$(serial) " | tr '\n' ' ')"
    echo "  app: pid $(pid_of_app "$PKG"); its sockets: $(adb_dev shell cat /proc/net/unix | tr -d '\r' | grep -o 'webview_devtools_remote_[0-9]*' | sort -u | tr '\n' ' ')"
    echo "  in front: $(dev_q shell dumpsys window | grep -m1 mCurrentFocus)"; } >&2 || true
  return 1
}

front_app() { adb_dev shell monkey -p "$PKG" -c android.intent.category.LEANBACK_LAUNCHER 1 >/dev/null 2>&1; }

# Awake, and the timer started: `input keyevent 224` on an awake device and monkey
# do not reset it, so a real key goes with them.
wake_for_real() { adb_dev shell input keyevent 224; adb_dev shell input keyevent 19; }

# Kinema's real library, opened as a person would, its page forwarded.
start_real() {
  adb_dev shell am force-stop "$PKG"
  adb_dev shell run-as "$PKG" rm -f selftest/plan.json selftest/report.json >/dev/null 2>&1 || true
  wake_for_real
  front_app
  if is_debug; then
    forward_page
    wait_page "window.__TAURI_INTERNALS__" || die "Kinema's page did not come up"
  fi
}

# The installed (debug) build as an interactive self-test, on a copy of the library,
# with __kinemaSelfTest on the page. The copy is what `selftest/data/library.db` holds.
start_copy() {
  local port="${1:-$(page_port)}"
  adb_dev shell am force-stop "$PKG"
  # selftest/data too: an older copy would not have what was added since.
  adb_dev shell run-as "$PKG" rm -rf selftest/plan.json selftest/report.json selftest/data
  printf '{"interactive":true,"path":"","fileId":null,"titleId":null,"seconds":0}' \
    | adb_dev shell "run-as $PKG sh -c 'mkdir -p selftest && cat > selftest/plan.json'"
  wake_for_real
  front_app
  forward_page "$port"
}

# So the next start is an ordinary one, and no forward is left about.
end_of_app_test() {
  adb_dev shell am force-stop "$PKG" >/dev/null 2>&1 || true
  adb_dev shell run-as "$PKG" rm -f selftest/plan.json selftest/report.json >/dev/null 2>&1 || true
  adb_dev forward --remove "tcp:$(page_port)" >/dev/null 2>&1 || true
}

# ---- the picture

# Is a film showing? Two photos 2 s apart: not black, and moving. Settings or a page is
# still, which is how two rounds measured the wrong screen. Writes $shots/NAME.png.
picture() { # NAME
  local name="${1:-now}" d answer
  mkdir -p "$shots"; d="$(mktemp -d)"
  adb_dev exec-out screencap -p > "$d/a.png"
  sleep 2
  adb_dev exec-out screencap -p > "$d/b.png"
  ffmpeg -hide_banner -loglevel error -y -i "$d/b.png" -vf 'scale=960:-1' "$shots/$name.png" || true
  for f in a b; do ffmpeg -hide_banner -loglevel error -y -i "$d/$f.png" -vf 'scale=96:54,format=gray' -f rawvideo "$d/$f.raw" || true; done
  answer="$(python3 -I -c 'import sys
a=open(sys.argv[1],"rb").read(); b=open(sys.argv[2],"rb").read()
if not a or len(a)!=len(b): print("no 0 0"); raise SystemExit
n=len(b); m=sum(b)/n; spread=(sum((x-m)**2 for x in b)/n)**.5; moved=sum(abs(x-y) for x,y in zip(a,b))/n
print("yes" if moved>=.15 and (m>=5 or spread>=5) else "no", round(m), round(moved,2))' "$d/a.raw" "$d/b.raw")"
  rm -rf "$d"
  local verdict bright moved front=yes
  read -r verdict bright moved <<< "$answer"
  in_front || front=no
  [ "$front" = yes ] || verdict=no
  echo "picture: $verdict (brightness $bright of 255, moving $moved, Kinema in front: $front)"
  echo "photo: $(win_path "$shots/$name.png")"
  [ "$verdict" = yes ]
}

first_frame_line() { dev_q logcat -d -s KinemaPerf:I | grep 'event=first-frame' | tail -1 | sed 's/.*event=first-frame *//'; }
wait_first_frame() { # SECONDS
  for _ in $(seq 1 "${1:-45}"); do
    [ -n "$(first_frame_line)" ] && return 0
    sleep 1
  done
  return 1
}

# ---- the library

# A film for every check: 120 s, bright, moving, 1080p, a keyframe every 10 s, with SRT
# beside it, and a copy with a styled ASS beside it.
make_clips() {
  local m="$state/media/kit"
  mkdir -p "$m/Kit Clip (2001)" "$m/Kit Styled (2002)"
  [ -f "$m/Kit Clip (2001)/Kit Clip (2001).mkv" ] || ffmpeg -hide_banner -loglevel error -y \
    -f lavfi -i 'testsrc2=s=1920x1080:r=24:d=120,lutyuv=y=255-val*0.15' -f lavfi -i 'sine=f=440:d=120' \
    -c:v libx264 -preset veryfast -g 240 -keyint_min 240 -sc_threshold 0 -b:v 1500k -pix_fmt yuv420p \
    -c:a aac -b:a 96k "$m/Kit Clip (2001)/Kit Clip (2001).mkv"
  [ -f "$m/Kit Styled (2002)/Kit Styled (2002).mkv" ] || cp "$m/Kit Clip (2001)/Kit Clip (2001).mkv" "$m/Kit Styled (2002)/Kit Styled (2002).mkv"
  mkdir -p "$m/Kit Cut (2011)" "$m/Kit Damaged (2012)"
  [ -f "$m/Kit Damaged (2012)/Kit Damaged (2012).mkv" ] || python3 -I -c 'import sys
m=sys.argv[1]; b=bytearray(open(m+"/Kit Clip (2001)/Kit Clip (2001).mkv","rb").read()); n=len(b)
open(m+"/Kit Cut (2011)/Kit Cut (2011).mkv","wb").write(b[:n//5])
b[n//8:n//8+300000]=bytes(300000)
open(m+"/Kit Damaged (2012)/Kit Damaged (2012).mkv","wb").write(b)' "$m"
  # HDR (PQ, BT.2020, 10-bit), 720p, 60 s, a keyframe every 10 s: seek previews' colours. VP9
  # Profile 2, which Android's own software decoder takes (the emulator's HEVC one has no
  # Main10, and its player plays none). Skipped where ffmpeg has no 10-bit libvpx.
  mkdir -p "$m/Kit HDR (2003)"
  [ -f "$m/Kit HDR (2003)/Kit HDR (2003).mkv" ] || ffmpeg -hide_banner -loglevel error -y \
    -f lavfi -i 'testsrc2=s=1280x720:r=24:d=60' -f lavfi -i 'sine=f=440:d=60' \
    -c:v libvpx-vp9 -profile:v 2 -pix_fmt yuv420p10le -b:v 3000k -g 240 -keyint_min 240 \
    -deadline realtime -cpu-used 8 \
    -color_primaries bt2020 -color_trc smpte2084 -colorspace bt2020nc -color_range tv \
    -c:a libopus -b:a 96k "$m/Kit HDR (2003)/Kit HDR (2003).mkv" || rm -rf "$m/Kit HDR (2003)"
  # The badges' facts as Android's extractor reads them (probe_android.rs): 4 s each, short
  # but with what a film states — HEVC 10-bit HDR10 with its mastering and light levels in
  # Matroska and MP4, H.264 SDR, HLG; AAC, AC-3, E-AC-3; languages and a forced subtitle.
  local hdr='-c:v libx265 -preset ultrafast -pix_fmt yuv420p10le -color_primaries bt2020 -color_trc smpte2084 -colorspace bt2020nc'
  local x265='log-level=error:hdr10=1:repeat-headers=1:master-display=G(13250,34500)B(7500,3000)R(34000,16000)WP(15635,16450)L(10000000,1):max-cll=1000,400'
  local srt="$state/media/badges.srt"
  printf '1\n00:00:00,500 --> 00:00:03,500\nA line\n' > "$srt"
  mkdir -p "$m/Kit Badges HDR10 (2004)" "$m/Kit Badges HDR10 MP4 (2005)" "$m/Kit Badges SDR (2006)" "$m/Kit Badges HLG (2007)"
  [ -f "$m/Kit Badges HDR10 (2004)/Kit Badges HDR10 (2004).mkv" ] || ffmpeg -hide_banner -loglevel error -y \
    -f lavfi -i 'testsrc2=s=3840x2160:r=24000/1001:d=4' -f lavfi -i 'sine=f=440:d=4' -f lavfi -i 'sine=f=660:d=4' -i "$srt" \
    -map 0:v -map 1:a -map 2:a -map 3:s $hdr -x265-params "$x265" \
    -c:a:0 eac3 -ac:a:0 6 -b:a:0 384k -c:a:1 ac3 -ac:a:1 2 -b:a:1 192k -c:s srt \
    -metadata:s:a:0 language=eng -metadata:s:a:1 language=nor -metadata:s:s:0 language=eng \
    -disposition:a:0 default -disposition:a:1 0 -disposition:s:0 forced \
    "$m/Kit Badges HDR10 (2004)/Kit Badges HDR10 (2004).mkv"
  [ -f "$m/Kit Badges HDR10 MP4 (2005)/Kit Badges HDR10 MP4 (2005).mp4" ] || ffmpeg -hide_banner -loglevel error -y \
    -f lavfi -i 'testsrc2=s=3840x2160:r=24000/1001:d=4' -f lavfi -i 'sine=f=440:d=4' \
    $hdr -x265-params "$x265" -tag:v hvc1 -c:a eac3 -ac 6 -b:a 384k -metadata:s:a:0 language=eng \
    "$m/Kit Badges HDR10 MP4 (2005)/Kit Badges HDR10 MP4 (2005).mp4"
  [ -f "$m/Kit Badges SDR (2006)/Kit Badges SDR (2006).mkv" ] || ffmpeg -hide_banner -loglevel error -y \
    -f lavfi -i 'testsrc2=s=1920x1080:r=25:d=4' -f lavfi -i 'sine=f=440:d=4' -f lavfi -i 'sine=f=660:d=4' -i "$srt" -i "$srt" \
    -map 0:v -map 1:a -map 2:a -map 3:s -map 4:s -c:v libx264 -preset veryfast -pix_fmt yuv420p \
    -c:a:0 aac -ac:a:0 2 -c:a:1 ac3 -ac:a:1 6 -c:s srt \
    -metadata:s:a:0 language=eng -metadata:s:a:1 language=ger -metadata:s:s:0 language=eng -metadata:s:s:1 language=fre \
    -disposition:a:0 default -disposition:a:1 0 -disposition:s:0 0 -disposition:s:1 forced \
    "$m/Kit Badges SDR (2006)/Kit Badges SDR (2006).mkv"
  [ -f "$m/Kit Badges HLG (2007)/Kit Badges HLG (2007).mkv" ] || ffmpeg -hide_banner -loglevel error -y \
    -f lavfi -i 'testsrc2=s=1920x1080:r=50:d=4' -f lavfi -i 'sine=f=440:d=4' \
    -c:v libx265 -preset ultrafast -pix_fmt yuv420p10le -color_primaries bt2020 -color_trc arib-std-b67 -colorspace bt2020nc \
    -x265-params log-level=error -c:a aac -ac 2 \
    "$m/Kit Badges HLG (2007)/Kit Badges HLG (2007).mkv"
  python3 -I -c 'import sys
m=sys.argv[1]
t=lambda s:"%02d:%02d:%02d,000"%(s//3600,(s%3600)//60,s%60)
open(m+"/Kit Clip (2001)/Kit Clip (2001).srt","w").write("\n".join("%d\n%s --> %s\nWhite words on a bright picture, line %d\n"%(i//6+1,t(i),t(i+6),i//6+1) for i in range(0,120,6)))
ass="[Script Info]\nScriptType: v4.00+\nPlayResX: 1920\nPlayResY: 1080\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: Default,Arial,60,&H0000FFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,2,0,2,10,10,40,1\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n"
ass+="".join("Dialogue: 0,0:%02d:%02d.00,0:%02d:%02d.00,Default,,0,0,0,,Yellow styled line %d\n"%(i//60,i%60,(i+6)//60,(i+6)%60,i//6+1) for i in range(0,120,6))
open(m+"/Kit Styled (2002)/Kit Styled (2002).ass","w").write(ass)' "$m"
}

# Where test files go. A device's real library folder (files anywhere else are never
# scanned, and that looks like a healthy idle device), or on an emulator a private
# folder, which needs no permission.
lib_folder() { # clips|names
  if is_real_device; then
    local l; l="$(conf library)"
    [ -n "$l" ] || die "no library= in $device_conf: read the folder in Settings on the device"
    echo "$l"
  elif [ "${1:-clips}" = names ]; then echo "$PRIVATE_NAMES"; else echo "$PRIVATE_LIB"; fi
}

dev_sh() { # a shell line where the test files are: as the app on an emulator, as adb on a device
  if is_real_device; then adb_dev shell "$1"; else adb_dev shell "run-as $PKG sh -c \"$1\""; fi
}

tar_in() { # FOLDER SUBFOLDER : a tar on stdin
  dev_sh "mkdir -p '$1' && cd '$1' && tar -xf -" 2>/dev/null
}

count_in() { dev_sh "find '$1' -type f 2>/dev/null | wc -l" 2>/dev/null | tr -d '\r '; }

scanned_under() { lib_query "select count(*) from media_files where path like '%/$1/%' and missing=0"; }
# Listing a folder is over in seconds; reading the names is what a screen going off holds back.
parsed_under() { lib_query "select count(*) from media_files where path like '%/$1/%' and missing=0 and parsed_at is not null"; }

add_root_if_new() { # FOLDER KIND
  local have
  have="$(page eval "window.__TAURI_INTERNALS__.invoke('list_library_roots').then(r => r.map(x => x.path).join('|'))" 2>/dev/null || true)"
  case "|$have|" in
    *"|$1|"*) ;;
    *) page eval "window.__TAURI_INTERNALS__.invoke('add_library_root',{path:'$1',kind:'$2',name:null}).then(() => 'added')" >/dev/null ;;
  esac
}

# Copied whole *before* Kinema starts, so its start scan cannot find part of them.
lib_prepare() { # clips | names COUNT | big
  [ "${1:-}" = big ] && { lib_prepare_big; return; }
  local what="${1:-clips}" count="${2:-8000}" folder sub tar
  folder="$(lib_folder "$what")"
  adb_dev shell am force-stop "$PKG"
  if [ "$what" = names ]; then
    sub=kitnames; tar="$state/media/names-$count.tar"; mkdir -p "$state/media"
    [ -f "$tar" ] || bash "$scripts_dir/android-measure.sh" names "$tar" "$sub" "$count"
    tar_in "$folder" < "$tar"
  else
    sub=kit; make_clips
    tar -C "$state/media" -cf - kit | tar_in "$folder"
  fi
  echo "files on it: $(count_in "$folder/$sub") in $folder/$sub"
  if is_debug; then
    # Added, then a fresh start: the start scan then finds it all.
    start_real
    add_root_if_new "$folder" "$([ "$what" = names ] && echo tv || echo movies)"
    adb_dev shell am force-stop "$PKG"
    [ "${LIB_NO_START:-0}" = 1 ] && return 0
    wake_for_real; front_app; forward_page
    local n=""
    for _ in $(seq 1 90); do
      n="$(scanned_under "$sub")"
      [ "${n:-0}" -gt 0 ] && break
      sleep 2
    done
    echo "library has: ${n:-0} of them"
    [ "${n:-0}" -gt 0 ] || die "the scan found none: read logs/app.log"
  else
    wake_for_real; front_app
    echo "release build: its library cannot be read from here; if this folder is not one of its folders, nothing is scanned"
  fi
}

# In place of what the app has: its own tables, filled (android-big-library.py).
lib_prepare_big() {
  local d drive n=0 root roots
  is_real_device && die "lib prepare big replaces the library: emulator only"
  is_debug || die "lib prepare big needs a debug build"
  drive="$(dev_q shell sm list-volumes public | awk '$2 == "mounted" { print $3; exit }')"
  roots=("$PRIVATE_LIB/hollow" "$PRIVATE_NAMES/hollow")
  if [ -n "$drive" ]; then
    adb_dev shell appops set "$PKG" MANAGE_EXTERNAL_STORAGE allow
    roots+=("/storage/$drive/hollow")
  fi
  start_real; sleep 3
  adb_dev shell am force-stop "$PKG"
  d="$(mktemp -d)"
  "$adb_bin" -s "$(serial)" exec-out run-as "$PKG" cat library.db > "$d/library.db"
  "$adb_bin" -s "$(serial)" exec-out run-as "$PKG" cat library.db-wal > "$d/library.db-wal" 2>/dev/null || true
  python3 -I "$scripts_dir/android-big-library.py" "$d/library.db" "$d" "${roots[@]}" || die "the library was not made"
  for root in "${roots[@]}"; do
    case "$root" in
      /storage/*) adb_dev shell "mkdir -p '$root' && cd '$root' && tar -xf -" < "$d/files-$n.tar" ;;
      *) adb_dev shell "run-as $PKG sh -c 'mkdir -p $root && cd $root && tar -xf -'" < "$d/files-$n.tar" ;;
    esac
    n=$(( n + 1 ))
  done
  tar -C "$d" -cf - artwork | adb_dev shell "run-as $PKG tar -xf -"
  adb_dev shell "run-as $PKG sh -c 'rm -f library.db-wal library.db-shm; cat > library.db'" < "$d/library.db"
  rm -rf "$d"
  lib_show
}

lib_clean() {
  local folder
  adb_dev shell am force-stop "$PKG"
  for folder in "$(lib_folder clips)" "$(lib_folder names)"; do
    dev_sh "rm -rf '$folder/kit' '$folder/kitnames'" >/dev/null 2>&1 || true
  done
  echo "kit files out; left in $(lib_folder clips): $(count_in "$(lib_folder clips)") files"
}

lib_show() {
  if is_debug; then
    echo "folders: $(lib_query 'select path||" ("||kind||")" from library_roots' | paste -sd ';' -)"
    echo "files: $(lib_query 'select count(*) from media_files where missing=0'), titles: $(lib_query 'select count(*) from titles')"
  else
    echo "folders: a release build keeps them to itself; on the device, $(lib_folder clips) holds $(count_in "$(lib_folder clips)") files"
  fi
}

# ---- the screen

screen_saved() { echo "$state/screen-$(serial | tr ':/' '__').saved"; }

# Read once, before anything changes it; a second test must not save the test's value.
screen_save() {
  local f; f="$(screen_saved)"
  [ -f "$f" ] && return 0
  mkdir -p "$state"
  printf '%s %s\n' "$(dev_q shell settings get system screen_off_timeout)" \
    "$(dev_q shell settings get global stay_on_while_plugged_in)" > "$f"
  # If this session dies, the device still gets its timeout back.
  setsid nohup bash "$0" ${TV_CHOICE:+--tv "$TV_CHOICE"} screen restore-later \
    < /dev/null > /dev/null 2>&1 &
  echo $! > "$f.watch"
}

screen_restore() {
  local f timeout stay; f="$(screen_saved)"
  [ -f "$f" ] || return 0
  read -r timeout stay < "$f"
  adb_dev shell settings put system screen_off_timeout "$timeout"
  adb_dev shell settings put global stay_on_while_plugged_in "$stay"
  rm -f "$f"
  if [ -f "$f.watch" ]; then
    local watch; watch="$(cat "$f.watch")"; rm -f "$f.watch"
    [ "$watch" = "$$" ] || kill "$watch" 2>/dev/null || true
  fi
  echo "screen timeout back at $timeout, stay-on $stay"
}

screen_cmd() {
  local what="${1:-show}"; shift || true
  case "$what" in
    show)
      echo "screen: $(wakefulness), timeout $(dev_q shell settings get system screen_off_timeout), stay-on $(dev_q shell settings get global stay_on_while_plugged_in)"
      [ -f "$(screen_saved)" ] && echo "that is a test's value; the real one is kept: screen restore" || true ;;
    off) need_tv_free "the screen goes dark"; adb_dev shell input keyevent 223; sleep 1; echo "screen: $(wakefulness)" ;;
    on) need_tv_free "the screen wakes"; wake_for_real; sleep 1; echo "screen: $(wakefulness)" ;;
    timeout)
      [ $# -eq 1 ] || die "screen timeout MS"
      need_tv_free "the screen goes dark after $(( $1 / 1000 )) s"
      screen_save
      adb_dev shell settings put global stay_on_while_plugged_in 0
      adb_dev shell settings put system screen_off_timeout "$1"
      wake_for_real
      echo "timeout $1, stay-on 0; timer started. Copy files before this, not after. It comes back with: screen restore" ;;
    restore) need_tv_free "the screen timeout goes back"; screen_restore ;;
    restore-later) sleep 1800; screen_restore ;;
    *) die "screen show|off|on|timeout MS|restore" ;;
  esac
}

# ---- ready

# What the APK depends on: docs and scripts do not call for a build.
sources_id() {
  { git -C "$build_root" -c safe.directory='*' ls-tree HEAD src src-tauri public index.html package.json package-lock.json vite.config.ts tsconfig.json
    [ -s "$tmdb_key_file" ] && sha1sum "$tmdb_key_file"; } | sha1sum | cut -d' ' -f1
}

abi_of_target() {
  local list
  list="$(dev_q shell getprop ro.product.cpu.abilist)"
  case "$list" in
    x86_64*) echo x86_64 ;;
    x86*) echo i686 ;;
    arm64*) echo aarch64 ;;
    *) echo armv7 ;;
  esac
}

ready() { # [ABI]
  local abi="${1:-}" reachable=1 id
  "$adb_bin" -s "$(serial 2>/dev/null)" get-state >/dev/null 2>&1 || reachable=0
  [ -n "$abi" ] || { [ "$reachable" = 1 ] && abi="$(abi_of_target)" || abi=x86_64; }
  case "$scripts_dir" in /mnt/*) die "ready builds in the copy: from Windows, run it from Git Bash" ;; esac
  mkdir -p "$apk_stash"
  id="$(sources_id)"
  if [ -f "$apk_stash/$abi.apk" ] && [ "$(cat "$apk_stash/$abi.id" 2>/dev/null)" = "$id" ]; then
    echo "build: $abi already made from these sources"
  else
    echo "build: $abi from this tree (minutes)"
    local log="$state/build-$abi.log" started; started="$(date +%s)"
    bash "$scripts_dir/android-bench.sh" build "$abi" > "$log" 2>&1 || { tail -15 "$log" >&2; die "the build failed; all of it in $log"; }
    # A failed build can leave the old APK and still name it, so the file's date decides.
    [ "$(stat -c %Y "$apk_dir/app-universal-debug.apk")" -ge "$started" ] || die "the APK is older than this build: $apk_dir"
    cp "$apk_dir/app-universal-debug.apk" "$apk_stash/$abi.apk"
    echo "$id" > "$apk_stash/$abi.id"
    echo "build: done in $(( $(date +%s) - started )) s"
  fi
  [ "$reachable" = 1 ] || { echo "nothing running to install on; the APK waits in $apk_stash/$abi.apk"; return 0; }
  local want have path output
  want="$(sha1sum "$apk_stash/$abi.apk" | cut -d' ' -f1)"
  path="$(dev_q shell pm path "$PKG" | sed -n 's/^package://p' | head -1)"
  have=""; [ -n "$path" ] && have="$(dev_q shell sha1sum "$path" | cut -d' ' -f1)"
  if [ "$have" = "$want" ]; then
    echo "installed: already this APK ($(installed_version), debug)"
    return 0
  fi
  # The Android test device is for Skrin's development only (owner, 2026-11-28): its Skrin
  # install and data are ours to replace and wipe without asking. Only what shows on the TV
  # still needs --tv-free; installing does not show anything.
  if ! output="$("$adb_bin" -s "$(serial)" install -r "$apk_stash/$abi.apk" 2>&1)"; then
    case "$output" in
      *UPDATE_INCOMPATIBLE*|*SIGNATURES*)
        # An emulator: --wipe. The Android test device: always allowed (see above).
        [ "$WIPE" = 1 ] || is_real_device || die "debug and release cannot replace each other without an uninstall, which erases Skrin's library on this emulator: add --wipe."
        adb_dev uninstall "$PKG" >/dev/null
        adb_dev install "$apk_stash/$abi.apk" >/dev/null
        adb_dev shell pm grant "$PKG" android.permission.READ_EXTERNAL_STORAGE >/dev/null 2>&1 || true
        echo "uninstalled first: its library is gone; lib prepare adds a folder again" ;;
      *) die "install failed: $output" ;;
    esac
  fi
  [ "$(dev_q shell sha1sum "$(dev_q shell pm path "$PKG" | sed -n 's/^package://p' | head -1)" | cut -d' ' -f1)" = "$want" ] || die "installed, but the device holds another APK"
  echo "installed: $(installed_version), debug, $abi"
}

# ---- whole checks

passed=0; failed=0
pass() { passed=$(( passed + 1 )); echo "PASS $*"; }
fail() { failed=$(( failed + 1 )); echo "FAIL $*"; }

hooks() { page eval "window.__kinemaSelfTest.$1"; }
js_string() { python3 -I -c 'import json,sys;print(json.dumps(sys.argv[1]))' "$1"; }
kit_file() { lib_query "select id, path from media_files where path like '%$1%.mkv' and missing=0 limit 1" selftest/data/library.db; }

copy_ready() {
  start_copy
  wait_page "window.__kinemaSelfTest && window.__kinemaSelfTest.screen" || die "the self-test hooks did not come up"
  sleep 3
}

open_film() { # ROW(id|path)
  local said
  adb_dev logcat -c
  said="$(page eval "window.__kinemaSelfTest.play({path:$(js_string "${1#*|}"),label:'kit',fileId:${1%%|*},titleId:null})" 2>&1)" \
    || { echo "  not opened: $said"; return 1; }
  wait_first_frame "${FIRST_FRAME_WAIT:-60}" || { stuck_start; return 1; }
}

# No first frame: how far it came, so the next one explains itself. `step` is the call the
# start waits for (startStep.ts); `openFile` with no `open` event waits for the subtitle files.
stuck_start() {
  echo "  no first frame. On the page: $(page eval "JSON.stringify({player:!!document.querySelector('.player'),start:window.__kinemaSelfTest.startStep?.(),screen:window.__kinemaSelfTest.screen()})" 2>&1 | head -c 500)"
  echo "  Media3 said: $(dev_q logcat -d -s KinemaPerf:I | grep -o 'event=[a-z-]*' | sort -u | tr '\n' ' ' | grep . || echo nothing)"
}

# Back to Browse, and no further: one Back too many asks whether to close Kinema.
leave_film() {
  for _ in 1 2 3; do
    [ "$(page eval "!!document.querySelector('.player')" 2>/dev/null)" = true ] || return 0
    page keys Escape >/dev/null 2>&1 || true
    sleep 2
  done
}

position() { hooks 'nowPlaying().then(p => Number(p.position ?? p.time ?? -1))' 2>/dev/null | cut -d. -f1; }

# The share of dark pixels in the lower part of the photo: where subtitles and their box are.
dark_share() { # FILE.png
  local d; d="$(mktemp -d)"
  ffmpeg -hide_banner -loglevel error -y -i "$1" -vf 'crop=iw:ih/4:0:ih*3/4,scale=240:-1,format=gray' -f rawvideo "$d/r" || true
  python3 -I -c 'import sys
b=open(sys.argv[1],"rb").read(); print(round(100*sum(1 for x in b if x<70)/max(1,len(b)),1))' "$d/r"
  rm -rf "$d"
}

check_play() {
  lib_prepare clips
  if KINEMA_ANDROID_SERIAL="$(serial)" bash "$0" --tv-free play >"$state/check-play.out" 2>&1; then pass "play: $(tr '\n' ' ' < "$state/check-play.out")"
  else fail "play: $(tr '\n' ' ' < "$state/check-play.out")"; fi
}

check_subtitles() {
  local row name box tracks sub share off on
  copy_ready
  for name in "Kit Clip" "Kit Styled"; do
    row="$(kit_file "$name")"; [ -n "$row" ] || { fail "subtitles: $name not in the library"; continue; }
    off=""; on=""
    for box in false true; do
      page eval "window.__TAURI_INTERNALS__.invoke('set_setting',{key:'subtitle_style',value:JSON.stringify({'*':{size:'normal',box:$box}})}).then(()=>'ok')" >/dev/null 2>&1 \
        || hooks "call('setSetting',['subtitle_style',JSON.stringify({'*':{size:'normal',box:$box}})])" >/dev/null
      open_film "$row" || fail "subtitles: $name did not open"
      # A sidecar comes as a track; shown here as the panel would, once per open at most.
      tracks="$(hooks "call('readTracks',[])" 2>/dev/null || true)"
      sub="$(python3 -I -c 'import json,sys
try:
  t=[x for x in json.loads(sys.argv[1]) if x.get("type")=="sub"]
  print(t[0]["id"] if t else "")
except Exception: print("")' "$tracks")"
      if [ -n "$sub" ]; then hooks "call('chooseTrack',['sub',$sub])" >/dev/null 2>&1 || true; fi
      hooks "call('showSubtitles',[true])" >/dev/null 2>&1 || true
      # Past the controls, which draw a dark band of their own.
      sleep 9
      local shot="sub-${name// /}-$box"
      mkdir -p "$shots"; adb_dev exec-out screencap -p > "$shots/$shot.png"
      share="$(dark_share "$shots/$shot.png")"
      if [ "$box" = true ]; then on="$share"; else off="$share"; fi
      leave_film
    done
    if python3 -I -c "import sys; sys.exit(0 if $on >= $off + 1 else 1)"; then
      pass "subtitles $name: dark share lower quarter ${off}% box off, ${on}% box on (track ${sub:-none})"
    else
      fail "subtitles $name: dark share ${off}% box off, ${on}% box on (track ${sub:-none}); photos in $(win_path "$shots")"
    fi
  done
  page eval "window.__TAURI_INTERNALS__.invoke('set_setting',{key:'subtitle_style',value:'{}'}).then(()=>'ok')" >/dev/null 2>&1 || true
}

# GitHub #32: the subtitle layer sits above the controls while they show. A photo with
# the controls hidden, one with them up; the lowest dark text row must rise.
check_sublift() {
  local row sub tracks down up low_down low_up
  copy_ready
  row="$(kit_file "Kit Clip")"; [ -n "$row" ] || { fail "sublift: Kit Clip not in the library"; return; }
  open_film "$row" || { fail "sublift: did not open"; return; }
  tracks="$(hooks "call('readTracks',[])" 2>/dev/null || true)"
  sub="$(python3 -I -c 'import json,sys
try:
  t=[x for x in json.loads(sys.argv[1]) if x.get("type")=="sub"]
  print(t[0]["id"] if t else "")
except Exception: print("")' "$tracks")"
  [ -n "$sub" ] && hooks "call('chooseTrack',['sub',$sub])" >/dev/null 2>&1 || true
  hooks "call('showSubtitles',[true])" >/dev/null 2>&1 || true
  sleep 9
  mkdir -p "$shots"; down="$shots/sublift-down.png"; up="$shots/sublift-up.png"
  adb_dev exec-out screencap -p > "$down"
  adb_dev shell input keyevent 19; sleep 1.5
  adb_dev exec-out screencap -p > "$up"
  leave_film
  # The lowest row in the middle third whose share of white pixels marks subtitle text.
  low_row() { local d; d="$(mktemp -d)"
    ffmpeg -hide_banner -loglevel error -y -i "$1" -vf 'crop=iw/3:ih:iw/3:0,scale=320:180,format=gray' -f rawvideo "$d/r" || true
    python3 -I -c 'import sys
b=open(sys.argv[1],"rb").read(); w=320; rows=[i for i in range(90,180) if sum(1 for x in b[i*w:(i+1)*w] if x>235)>12]
print(max(rows) if rows else -1)' "$d/r"; rm -rf "$d"; }
  low_down="$(low_row "$down")"; low_up="$(low_row "$up")"
  if [ "$low_down" -gt 0 ] && [ "$low_up" -gt 0 ] && [ "$low_up" -lt "$low_down" ]; then
    pass "sublift: subtitle bottom row $low_down/180 hidden, $low_up/180 with controls (track ${sub:-none})"
  else
    fail "sublift: bottom row $low_down hidden, $low_up with controls; photos in $(win_path "$shots")"
  fi
}

# GitHub #35: the screen stays on while a film plays, past the device's own timeout,
# and goes off as usual once paused.
check_keepon() {
  local row flag
  copy_ready
  row="$(kit_file "Kit Clip")"; [ -n "$row" ] || { fail "keepon: Kit Clip not in the library"; return; }
  screen_save
  adb_dev shell settings put global stay_on_while_plugged_in 0
  adb_dev shell settings put system screen_off_timeout 15000
  open_film "$row" || { fail "keepon: did not open"; return; }
  sleep 40
  flag="$(dev_q shell dumpsys window windows | grep -c 'KEEP_SCREEN_ON')"
  if [ "$(wakefulness)" = Awake ]; then pass "keepon: awake 40 s into a film with a 15 s timeout (KEEP_SCREEN_ON on $flag window lines)"
  else fail "keepon: $(wakefulness) 40 s into a film with a 15 s timeout"; fi
  adb_dev shell input keyevent 85  # the remote's play/pause
  sleep 40
  if [ "$(wakefulness)" != Awake ]; then pass "keepon: $(wakefulness) 40 s after pausing"
  else fail "keepon: still awake 40 s after pausing (KEEP_SCREEN_ON lines: $(dev_q shell dumpsys window windows | grep -c KEEP_SCREEN_ON))"; fi
  wake_for_real; sleep 2
  leave_film
  screen_restore
}

# What the notice in the corner has said since resume_listen: "Resumed from ...", or nothing.
# Kept by the page: it is up for a few seconds, and a busy computer looks later than that.
resume_listen() { page eval "(()=>{window.kitSaid=null;window.kitLook??=setInterval(()=>{window.kitSaid??=document.querySelector('.resume-toast span')?.textContent??null},200)})()" >/dev/null 2>&1 || true; }
resume_said() { page eval "window.kitSaid ?? 'nothing'" 2>/dev/null | tr -d '"'; }

# The stored position, by file id: the `play` call ignores resumeAt, and below about a
# third of a very short clip it opens at 0, which reads as a fast resume.
check_resume() {
  local row at low high pos line said
  copy_ready
  row="$(kit_file "Kit Clip")"; [ -n "$row" ] || { fail "resume: no clip in the library"; return; }
  for at in 59.9 59.9 60.0 60.0; do
    page eval "window.__TAURI_INTERNALS__.invoke('save_progress',{fileId:${row%%|*},positionSecs:$at,durationSecs:120,creditsStart:null,leaving:false}).then(()=>'ok')" >/dev/null
    resume_listen
    open_film "$row" || { fail "resume at $at: no first frame"; leave_film; continue; }
    line="$(first_frame_line)"
    sleep 2
    pos="$(position)"
    # Said once it has played on from there, which a busy computer takes longer over.
    for _ in 1 2 3 4 5 6 7 8; do said="$(resume_said)"; [ "$said" = nothing ] || break; sleep 0.5; done
    low=$(python3 -I -c "print(int($at//10*10))"); high=$(( low + 12 ))
    if [ "${pos:-0}" -ge "$low" ] && [ "${pos:-0}" -le "$high" ] && [ "${said#Resumed from }" != "$said" ]; then
      pass "resume at $at: playing at ${pos} s (keyframe $low), said \"$said\", first frame: $line"
    else
      fail "resume at $at: playing at ${pos:-?} s, wanted $low to $high; said \"$said\"; first frame: $line"
    fi
    leave_film
  done
}

check_seeks() {
  local row a b stalls seeks
  copy_ready
  row="$(kit_file "Kit Clip")"; [ -n "$row" ] || { fail "seeks: no clip in the library"; return; }
  open_film "$row" || { fail "seeks: did not open"; return; }
  sleep 3
  # Ten presses fast each way, then one held each way, as a remote holds them: back and
  # forth, because twenty skips forward run a short clip to its end.
  adb_dev shell 'for i in 1 2 3 4 5 6 7 8 9 10; do input keyevent 22; done; for i in 1 2 3 4 5 6 7 8 9 10; do input keyevent 21; done'
  sleep 2
  adb_dev shell input keyevent --longpress 22; sleep 1.2
  adb_dev shell input keyevent --longpress 21; sleep 1.2
  sleep 4
  a="$(position)"; sleep 4; b="$(position)"
  seeks="$(dev_q logcat -d -s KinemaPerf:I | grep -c 'event=seek' || true)"
  stalls="$(dev_q logcat -d -s KinemaPerf:I | grep -c 'event=stall' || true)"
  if [ "${b:-0}" -gt "${a:-0}" ]; then pass "seeks: moving again after the burst ($a s, then $b s), $seeks seeks, $stalls stalls"
  else fail "seeks: stuck after the burst ($a s, then $b s), $seeks seeks, $stalls stalls"; fi
  leave_film
}

check_walk() {
  local row out kept="" code=0
  copy_ready
  row="$(kit_file "Kit Clip")"; [ -n "$row" ] || { fail "walk: no clip in the library"; return; }
  # Without a key the clips wait in Needs attention. On the run's copy they are kept as
  # they are, so Movies has cards and a film page.
  for _ in 1 2 3 4 5 6 7 8; do
    kept="$(page eval "window.__TAURI_INTERNALS__.invoke('list_needs_review',{limit:50}).then(async (l) => { for (const f of l) await window.__TAURI_INTERNALS__.invoke('add_without_match',{fileIds:[f.id],isSeries:false,name:f.path.includes('Styled')?'Kit Styled':'Kit Clip',year:null}); return l.length; })" || true)"
    [ "${kept:-0}" = 0 ] || break
    sleep 2
  done
  page eval "location.reload()" >/dev/null 2>&1 || true
  sleep 3
  wait_page "window.__kinemaSelfTest && window.__kinemaSelfTest.screen" || die "the hooks did not come back after the reload"
  sleep 3
  out="$(page walk "${row#*|}" 2>&1)" || code=$?
  # Over empty screens the walk is clean too, and has tried nothing.
  case "$out" in *"Movies = Movies 0"*) fail "walk: no film on Movies (${kept:-no answer} clips were to be kept as they are); $out"; return ;; esac
  if [ "$code" = 0 ]; then pass "$out"; else fail "$out"; fi
}

# A scan with the screen going off. Copy first, timeout after the copy, a real key last.
check_scan() {
  local count="${1:-8000}" n rows="" end power
  LIB_NO_START=1 lib_prepare names "$count"
  screen_save
  adb_dev shell settings put global stay_on_while_plugged_in 0
  adb_dev shell settings put system screen_off_timeout 15000
  wake_for_real
  front_app
  end=$(( $(date +%s) + 75 ))
  while [ "$(date +%s)" -lt "$end" ]; do
    power="$(wakefulness)"; n="$(parsed_under kitnames)"
    rows="$rows $power:${n:-0}"
    sleep 12
  done
  screen_restore >/dev/null
  wake_for_real
  # A real device reads about 1500 names a minute, the emulator several times that.
  end=$(( $(date +%s) + $([ "$ON_DEVICE" = 1 ] && echo 600 || echo 240) ))
  while [ "$(date +%s)" -lt "$end" ]; do
    n="$(parsed_under kitnames)"
    [ "${n:-0}" -ge "$count" ] && break
    sleep 8
  done
  rows="$rows awake:${n:-0}"
  if [ "${n:-0}" -ge "$count" ]; then pass "scan: all $count names read, power state:names read at each row;$rows"
  else fail "scan: ${n:-0} of $count names read;$rows"; fi
  adb_dev shell am force-stop "$PKG"
  dev_sh "rm -rf '$(lib_folder names)/kitnames'" >/dev/null 2>&1 || true
}

# Home or "Who's watching?" is on the page: seconds it took, or nothing within $1. Asked of
# the page, so it says the same of a build from before this check.
wait_drawn() { # SECONDS
  local from; from="$(date +%s)"
  while [ $(( $(date +%s) - from )) -lt "$1" ]; do
    if [ -n "$(dev_q shell pidof "$PKG")" ] && forward_page >/dev/null 2>&1 &&
       [ "$(timeout 8 node --experimental-websocket "$scripts_dir/android-page.mjs" "$(page_port)" eval "!!document.querySelector('.top-nav,.profile-picker h1')" 2>/dev/null)" = true ]; then
      echo $(( $(date +%s) - from )); return 0
    fi
    sleep 1
  done
  return 1
}

# Cold starts, from the app's own notes (StartNote.kt): the process begun to Home drawn, and
# the longest step in between. Compare with the same device only.
check_start() {
  local times="" slow="" n steps one
  for n in $(seq 1 "${1:-5}"); do
    adb_dev shell am force-stop "$PKG"
    adb_dev shell run-as "$PKG" rm -f start-steps.txt selftest/plan.json >/dev/null 2>&1 || true
    sleep 2
    wake_for_real; front_app
    steps=""
    for _ in $(seq 1 60); do
      steps="$(dev_q shell run-as "$PKG" cat start-steps.txt || true)"
      case "$steps" in *" drawn"*) break ;; esac
      sleep 0.5
    done
    one="$(printf '%s\n' "$steps" | awk 'NF > 1 { t = $1; $1 = ""; if (!first) first = t; else if (t - last > most) { most = t - last; what = before } last = t; before = $0; if ($0 ~ / drawn$/) done = t - first } END { if (done) printf "%d|%d ms after%s", done, most, what }')"
    [ -n "$one" ] || { fail "start: run $n not drawn in 30 s; steps: $(printf '%s' "$steps" | tr '\n' ';')"; continue; }
    times="$times ${one%%|*}"; slow="${one#*|}"
  done
  [ -z "$times" ] || pass "start: drawn after$times ms; longest step of the last run: $slow"
}

# #86: leave the page running (even its "drawn" arrives), but make it paint
# nothing. Only Android sees the blank window. One OK must get a new process
# and a real picture, with the failed start in the log of the new one.
check_blankstart() {
  local before after="" reason="restart offered: page answered" colours first steps
  is_real_device && die "blankstart is for an emulator only"
  start_real
  before="$(pid_of_app "$PKG")"
  wait_page "window.__kinemaRan" || { fail "blankstart: the scripts did not run"; return; }
  page eval "document.documentElement.style.visibility = 'hidden'" >/dev/null
  for _ in $(seq 1 60); do
    dev_q shell run-as "$PKG" cat start-steps.txt | grep -q "$reason" && break
    sleep 1
  done
  steps="$(dev_q shell run-as "$PKG" cat start-steps.txt)"
  [[ "$steps" == *"$reason"* ]] ||
    { fail "blankstart: Android did not offer a restart"; return; }
  first="${steps%% *}"
  sleep 2
  adb_dev shell input keyevent 23
  for _ in $(seq 1 60); do
    after="$(pid_of_app "$PKG")"
    if [ -n "$after" ] && [ "$after" != "$before" ]; then
      # Android announces the new process before onCreate replaces the old
      # "drawn" file. A previous run can even have the same reason in its log.
      steps="$(dev_q shell run-as "$PKG" cat start-steps.txt)"
      if [[ "${steps%% *}" != "$first" && "$steps" == *" drawn"* ]]; then
        dev_q shell run-as "$PKG" cat logs/app.log | grep -q "$reason" ||
          { fail "blankstart: the new log lost the reason"; return; }
        sleep 5
        colours="$(adb_dev exec-out screencap -p | ffmpeg -loglevel error -i - -vf 'scale=96:54,format=gray' -f rawvideo - |
          python3 -I -c 'import sys; print(len(set(sys.stdin.buffer.read())))')"
        in_front && [ "$colours" -gt 1 ] || { fail "blankstart: still blank or closed"; return; }
        pass "blankstart: one OK brought the picture back; reason kept"
        return
      fi
    fi
    sleep 1
  done
  fail "blankstart: no new draw with the reason kept after OK (process $before to $after)"
}

# A start whose message never arrives (askAgain.ts): Home must come up by itself.
check_loststart() {
  local cmd lost started
  for cmd in capabilities opened_at_launch page_recovery selftest_plan list_profiles current_profile; do
    start_real
    lost="$(page lose "$cmd" once)"; started=$SECONDS
    if wait_page "document.querySelector('.top-nav') && !document.getElementById('starting')" 40; then
      lost="$(page eval 'window.kitLost')"
      if [ "$lost" = 1 ]; then pass "loststart: $cmd lost, Home up in $(( SECONDS - started )) s"
      else fail "loststart: $cmd was never lost ($lost), so this proves nothing"; fi
    else fail "loststart: $cmd lost, and no Home: $(page eval "document.getElementById('starting')?.innerText ?? 'no start screen'" 2>&1 | tr '\n' ' ')"; fi
  done
}

# The same for a film: each message its start waits for lost once (media3.ts). It must play, and the
# page must hear it: the clock it shows is the player's only when the listener is there.
check_lostfilm() {
  local row cmd a b lost before shown opens
  copy_ready
  row="$(kit_file "Kit Clip")"; [ -n "$row" ] || { fail "lostfilm: no clip in the library"; return; }
  for cmd in get_progress subtitle_files 'plugin:media3|register_listener#playback' 'plugin:media3|open' 'plugin:media3|set_paused'; do
    page lose "$cmd" once >/dev/null
    wait_page "window.__kinemaSelfTest && window.__kinemaSelfTest.screen && document.querySelector('.top-nav')" 40 || { fail "lostfilm: no Home with $cmd to lose"; continue; }
    sleep 2
    before="$(page eval 'window.kitLost')"
    open_film "$row" || { fail "lostfilm: $cmd lost, no first frame"; leave_film; continue; }
    lost=$(( $(page eval 'window.kitLost') - before ))
    sleep 4; a="$(position)"
    # The page's own clock, drawn from what it heard, not asked for; a key brings the controls up.
    page keys ArrowDown >/dev/null; sleep 1
    shown="$(page eval "document.querySelector('.player-time')?.textContent ?? 'none'")"
    sleep 3; b="$(position)"
    opens="$(dev_q logcat -d -s KinemaPerf:I | grep -c 'event=open' || true)"
    if [ "$lost" = 1 ] && [ "${b:-0}" -gt "${a:-0}" ] && [ "$shown" != none ] && [ "$shown" != "--:--" ] && [ "$shown" != "0:00" ]; then
      pass "lostfilm: $cmd lost, the film plays ($a s, then $b s) and the page shows $shown; opened $opens times"
    else fail "lostfilm: $cmd (lost: $lost), at ${a:-?} s then ${b:-?} s, the page shows $shown, opened $opens times"; fi
    leave_film
  done
}

# A start that hangs with its words up: they are a picture, and Restart Skrin must come all
# the same, once nothing has been heard for a while (OpeningPage.kt), and not before.
check_hungstart() {
  local before after="" reason="restart offered: still starting" started offered steps first
  is_real_device && die "hungstart is for an emulator only"
  start_real; started=$SECONDS
  before="$(pid_of_app "$PKG")"
  page lose list_profiles always >/dev/null
  for _ in $(seq 1 200); do
    steps="$(dev_q shell run-as "$PKG" cat start-steps.txt)"
    [[ "$steps" == *"restart offered"* ]] && break
    sleep 1
  done
  offered=$(( SECONDS - started ))
  [[ "$steps" == *"$reason"* ]] ||
    { fail "hungstart: no restart offered in $offered s; on the page: $(page eval "document.getElementById('starting')?.innerText ?? 'no start screen'" 2>&1 | tr '\n' ' ')"; return; }
  first="${steps%% *}"
  picture hungstart >/dev/null 2>&1 || true
  [ "$offered" -ge 90 ] || { fail "hungstart: offered after $offered s, too soon"; return; }
  sleep 2
  adb_dev shell input keyevent 23
  for _ in $(seq 1 60); do
    after="$(pid_of_app "$PKG")"
    steps="$(dev_q shell run-as "$PKG" cat start-steps.txt)"
    if [ -n "$after" ] && [ "$after" != "$before" ] && [[ "${steps%% *}" != "$first" && "$steps" == *" drawn"* ]]; then
      pass "hungstart: words up and nothing heard; restart offered after $offered s, one OK brought Home; photo $(win_path "$shots/hungstart.png")"
      return
    fi
    sleep 1
  done
  fail "hungstart: no Home after OK (process $before to $after)"
}

# Android changes something about the screen mid-film (a phone unfolded, another resolution):
# the same page and the same film must still be there. Where the manifest's configChanges does
# not name the change, Android makes a new window: back on Home, the sound going on behind it.
check_reconfig() {
  local row a b mark density
  copy_ready
  row="$(kit_file "Kit Clip")"; [ -n "$row" ] || { fail "reconfig: no clip in the library"; return; }
  open_film "$row" || { fail "reconfig: did not open"; return; }
  sleep 3
  page eval "window.kitMark = 'same'" >/dev/null
  density="$(dev_q shell wm density | sed -n 's/^Physical density: //p')"
  reconfig_text="$(dev_q shell settings get system font_scale)"
  adb_dev shell wm density $(( density + 40 ))
  adb_dev shell settings put system font_scale 1.15
  sleep 8
  mark="$(page eval 'String(window.kitMark)' 2>/dev/null || true)"
  a="$(position)"; sleep 3; b="$(position)"
  if [ "$mark" = same ] && [ "${b:-0}" -gt "${a:-0}" ] && picture reconfig >/dev/null; then
    pass "reconfig: density and text size changed mid-film; same page, playing on ($a s, then $b s), picture there"
  else
    fail "reconfig: page ${mark:-gone}, position ${a:-?} then ${b:-?}; photo $(win_path "$shots/reconfig.png")"
  fi
  reconfig_undo
  sleep 3
  leave_film
}
reconfig_undo() { # also at the end of a check that was stopped half way
  [ -n "${reconfig_text:-}" ] || return 0
  adb_dev shell wm density reset
  if [ "$reconfig_text" = null ]; then adb_dev shell settings delete system font_scale >/dev/null
  else adb_dev shell settings put system font_scale "$reconfig_text"; fi
  reconfig_text=""
}

# Films that are not whole: one that stops at a fifth of its size, index and all, and one with
# 300 KB of nothing at about 15 s. What is there must play, and the second go on after it.
# The first, with a place kept beyond what it can be opened at, starts over: it must not say
# that it resumed, and must keep the place.
check_broken() {
  local row a b said kept
  lib_prepare clips >/dev/null
  # A library that already has the older clips answers before the scan has reached these.
  for _ in $(seq 1 45); do
    [ "$(scanned_under "Kit Cut (2011)")" -gt 0 ] 2>/dev/null && [ "$(scanned_under "Kit Damaged (2012)")" -gt 0 ] 2>/dev/null && break
    sleep 2
  done
  copy_ready
  row="$(kit_file "Kit Cut")"; [ -n "$row" ] || { fail "broken: no cut clip in the library"; return; }
  if open_film "$row"; then
    sleep 3; a="$(position)"; sleep 3; b="$(position)"
    if [ "${b:-0}" -gt "${a:-0}" ]; then pass "broken: the film with its end missing plays ($a s, then $b s)"
    else fail "broken: the film with its end missing stands at ${a:-?} s, then ${b:-?}"; fi
  else fail "broken: the film with its end missing shows no picture; $(dev_q logcat -d -s Kinema:W | tail -1)"; fi
  leave_film
  page eval "window.__TAURI_INTERNALS__.invoke('save_progress',{fileId:${row%%|*},positionSecs:60,durationSecs:120,creditsStart:null,leaving:false}).then(()=>'ok')" >/dev/null
  if open_film "$row"; then
    said=""
    for _ in 1 2 3 4 5 6; do said="$said$(resume_said) "; sleep 0.5; done
    b="$(position)"
    leave_film; sleep 1
    kept="$(page eval "window.__TAURI_INTERNALS__.invoke('get_progress',{fileId:${row%%|*}}).then(p=>Math.round(p.position_secs))")"
    if [ "${b:-99}" -lt 30 ] && [ "${said#*Resumed}" = "$said" ] && [ "$kept" = 60 ]; then
      pass "broken: with no index it starts over ($b s), does not say it resumed, and keeps the place ($kept s)"
    else fail "broken: resumed with no index: at ${b:-?} s, said \"$said\", kept ${kept:-?} s of 60"; fi
  else fail "broken: the film with its end missing did not open at its place"; leave_film; fi
  row="$(kit_file "Kit Damaged")"; [ -n "$row" ] || { fail "broken: no damaged clip in the library"; return; }
  if open_film "$row"; then
    sleep 27; a="$(position)"; sleep 4; b="$(position)"
    if [ "${a:-0}" -ge 18 ] && [ "${b:-0}" -gt "$a" ]; then pass "broken: past the damaged place ($a s, then $b s); $(dev_q logcat -d -s Kinema:W | grep -c 'going on at') tries"
    else fail "broken: stopped at the damaged place (${a:-?} s, then ${b:-?}); $(dev_q logcat -d -s Kinema:W | tail -1)"; fi
  else fail "broken: the damaged film shows no picture"; fi
  leave_film
}

# A network drive gone for 15 s while the film needs it, then back: the film must go on by
# itself. From this computer's test share (`share`), through a proxy that can be cut.
check_netdrop() {
  local port=4451 cut="$state/cut" film a b said proxy answer
  [ -s "$HOME/.kinema-test-share" ] || { fail "netdrop: no test share here (android-bench.sh share)"; return; }
  film="$(find "$HOME/kinema-test-share/Films" -name '*.mkv' -size +100M | head -1)"
  [ -n "$film" ] || { fail "netdrop: the test share has no film over 100 MB"; return; }
  film="smb://127.0.0.1:$port/kinema-test/${film#"$HOME/kinema-test-share/"}"
  rm -f "$cut"
  python3 -I "$scripts_dir/android-cut-proxy.py" "$port" "$cut" & proxy=$!
  adb_dev reverse "tcp:$port" "tcp:$port" >/dev/null
  copy_ready
  answer="$(page eval "window.__TAURI_INTERNALS__.invoke('save_share_login',{server:'127.0.0.1:$port',user:'kinematest',password:'$(cat "$HOME/.kinema-test-share")'}).then(()=>'in',e=>'no: '+e)" 2>&1 || true)"
  adb_dev logcat -c
  page eval "window.__kinemaSelfTest.play({path:$(js_string "$film"),label:'kit',fileId:null,titleId:null})" >/dev/null
  if [ "$answer" = in ] && wait_first_frame 40; then
    sleep 3
    touch "$cut"
    # Past what is read ahead, so the film needs the drive at once.
    page eval "window.__TAURI_INTERNALS__.invoke('plugin:media3|seek',{seconds:200,relative:false,quick:true})" >/dev/null
    sleep 10
    said="$(page eval "document.body.innerText.includes('Waiting for the network share')" 2>/dev/null || true)"
    sleep 5
    rm -f "$cut"
    sleep 6
    a="$(position)"; sleep 4; b="$(position)"
    if [ "${a:-0}" -ge 190 ] && [ "${b:-0}" -gt "$a" ] && [ "$said" = true ]; then
      pass "netdrop: the drive gone 15 s, said so, playing on by itself ($a s, then $b s); first frame $(first_frame_line)"
    else
      fail "netdrop: the drive gone 15 s; position ${a:-?} then ${b:-?}, waiting said: ${said:-?}; $(dev_q logcat -d -s Kinema:W | tail -1)"
    fi
    leave_film
  else fail "netdrop: the film on the share did not open (sign-in: $answer)"; fi
  kill "$proxy" 2>/dev/null || true
  adb_dev reverse --remove "tcp:$port" >/dev/null 2>&1 || true
  rm -f "$cut"
}

# A device too busy to answer at start (#86): Skrin holds its own main thread for 14 s, right
# after its window is made and while it asks for the web engine's version (HeldStart.kt, test
# builds only). Upstream's wry gives up at 10 s, and Skrin was a black screen and then the
# launcher. No debugger: one can leave the whole app suspended, which looks like a hang.
# Android 10 and later. HOLD_MS (set inside WSL): another length, to see this check fail.
check_slowstart() {
  local ms="${HOLD_MS:-14000}" pid="" now took="" steps waited from=$SECONDS
  adb_dev shell am force-stop "$PKG"
  adb_dev shell run-as "$PKG" rm -f start-steps.txt selftest/plan.json >/dev/null 2>&1 || true
  adb_dev shell "run-as $PKG sh -c 'echo $ms > hold-start.txt'"
  front_app
  for _ in $(seq 1 30); do pid="$(dev_q shell pidof "$PKG")"; [ -n "$pid" ] && break; sleep 0.5; done
  # Again and again: with no page to be found, wait_drawn gives up early.
  while [ -z "$took" ] && [ $(( SECONDS - from )) -lt 60 ]; do
    if (wait_drawn 20) >/dev/null; then took=$(( SECONDS - from )); fi
  done
  now="$(dev_q shell pidof "$PKG")"
  steps="$(dev_q shell run-as "$PKG" cat start-steps.txt)"
  # How long the question waited, by Skrin's own log of this start.
  waited="$(dev_q shell run-as "$PKG" cat logs/app.log | grep 'the web engine answered' | tail -n 1 | sed -n 's/.*start: \([0-9]*\) ms: .*/\1/p')"
  if [[ "$steps" != *"held for $ms ms"* ]]; then fail "slowstart: the main thread was never held (a debug build with HeldStart.kt?)"
  elif [ -z "$pid" ] || [ "$now" != "$pid" ]; then fail "slowstart: main thread held $ms ms, and Skrin ended (process $pid, now '$now')"
  elif [ -z "$took" ]; then fail "slowstart: main thread held $ms ms, and no Home in $(( SECONDS - from )) s; last step: ${steps##*$'\n'}"
  elif [ "${waited:-0}" -le 10000 ]; then fail "slowstart: the web engine's version was answered after ${waited:-?} ms, so this proves nothing"
  else pass "slowstart: main thread held $ms ms, the web engine's version answered after $waited ms, Home up in $took s"; fi
  adb_dev shell run-as "$PKG" rm -f hold-start.txt
}

# A start while no drive answers (#86): Android's media provider, which serves /storage from
# Android 11, is frozen, so every read there waits for good.
check_deaddrive() {
  local provider=com.google.android.providers.media.module drive took asked
  drive="$(dev_q shell sm list-volumes public | awk '$2 == "mounted" { print $3; exit }')"
  [ -n "$drive" ] || { fail "deaddrive: no removable drive (adb shell sm set-virtual-disk true)"; return; }
  adb_dev shell appops set "$PKG" MANAGE_EXTERNAL_STORAGE allow
  start_real; sleep 5
  add_root_if_new "/storage/$drive" movies
  adb_dev shell am force-stop "$PKG"
  adb_dev shell run-as "$PKG" rm -f start-steps.txt >/dev/null 2>&1 || true
  adb_dev shell am freeze --sticky "$provider" >/dev/null || { fail "deaddrive: this Android cannot freeze a process"; return; }
  front_app
  took="$(wait_drawn 60)" || took=""
  forward_page
  asked="$(page eval "Promise.race([window.__TAURI_INTERNALS__.invoke('list_folders',{path:'/storage/$drive'}).then(()=>'answered',()=>'answered'),new Promise(r=>setTimeout(()=>r('silent'),4000))])" 2>/dev/null || true)"
  adb_dev shell am unfreeze --sticky "$provider" >/dev/null
  if [ "$asked" != silent ]; then fail "deaddrive: the drive answered, so this proves nothing ($asked)"
  elif [ -n "$took" ]; then pass "deaddrive: the drive silent, Skrin up in $took s"
  else fail "deaddrive: the drive silent and Skrin not up in 60 s"; fi
  page eval "window.__TAURI_INTERNALS__.invoke('list_library_roots').then(async r=>{for(const x of r)if(x.path==='/storage/$drive')await window.__TAURI_INTERNALS__.invoke('remove_library_root',{id:x.id})})" >/dev/null 2>&1 || true
}

# Old WebViews: does the page run, or say what is wrong? Read over the page socket.
check_webview() {
  local version text
  version="$(dev_q shell dumpsys webviewupdate | grep -m1 'Current WebView package' | sed 's/.*(//; s/).*//')"
  start_real || true
  sleep 8
  text="$(page eval "document.body.innerText.slice(0,160).replace(/\s+/g,' ')" 2>&1 || true)"
  picture webview >/dev/null 2>&1 || true
  if [ -n "$text" ]; then pass "webview $version: the screen says: $text"
  else fail "webview $version: nothing on the page; photo $(win_path "$shots/webview.png")"; fi
}

kit_check() {
  local name="${1:-}" started; started="$(date +%s)"
  [ -n "$name" ] || die "check play|subtitles|sublift|keepon|resume|seeks|walk|scan|webview|start|slowstart|blankstart|loststart|lostfilm|hungstart|deaddrive|reconfig|netdrop|broken|all|nightly"
  export adb_limit=300 # seconds
  need_tv_free "a check runs: films, keys, and the screen going dark"
  is_real_device || keep_memory_down "$(tv_of_serial "$(serial)")"
  is_debug || die "the check needs a debug build (ready; status says what is installed)"
  [ "$NO_BUILD" = 1 ] || case "$scripts_dir" in /mnt/*) ;; *) ready ;; esac
  # Silent: the music stream at 0 for the check, put back after.
  kit_vol="$(dev_q shell media volume --stream 3 --get | sed -n 's/.*volume is \([0-9]*\).*/\1/p' | head -1)"
  adb_dev shell media volume --stream 3 --set 0 >/dev/null 2>&1 || true
  echo "sound: music stream $(dev_q shell media volume --stream 3 --get | sed -n 's/.*volume is \([0-9]*\).*/\1/p' | head -1) for the check (was ${kit_vol:-unknown})"
  : > "$state/limits.log"
  trap 'screen_restore >/dev/null 2>&1 || true; reconfig_undo >/dev/null 2>&1 || true; [ -n "$kit_vol" ] && adb_dev shell media volume --stream 3 --set "$kit_vol" >/dev/null 2>&1; end_of_app_test' EXIT
  case "$name" in
    all) check_play; check_subtitles; check_resume; check_seeks; check_walk; check_scan; check_slowstart; check_reconfig; check_broken ;;
    # Films and the remote, on a slower computer than ours: nothing timed, nothing that
    # needs a network share.
    nightly) check_play; check_subtitles; check_resume; check_seeks; check_walk; check_reconfig; check_broken ;;
    slowstart|blankstart|loststart|hungstart|deaddrive) "check_$name" ;;
    broken) check_broken ;;
    start) check_start "${2:-5}" ;;
    scan) check_scan "${2:-8000}" ;;
    play|subtitles|sublift|keepon|resume|seeks|walk|webview|reconfig|netdrop|lostfilm) [ "$name" = play ] || [ "$name" = webview ] || [ -n "$(lib_query "select 1 from media_files where path like '%/kit/%' limit 1")" ] || lib_prepare clips >/dev/null; "check_$name" ;;
    *) die "no check called $name" ;;
  esac
  echo "check $name: $passed passed, $failed failed, $(( $(date +%s) - started )) s; photos in $(win_path "$shots")"
  [ "$failed" = 0 ]
}

cmd="${1:-}"; shift || true

[ "$ON_DEVICE" = 0 ] || connect_device
# Each command that changes what a real device shows asks first; see need_tv_free.
case "$cmd" in
  launch|selftest|leak|key|text|click|tap|scroll|install) need_tv_free "$cmd" ;;
  adb) need_tv_free "an adb command" ;;
esac
case "$cmd" in
  setup)
    [ -x "$sdkmanager" ] || die "Android's command-line tools are not in $ANDROID_HOME/cmdline-tools/latest (see the top of this file)"
    [ -x "$JAVA_HOME/bin/java" ] || die "no JDK at $JAVA_HOME (apt install openjdk-17-jdk-headless)"
    # Interactive on purpose: the licences are yours to accept.
    "$sdkmanager" --licenses
    [ $# -gt 0 ] || set -- tv tv9
    images=(); for t in "$@"; do images+=("$(image_of "$t")"); done
    "$sdkmanager" --install platform-tools emulator "$PLATFORM" "$BUILD_TOOLS" "$NDK" "${images[@]}"
    for t in "$@"; do make_avd "$t"; done
    [ -r /dev/kvm ] && [ -w /dev/kvm ] || echo "android-bench: /dev/kvm is not usable by $(id -un) — add it to the kvm group, then start a new session" >&2
    echo "NDK_HOME=$ANDROID_HOME/ndk/${NDK#ndk;}"
    ;;

  start)
    t="${1:-${TV_CHOICE:-tv}}"; port="$(port_of "$t")"; s="emulator-$port"
    make_avd "$t"
    mkdir -p "$state"
    if "$adb_bin" -s "$s" get-state >/dev/null 2>&1; then
      echo "$t was already running: another session may be using it (--tv tv2 is a second TV 16)" >&2
      keep_memory_down "$t"
    else
      launch_tv "$t"
    fi
    wait_booted "$t"
    echo "$s"
    ;;

  stop)
    t="${1:-${TV_CHOICE:-tv}}"; port_of "$t" >/dev/null
    stop_tv "$t"
    ;;

  build)
    # Run from the repository's root, so npx finds the project's Tauri CLI.
    cd "$build_root"
    . "$HOME/.cargo/env" 2>/dev/null || true
    # Without the debugger's line tables: they made Kinema's library 210 MB of
    # a 430 MB APK, which an old box with 1 GB free could not install over
    # the copy it had. Panics still name their functions.
    export CARGO_PROFILE_DEV_STRIP="${CARGO_PROFILE_DEV_STRIP:-debuginfo}"
    # Optimised, as a release is: unoptimised, the SMB client and its signing
    # read a NAS at about half what a 4K film needs on a 32-bit box, and the
    # film stopped every few seconds to wait. Checks stay on (debug
    # assertions, overflow), so it is still a test build.
    export CARGO_PROFILE_DEV_OPT_LEVEL="${CARGO_PROFILE_DEV_OPT_LEVEL:-2}"
    tmdb_key_for_build
    npx tauri android build --debug --target "${1:-x86_64}" --apk
    echo "$apk_dir/app-universal-debug.apk"
    ;;

  launch)
    [ -f "$apk_dir/app-universal-debug.apk" ] || die "nothing built yet (scripts/android-bench.sh build)"
    adb_dev install -r "$apk_dir/app-universal-debug.apk" >/dev/null
    adb_dev shell am force-stop com.kinema.app
    [ "${1:-}" = --fresh ] && adb_dev shell pm clear com.kinema.app >/dev/null
    adb_dev shell monkey -p com.kinema.app -c android.intent.category.LEANBACK_LAUNCHER 1 >/dev/null 2>&1
    # Kinema's own log is beside its library; a debug build lets adb read it:
    #   scripts/android-bench.sh adb shell run-as com.kinema.app cat logs/app.log
    echo started
    ;;

  selftest)
    dir="$(realpath "${1:?selftest DIR}")"; shots="${2:-6,14}"
    [ -f "$dir/plan.json" ] || die "no plan.json in $dir"
    seconds=$(python3 -c "import json,sys; print(int(json.load(open(sys.argv[1]))['seconds']))" "$dir/plan.json")
    pkg=com.kinema.app
    adb_dev shell am force-stop "$pkg"
    # Into the app's private folder through run-as: a folder adb can write
    # (/data/local/tmp) is one the app cannot list.
    adb_dev shell run-as "$pkg" rm -rf selftest
    # Through `shell`, not `exec-in`: Android 9's exec-in gives run-as no
    # stdin. `-o`: the app cannot give the files tar's owners, and need not.
    tar -C "$dir" --exclude=report.json --exclude='*.log' --exclude='*.txt' --exclude='shot-*.png' -cf - . \
      | adb_dev shell "run-as $pkg sh -c 'mkdir -p selftest && cd selftest && tar -xof -'"
    adb_dev shell monkey -p "$pkg" -c android.intent.category.LEANBACK_LAUNCHER 1 >/dev/null 2>&1
    started=$(date +%s)
    for t in ${shots//,/ }; do
      while [ $(( $(date +%s) - started )) -lt "$t" ]; do sleep 0.2; done
      adb_dev exec-out screencap -p > "$dir/shot-${t}s.png"
    done
    # The app writes the report and quits when the plan's time is up.
    # `ls`, not `test`: Android 9 has no test program for run-as to start.
    until adb_dev shell run-as "$pkg" ls selftest/report.json >/dev/null 2>&1; do
      [ $(( $(date +%s) - started )) -lt $(( seconds + 90 )) ] || { echo "android-bench: no report after $(( seconds + 90 )) s" >&2; break; }
      sleep 1
    done
    adb_dev exec-out run-as "$pkg" cat selftest/report.json > "$dir/report.json" 2>/dev/null || true
    adb_dev exec-out run-as "$pkg" cat selftest/data/logs/app.log > "$dir/app.log" 2>/dev/null || true
    # So the next start is an ordinary one; the copied library stays for reading.
    adb_dev shell run-as "$pkg" rm -f selftest/plan.json
    echo "$dir/report.json"
    ;;

  mcp)
    need_tv_free "starts Kinema as a self-test"
    start_copy "${1:-9223}"
    echo "port ${1:-9223} (serial $(serial)); when done: kinema_app {action:\"stop\"}, then scripts/android-bench.sh adb forward --remove tcp:${1:-9223}"
    ;;

  leak)
    dir="$(realpath "${1:?leak DIR [EVERY]}")"; every="${2:-20}"
    pkg=com.kinema.app
    csv="$dir/meminfo.csv"
    echo "time_s,java_heap_kb,native_heap_kb,graphics_kb,total_pss_kb,views,webviews,app_pid,app_rss_kb,app_threads,app_fds,renderer_pid,renderer_rss_kb,renderer_threads,renderer_fds" > "$csv"
    started=$(date +%s)
    # The self-test runs in the background; this watches it from the side.
    "$0" selftest "$dir" &
    bench=$!
    next=0
    while kill -0 "$bench" 2>/dev/null; do
      elapsed=$(( $(date +%s) - started ))
      if [ "$elapsed" -ge "$next" ]; then
        app="$(pid_of_app "$pkg")"; renderer="$(pid_of_renderer)"
        echo "$elapsed,$(meminfo_row "$pkg"),$app,$(proc_row "$pkg" "$app"),$renderer,$(proc_row "$pkg" "$renderer")" >> "$csv"
        next=$(( elapsed + every ))
      fi
      sleep 1
    done
    wait "$bench" || echo "android-bench: the self-test ended with an error" >&2
    echo "$csv"
    ;;

  status)
    s="$(serial)"
    "$adb_bin" -s "$s" get-state >/dev/null 2>&1 || die "$s is not running (start, or --device)"
    echo "target: $s, Android $(dev_q shell getprop ro.build.version.release), $(abi_of_target)"
    t="$(tv_of_serial "$s")"; pid=""; [ -z "$t" ] || pid="$(tv_pid "$t")"
    [ -z "$pid" ] || echo "memory: the emulator holds $(tv_memory "$pid") MB of this computer's; over $(tv_memory_max "$t" "$pid") the next start or check restarts it"
    v="$(installed_version)"
    if [ -z "$v" ]; then echo "kinema: not installed"
    else
      kind=release; is_debug && kind=debug
      echo "kinema: $v $kind, updated $(dev_q shell dumpsys package "$PKG" | sed -n 's/^ *lastUpdateTime=//p' | head -1)"
      [ "$kind" = debug ] && echo "matching: only with a key built in (~/.kinema-tmdb-key) or entered in Settings; page access yes" || echo "matching: its own key; page access no"
      lib_show
    fi
    screen_cmd show
    in_front && echo "front: Kinema" || echo "front: another app"
    ;;

  ready) ready "$@" ;;

  lib)
    case "${1:-show}" in
      show) lib_show ;;
      prepare) need_tv_free "Kinema closes, files are copied, and it opens again"; shift; lib_prepare "$@" ;;
      clean) need_tv_free "Kinema closes"; lib_clean ;;
      query) is_debug || die "a release build's library cannot be read from here"; lib_query "$2" ;;
      *) die "lib prepare [clips|names COUNT|big] | clean | show | query 'SQL'" ;;
    esac
    ;;

  picture) picture "${1:-now}" ;;

  play)
    need_tv_free "a film plays"
    by_keys=0; [ "${1:-}" = --keys ] && { by_keys=1; shift; }
    name="${1:-Kit Clip}"
    adb_dev logcat -c
    if [ "$by_keys" = 0 ] && is_debug; then
      start_copy
      wait_page "window.__kinemaSelfTest" || die "the self-test hooks did not come up"
      row="$(lib_query "select id, path from media_files where path like '%$name%.mkv' and missing=0 limit 1")"
      [ -n "$row" ] || die "no file called '$name' in the library: lib prepare"
      page eval "window.__kinemaSelfTest.play({path:$(python3 -I -c 'import json,sys;print(json.dumps(sys.argv[1]))' "${row#*|}"),label:'kit',fileId:${row%%|*},titleId:null})" >/dev/null
    else
      # Search works from anywhere; Kinema reopens on the last screen, not Home, and
      # Home's Play points at whatever is newest.
      start_real
      sleep 8
      adb_dev shell input keyevent 19 19 19 19 19 19 19 19 21 21 21 21 21 21 22 22 22 22 66
      sleep 2
      adb_dev shell input text "$(printf '%s' "${name%% *}" | tr 'A-Z' 'a-z')"
      sleep 3
      # An on-screen keyboard covers the results and takes the keys. Back closes it; only then.
      dev_q shell dumpsys input_method | grep -q 'mInputShown=true' && { adb_dev shell input keyevent 4; sleep 1; }
      adb_dev shell input keyevent 20 20 20 20 20 66
      sleep 2
      adb_dev shell input keyevent 66
    fi
    wait_first_frame 60 || { picture play || true; die "no first frame in 60 s"; }
    echo "player: first frame, $(first_frame_line)"
    sleep 4
    picture play
    ;;

  check) kit_check "$@" ;;

  measure)
    need_tv_free "the measure opens and closes Kinema"
    KINEMA_ANDROID_SERIAL="$(serial)" bash "$scripts_dir/android-measure.sh" "$@"
    ;;

  screen) screen_cmd "$@" ;;

  page) forward_page; page "$@" ;;


  info)
    echo "device:  $(serial)"
    echo "android: $(adb_dev shell getprop ro.build.version.release | tr -d '\r') (API $(adb_dev shell getprop ro.build.version.sdk | tr -d '\r'))"
    echo "model:   $(adb_dev shell getprop ro.product.model | tr -d '\r')"
    echo "abi:     $(adb_dev shell getprop ro.product.cpu.abilist | tr -d '\r')"
    echo "screen:  $(adb_dev shell wm size | tr -d '\r' | sed 's/.*: //') at $(adb_dev shell wm density | tr -d '\r' | sed 's/.*: //') dpi"
    echo "tv:      $(adb_dev shell pm has-feature android.software.leanback | tr -d '\r')"
    echo "webview: $(adb_dev shell dumpsys webviewupdate | tr -d '\r' | grep -m1 'Current WebView package' | sed 's/.*(//; s/).*//')"
    ;;

  key)
    [ $# -gt 0 ] || die "which keys? (UP DOWN LEFT RIGHT OK BACK HOME MENU PLAY_PAUSE, or any KEYCODE_ name)"
    codes=()
    for k in "$@"; do
      case "$k" in
        UP|DOWN|LEFT|RIGHT) codes+=("KEYCODE_DPAD_$k") ;;
        OK|CENTER) codes+=(KEYCODE_DPAD_CENTER) ;;
        BACK|HOME|MENU|ENTER|ESCAPE|SPACE) codes+=("KEYCODE_$k") ;;
        PLAY_PAUSE|PLAY|PAUSE|STOP|NEXT|PREVIOUS|FAST_FORWARD|REWIND) codes+=("KEYCODE_MEDIA_$k") ;;
        KEYCODE_*) codes+=("$k") ;;
        *) die "unknown key '$k'" ;;
      esac
    done
    # Sent from the remote's source, as a TV box's remote would send them.
    adb_dev shell input dpad keyevent "${codes[@]}"
    ;;

  text)
    # `input text` takes %s for a space.
    adb_dev shell input keyboard text "$(printf '%s' "$*" | sed 's/ /%s/g')"
    ;;

  click)  [ $# -eq 2 ] || die "click X Y"; adb_dev shell input mouse tap "$1" "$2" ;;
  tap)    [ $# -eq 2 ] || die "tap X Y"; adb_dev shell input touchscreen tap "$1" "$2" ;;
  scroll)
    [ $# -eq 3 ] || die "scroll X Y DY"
    adb_dev shell input mouse scroll "$1" "$2" --axis "VSCROLL,$3"
    ;;

  shot)
    [ $# -eq 1 ] || die "shot FILE.png"
    adb_dev exec-out screencap -p > "$1"
    [ -s "$1" ] || die "the photo is empty"
    echo "$1"
    ;;

  install) [ $# -eq 1 ] || die "install FILE.apk"; adb_dev install -r "$1" ;;

  log)
    if [ $# -eq 1 ]; then adb_dev logcat -d -v threadtime > "$1"; echo "$1"
    else adb_dev logcat -d -v threadtime; fi
    ;;

  adb) adb_dev "$@" ;;

  share)
    # A network share on this computer (Samba), for netshare.rs's tests and
    # for Kinema in the emulator: share `kinema-test`, folder ~/kinema-test-share,
    # account `kinematest` with a made-up password kept in ~/.kinema-test-share.
    # Videos named here are copied in as a film each. Asks for sudo once.
    folder="$HOME/kinema-test-share"
    login="$HOME/.kinema-test-share"
    command -v smbd >/dev/null || sudo apt-get install -y samba smbclient
    if [ ! -f "$login" ]; then
      (umask 077; head -c 18 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' > "$login")
    fi
    id kinematest >/dev/null 2>&1 || sudo useradd -M -s /usr/sbin/nologin kinematest
    printf '%s\n%s\n' "$(cat "$login")" "$(cat "$login")" | sudo smbpasswd -a -s kinematest >/dev/null
    mkdir -p "$folder/Films"
    # Samba reads as kinematest: it needs to pass through the home folder.
    chmod o+x "$HOME"
    chmod o+rx "$folder" "$folder/Films"
    for v in "$@"; do
      name="$(basename "${v%.*}")"
      mkdir -p "$folder/Films/$name"
      [ -e "$folder/Films/$name/$(basename "$v")" ] || cp "$v" "$folder/Films/$name/"
    done
    chmod -R o+rX "$folder"
    if ! grep -q '^\[kinema-test\]' /etc/samba/smb.conf; then
      printf '\n[kinema-test]\n   path = %s\n   read only = yes\n   valid users = kinematest\n' "$folder" \
        | sudo tee -a /etc/samba/smb.conf >/dev/null
    fi
    # The same folder for guests, as a NAS that lets anyone in has it
    # (Samba's `map to guest = bad user`, Ubuntu's default, makes one a guest).
    if ! grep -q '^\[kinema-guest\]' /etc/samba/smb.conf; then
      printf '\n[kinema-guest]\n   path = %s\n   read only = yes\n   guest ok = yes\n' "$folder" \
        | sudo tee -a /etc/samba/smb.conf >/dev/null
    fi
    sudo service smbd restart >/dev/null 2>&1 || sudo smbd -D
    echo "share: smb://127.0.0.1/kinema-test (the emulator: smb://10.0.2.2/kinema-test;"
    echo "       a device over adb: 'adb reverse tcp:4450 tcp:445', then smb://127.0.0.1:4450/kinema-test)"
    echo "       smb://127.0.0.1/kinema-guest is the same folder, for a guest"
    echo "tests: KINEMA_TEST_SHARE=smb://127.0.0.1/kinema-test KINEMA_TEST_SHARE_USER=kinematest \\"
    echo "       KINEMA_TEST_GUEST_SHARE=smb://127.0.0.1/kinema-guest \\"
    echo "       KINEMA_TEST_SHARE_PASSWORD=\"\$(cat $login)\" cargo test"
    ;;

  *) sed -n '2,/^set -eu/p' "$0" | sed '$d; s/^# \{0,1\}//'; [ -z "$cmd" ] || exit 1 ;;
esac

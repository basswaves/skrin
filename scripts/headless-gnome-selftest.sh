#!/usr/bin/env bash
# Run a self-test plan inside a headless GNOME Shell: GNOME's own window
# rules (Skrin's window drawing its own title bar, mpv full screen over it)
# with no window on any screen, so nothing reaches the person at the computer.
#
#   scripts/headless-gnome-selftest.sh <plan.json> [pointer] [scale]
#
#   pointer  GNOME's own pointer, "seconds:what ..." with what one of
#            x,y (move there), down, up, click (down and up at once, as a
#            touchpad tap comes). Positions in the screen's pixels — at scale
#            2 that is 2760,1720 for what is 1380,860 at scale 1.
#   scale    the screen's scale (default 1; 2 for a HiDPI screen).
#
# The screen is 1600×900 times the scale, or KINEMA_HEADLESS_SIZE. A photo of
# it is taken at 12.5 s (shot.png beside the plan) and the windows' places are
# written to windows.txt. Another libmpv: LD_LIBRARY_PATH to its folder (an
# mpv older than 0.38 cannot scale the page, and Skrin then fills the screen
# with its own window instead, which hides GNOME's own behaviour).
#
# Everything else is scripts/selftest.sh's: the plan's data/ folder is the
# library copy, and report.json lands beside the plan.
#
# Needs: gnome-shell (46 was used), python3-gi, bc.
set -u

plan="$(realpath "$1")"
pointer="${2:-}"
scale="${3:-1}"
dir="$(dirname "$plan")"
root="$(cd "$(dirname "$0")/.." && pwd)"
size="${KINEMA_HEADLESS_SIZE:-$((1600 * scale))x$((900 * scale))}"
seconds=$(python3 -c "import json,sys; print(int(json.load(open(sys.argv[1]))['seconds']))" "$plan")
socket="kinema-gnome-$$"

# The screen's scale, through Mutter's own display settings.
cat > "$dir/gnome-scale.py" <<'PY'
import sys
from gi.repository import Gio, GLib
bus = Gio.bus_get_sync(Gio.BusType.SESSION)
def call(method, args, rtype):
    return bus.call_sync('org.gnome.Mutter.DisplayConfig', '/org/gnome/Mutter/DisplayConfig',
                         'org.gnome.Mutter.DisplayConfig', method, args,
                         GLib.VariantType(rtype) if rtype else None, Gio.DBusCallFlags.NONE, -1, None)
serial, monitors, _, _ = call('GetCurrentState', None,
    '(ua((ssss)a(siiddada{sv})a{sv})a(iiduba(ssss)a{sv})a{sv})').unpack()
(conn, _, _, _), modes, _ = monitors[0]
mode = next(m for m in modes if m[6].get('is-current'))
call('ApplyMonitorsConfig', GLib.Variant('(uua(iiduba(ssa{sv}))a{sv})',
     (serial, 1, [(0, 0, float(sys.argv[1]), 0, True, [(conn, mode[0], {})])], {})), None)
PY

# GNOME's pointer: a virtual device of GNOME Shell's own (--unsafe-mode).
cat > "$dir/gnome-pointer.sh" <<DRIVE
ev() { gdbus call --session --dest org.gnome.Shell --object-path /org/gnome/Shell --method org.gnome.Shell.Eval "\$1"; }
start=\$(date +%s.%N)
at() { while [ "\$(echo "\$(date +%s.%N) - \$start < \$1" | bc)" = 1 ]; do sleep 0.05; done; }
ev 'const C = imports.gi.Clutter; global._vp = C.get_default_backend().get_default_seat().create_virtual_device(C.InputDeviceType.POINTER_DEVICE); "pointer"'
button() { ev "const C = imports.gi.Clutter; global._vp.notify_button(imports.gi.GLib.get_monotonic_time(), C.BUTTON_PRIMARY, C.ButtonState.\$1); '\$1'"; }
for p in $pointer; do
  t=\${p%%:*}; w=\${p#*:}; at \$t
  case "\$w" in
    down) button PRESSED ;;
    up) button RELEASED ;;
    click) button PRESSED; button RELEASED ;;
    *) ev "global._vp.notify_absolute_motion(imports.gi.GLib.get_monotonic_time(), \${w%,*}, \${w#*,}); 'move \$w'" ;;
  esac
done
at 12.5
ev "global.get_window_actors().map(a => { const w = a.meta_window; const r = w.get_frame_rect(); return w.get_wm_class() + ' ' + r.x + ',' + r.y + ' ' + r.width + 'x' + r.height + ' fullscreen=' + w.is_fullscreen() + ' own-title-bar=' + w.is_client_decorated(); }).join(' | ')" > "$dir/windows.txt"
gdbus call --session --dest org.gnome.Shell --object-path /org/gnome/Shell/Screenshot --method org.gnome.Shell.Screenshot.Screenshot false true "$dir/shot.png" > /dev/null
DRIVE

# WSL's route to the real graphics card, as selftest.sh sets it (GOTCHAS).
[ -d /usr/lib/wsl/lib ] && export GALLIUM_DRIVER="${GALLIUM_DRIVER:-d3d12}"
unset DISPLAY WAYLAND_DISPLAY
timeout $(( seconds + 60 )) dbus-run-session -- bash -c "
  gnome-shell --headless --wayland --no-x11 --unsafe-mode --virtual-monitor $size \
    --wayland-display $socket > '$dir/compositor.log' 2>&1 &
  sleep 6
  gdbus call --session --dest org.gnome.Shell --object-path /org/gnome/Shell \
    --method org.gnome.Shell.Eval 'Main.overview.hide()' > /dev/null
  [ $scale = 1 ] || python3 '$dir/gnome-scale.py' $scale
  bash '$dir/gnome-pointer.sh' > '$dir/pointer.log' 2>&1 &
  WAYLAND_DISPLAY=$socket GDK_BACKEND=wayland bash '$root/scripts/selftest.sh' '$plan' > '$dir/headless-inner.log' 2>&1
  kill %1" >> "$dir/compositor.log" 2>&1
tail -n 1 "$dir/headless-inner.log"

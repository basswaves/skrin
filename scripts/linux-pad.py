#!/usr/bin/env python3
"""A game controller made by the kernel (uinput), for a computer with none plugged in.

  sudo python3 scripts/linux-pad.py "8:y 10:right,2 14:b"

Each item is seconds:control[,seconds held] from the start; without a hold a
press lasts 0.12 s. Controls: a b x y lb rb up down left right (the D-pad), and
stick-up, stick-down, stick-left, stick-right, stick-aslant (left and a little
up). The pad says it is an Xbox 360 controller, which every library knows. It
is plugged in at once and taken away 2 s after the last press. Prints the time
of each press, for reading beside app.log. Used by docs/GOTCHAS.md, "WebKit
tells the page nothing of a controller while another window is in front".
"""
import fcntl
import os
import struct
import sys
import time

EV_SYN, EV_KEY, EV_ABS = 0, 1, 3
KEYS = {"a": 0x130, "b": 0x131, "x": 0x133, "y": 0x134, "lb": 0x136, "rb": 0x137}
OTHER_KEYS = [0x13A, 0x13B, 0x13C, 0x13D, 0x13E]
# Axis: (lowest, highest). Sticks, triggers, D-pad.
AXES = {0: (-32768, 32767), 1: (-32768, 32767), 2: (0, 255), 3: (-32768, 32767),
        4: (-32768, 32767), 5: (0, 255), 16: (-1, 1), 17: (-1, 1)}
MOVES = {"left": [(16, -1)], "right": [(16, 1)], "up": [(17, -1)], "down": [(17, 1)],
         "stick-left": [(0, -32768)], "stick-right": [(0, 32767)],
         "stick-up": [(1, -32768)], "stick-down": [(1, 32767)],
         "stick-aslant": [(0, -32768), (1, -26000)]}

UI_SET_EVBIT, UI_SET_KEYBIT, UI_SET_ABSBIT = 0x40045564, 0x40045565, 0x40045567
UI_DEV_SETUP, UI_ABS_SETUP = 0x405C5503, 0x401C5504
UI_DEV_CREATE, UI_DEV_DESTROY = 0x5501, 0x5502


def main():
    presses = []
    for item in sys.argv[1].split():
        at, what = item.split(":")
        control, _, hold = what.partition(",")
        if control not in KEYS and control not in MOVES:
            sys.exit(f"no control named {control}")
        presses.append((float(at), control, float(hold or 0.12)))

    pad = os.open("/dev/uinput", os.O_WRONLY | os.O_NONBLOCK)
    for kind in (EV_KEY, EV_ABS):
        fcntl.ioctl(pad, UI_SET_EVBIT, kind)
    for key in [*KEYS.values(), *OTHER_KEYS]:
        fcntl.ioctl(pad, UI_SET_KEYBIT, key)
    for axis, (low, high) in AXES.items():
        fcntl.ioctl(pad, UI_SET_ABSBIT, axis)
        fcntl.ioctl(pad, UI_ABS_SETUP, struct.pack("<Hxx6i", axis, 0, low, high, 0, 0, 0))
    fcntl.ioctl(pad, UI_DEV_SETUP, struct.pack("<HHHH80sI", 3, 0x045E, 0x028E, 0x0110, b"Microsoft X-Box 360 pad", 0))
    fcntl.ioctl(pad, UI_DEV_CREATE)

    def send(*events):
        for kind, code, value in [*events, (EV_SYN, 0, 0)]:
            os.write(pad, struct.pack("@llHHi", 0, 0, kind, code, value))

    def put(control, down):
        if control in KEYS:
            send((EV_KEY, KEYS[control], int(down)))
        elif control.startswith("stick"):
            # A real stick passes the places between, one axis after the other.
            for part in (0.4, 1) if down else (0.4, 0):
                for axis, value in MOVES[control]:
                    send((EV_ABS, axis, int(value * part)))
                    time.sleep(0.008)
        else:
            send(*[(EV_ABS, axis, value if down else 0) for axis, value in MOVES[control]])

    steps = sorted([(at, c, True) for at, c, _ in presses] + [(at + h, c, False) for at, c, h in presses],
                   key=lambda s: s[0])
    start = time.time()
    for at, control, down in steps:
        time.sleep(max(0, start + at - time.time()))
        put(control, down)
        print(f"{time.time():.2f} {control} {'down' if down else 'up'}", flush=True)
    time.sleep(2)
    fcntl.ioctl(pad, UI_DEV_DESTROY)


main()

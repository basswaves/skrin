#!/usr/bin/env bash
# Short generated clips of the newer formats (round 18 B): VVC, AV1 (plain,
# film grain, HDR10), VP9 HDR10, 12-bit, 4:4:4, 4:2:2, ProRes, APV. Test
# pattern only, 2 s each, no sound. Needs an ffmpeg with libvvenc, libsvtav1,
# libvpx-vp9, libx265, libx264, prores_ks and liboapv; a missing encoder skips
# its clip and says so.
# Usage: scripts/make-format-clips.sh <folder>
set -u
dir="${1:?folder}"; mkdir -p "$dir"
src="testsrc2=size=640x360:rate=24"
hdr="setparams=color_primaries=bt2020:color_trc=smpte2084:colorspace=bt2020nc,format=yuv420p10le"
make() { # name filter encoder-args...
  local name="$1" vf="$2"; shift 2
  ffmpeg -v error -y -f lavfi -i "$src" -t 2 -vf "$vf" "$@" "$dir/$name" 2>/dev/null \
    && echo "made $name" || { echo "SKIP $name (encoder missing)"; rm -f "$dir/$name"; }
}
make vvc-10bit.mkv format=yuv420p10le -c:v libvvenc -preset faster
make vvc-hdr10.mkv "$hdr" -c:v libvvenc -preset faster
make av1-8bit.mkv format=yuv420p -c:v libsvtav1
make av1-film-grain.mkv format=yuv420p -c:v libsvtav1 -svtav1-params film-grain=8
make av1-hdr10.mkv "$hdr" -c:v libsvtav1
make vp9-hdr10.webm "$hdr" -c:v libvpx-vp9 -deadline realtime
make hevc-12bit.mkv format=yuv420p12le -c:v libx265 -x265-params log-level=error
make h264-444.mkv format=yuv444p -c:v libx264
make hevc-422-10bit.mkv format=yuv422p10le -c:v libx265 -x265-params log-level=error
make prores-422.mov format=yuv422p10le -c:v prores_ks
make apv-422.mkv format=yuv422p10le -c:v liboapv

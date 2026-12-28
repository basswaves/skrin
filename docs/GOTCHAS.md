# Gotchas

Every entry here cost a real debugging round. Most share a shape: **the code was
correct and simply never ran, or failed silently in a place with no visible output.**
Read this before touching the player.

An entry describes a trap that is **still there** — in a library, a system, a
tool, or the shape of this code. When the trap goes away (a fix that makes it
impossible, an upgrade, the code it lived in removed), the entry goes too, and
the story of the fix belongs in HISTORY.md. A bug that was fixed and cannot
come back is not a gotcha. Last checked entry by entry against the code on
2026-10-16.

---

## libmpv / tauri-plugin-libmpv

### `getProperty(..., 'node')` crashes the whole process

Reading `track-list` in `node` format kills the app with
`STATUS_ACCESS_VIOLATION` (0xc0000005). The node format deserialises a nested
array-of-maps across the FFI boundary; every flat scalar format is stable.

**Do:** read `track-list/count`, then `track-list/N/type`, `track-list/N/id`,
`track-list/N/lang` … as scalars. See `readTracks` in `src/player/engine.ts`.

This is a property of the *format*, not of `track-list`. Every other list-shaped
property is the same trap: `chapter-list`, `playlist`, `vo-passes`,
`demuxer-cache-state`. `readChapters` (engine.ts) reads `chapters` for the count
and then `chapter-list/N/time` and `chapter-list/N/title` as scalars, for exactly
this reason. `src/player/stats.ts` is scalars throughout; its one list,
`vo-passes`, is read as a string (below).

The crash is silent from JS — no exception, the process just dies. Symptom: exit code
5 / `STATUS_ACCESS_VIOLATION` shortly after an action, nothing in the console.

Since 2026-12-11 every property Skrin reads is in `src/player/mpvProps.ts` with
its format, scalars only; a test there fails on a `node` entry.

### `vo-passes` has no sub-properties

`vo-passes/fresh/count`, `vo-passes/fresh/0/desc` and the like answer "error
accessing property" on every mpv build, gpu-next included, which does measure
its passes. Unlike `track-list`, the property implements only a whole read
(`mp_property_vo_passes` refuses the sub-key action, and mpv has no generic
fallback). The stats panel read it that way for months and showed "not
reported by this VO" while the passes were there.

**Do:** read `vo-passes` in `string` format. mpv prints a node property as its
JSON (`{"fresh":[{"desc","last","avg","peak","count","samples"}],"redraw":[…]}`,
times in nanoseconds) — a flat string across the FFI boundary, not the node
format above. `parseRenderPasses` in `stats.ts`. Before reading any other list
property by index, check that it accepts sub-paths.

### `sid` / `aid` fail in **both** directions

They are choice-style properties (`auto` / `no` / an integer), and the typed property
API cannot express that either way. This bit twice — once writing, once reading.

```ts
await setProperty('sid', 3);              // fails: -2 M_PROPERTY_NOT_IMPLEMENTED
await getProperty('sid', 'int64');        // throws: unsupported format
await command('set', ['sid', String(3)]); // works
// reading: take it from the track list's own `selected` flags
```

JS numbers always cross as `MPV_FORMAT_DOUBLE`, which those handlers don't implement.
Booleans map fine to flags; plain numeric properties like `volume` are fine.

Since 2026-12-11 every change goes through `mpvSet` (engine.ts), which sends
mpv's `set` command as text for every property, so the trap cannot recur.

### `secondary-sid` carries over to the next file as a number

Like `sid`, mpv keeps `secondary-sid` as a track number for the next file,
where it picks whatever track happens to have that number. So it is set on
every file, `no` included, never left alone because "nothing is chosen".
Set it through `command('set', ['secondary-sid', ...])`, as with `sid` above;
the typed property API sends a double and fails.

### Observed properties are registered once, at init

Only properties in the init config's `observedProperties` ever emit change events, and
mpv initialises **once per window** (guarded on `window.__mpvInit`). Adding one later
does nothing until the app fully restarts — HMR cannot re-init mpv.

This is invisible: the new `case` looks right, nothing errors, events simply never
arrive. It cost a full round on next-episode autoplay while mpv's log proved the file
was ending (`EOF code: 4`).

**Do:** add the property to `observedProperties` in `engine.ts` and test it only
after a full restart of the app — that is how `eof-reached` is heard now. Where a
value is wanted only while something is on screen, polling with `getProperty` is
the simpler answer, and the stats panel does that (once a second, while open).

### `keep-open=yes` means `end-file` never fires

`keep-open` holds the last frame instead of closing the file — which is what you want
visually. But then mpv emits **no `end-file` event** at the end of playback.
`eof-reached` is the property that fires.

### At the end of a file `keep-open` pauses, late, and stays paused

At the end mpv sets `pause` to yes itself — heard *after* `eof-reached`, so after
anything the end started (the Up next count took it for the viewer's pause and
held every natural end). And there it stays paused whatever it is told: a pause
key at the end changes nothing mpv reports. A new file undoes it. The fake mpv
passed all of this until it did both (round 12b, GitHub #29). **Do:** a pause at
the very end is mpv's; act on the viewer's *request* (`togglePause`), not on
the `pause` property, where the end is involved (`useUpNext.ts`).

### mpv init aborts on one bad option, silently

Options are applied in order; a rejected option aborts `mpv_initialize()`. The window
then renders transparent (no video surface) with no error anywhere.

**Do:** keep `log-file` and `msg-level` **first** in the options object so failures are
always recorded. Keep build-dependent options (tone mapping, gamut) out of the init set
and apply them individually *after* startup — losing one refinement beats losing the
player. `tone-mapping-mode` is exactly such a case: this libplacebo build returns
`M_PROPERTY_UNKNOWN` for it.

### `video-params/pixelformat` reports `d3d11` under hardware decode

It is the *surface* type, not the frame format. The real one is
`video-params/hw-pixelformat` (`p010`, `nv12`, …). Reading only the first gives
a plausible-looking value that silently loses the bit depth and makes every
subsampled source test as not subsampled — which is exactly the sort of wrong
answer a diagnostic panel must not give.

**Do:** prefer `hw-pixelformat`, fall back to `pixelformat`.
`pixelFormatOf()` in engine.ts does it (2026-12-11).

### A chapter with no title is titled "(unnamed)"

`chapter-list/N/title` for a chapter the file gives no title does not fail
or come back empty: mpv answers its own placeholder, the text `(unnamed)`
(ffprobe shows no title on the same chapter). Code that names a missing title
itself ("Chapter 2") never runs, and the chapter list and the seek bar said
"(unnamed)". The mock answered null, so every test passed; a real run on a
generated clip found it (round 12b).

**Do:** treat exactly `(unnamed)` as no title (`engine.ts` readChapters); the
mock answers as mpv does (`fakeMpv.ts`).

### `osd-dimensions` is the surface, not the video

It includes the letterbox margins, so comparing the source resolution against it
describes an image the frame was never drawn at. A 3840×1600 scope master in a
2560×1600 window reported "downscale 1.000×" — wrong, and self-contradictory
enough to notice; a 16:9 source in the same window reported 1.481× instead of
1.333×, which is wrong and looks perfectly reasonable.

**Do:** subtract `osd-dimensions/ml|mr|mt|mb` to get the rectangle the video is
actually scaled into.

### `video-aspect-override` is the whole frame's shape, not the cropped picture's

With `video-crop` cutting one eye out of a half side-by-side 3D file, the
natural reading is "override = the shape the eye should be shown at" (16:9).
mpv applies the override to the **uncropped** frame and crops after: the
1920×1080 file came out 960×1080, the eye as squashed as before
(`video-out-params/dw` 960). The fake mpv took the value without comment, so
every unit and e2e test passed; the real player found it (round 13 A).

**Do:** give the frame's shape that leaves the crop at the wanted shape — the
eye's aspect × (frame width ÷ crop width) × (crop height ÷ frame height):
twice the eye for side by side, half for top and bottom (`stereo.ts`
`frameAspect`). Check `video-out-params/dw|dh` on the real player.

### A user shader's `target_size` is the size drawn on screen, not the pass's

The 3D layout shader (`stereoOutput.ts`) resizes `MAIN` with `//!WIDTH 1920`
/ `//!HEIGHT 2205` and placed each output pixel by `HOOKED_pos * target_size`.
On the real player the frame came out all left eye, zoomed 2×: `target_size`
was the picture's size in the window (~940×1080), not the pass's 1920×2205.
The shader compiled, the fake mpv never runs shaders, every test passed.
**Do:** write the pass's own size into the shader (`HOOKED_pos * vec2(1920.0,
2205.0)`), and look at the real player's picture (`kinema_screenshot`).

`video-out-params/dw|dh` after the layout is mpv's nominal size at the
override's shape (3840×4410 for a 3840-wide file at 1920:2205), not the
pixels drawn: the hooked 1920×2205 texture is scaled into that rectangle,
1:1 on a 1920×2205 screen.

### The bundled libmpv has no `stereo3d` filter

`vf=lavfi=[stereo3d=sbsl:ml]`, the usual answer for "show one eye", is
refused: `No such filter: 'stereo3d'` (a GPL ffmpeg filter; the bundled build
leaves it out). `set vf` still answers success — only `mpv.log` says the graph
failed and the picture is unchanged. Linux systems' mpv may have it; do not
rely on it. mpv itself does read the stream's stereo tag
(`video-params/stereo-in`, e.g. `sbs2l`).

### Peak-luminance properties report 0 rather than going absent

`video-params/sig-peak` and `max-luma` both read `0` on SDR content, so a
null-check passes them straight through and the panel confidently states
"0.00× SDR white". Treat non-positive as absent, and gate on the transfer
function instead.
`peakOf()` in engine.ts does it (2026-12-11).

### Dropped frames the graphics card did not cause

`frame-drop-count` counts every frame the video output left out, for any
reason. A 59.94 fps film on a screen left at 30 Hz drops every second frame
by design: 1786 in one film, with `decoder-frame-drop-count` and
`vo-delayed-frame-count` both 0. A film decoded in software
(`hwdec-current=no`) on a slow processor reaches the output late, and the
output drops it there, so `decoder-frame-drop-count` can stay 0 even when the
decoder is the limit. Read as "the graphics card fell behind", both stepped a
player down for good (A3-03). **Do:** take the frames the screen cannot show
(film rate above `display-fps`) off before counting, and treat drops under
software decoding or with decoder drops as not the card's
(`stepDown.ts` `judgeWindow`).

### The verbose log answers rendering questions that reasoning cannot

`msg-level=all=v` records what libplacebo *did*, not what it was asked to do:
the shader dump names each pass (`pl_shader_sigmoidize`), `Dithering to 10 bit
depth` confirms `dither-depth=auto` resolved, `Assuming 59.972000 FPS for
display sync` against `Container reported FPS: 23.976024` is the whole 3:2
judder story, and `Set property: X -> 1` proves each post-init option landed.
The audio chain prints `[af] [in]`/`[out]`, which is how a silent 5.1 → 2.0
downmix was found.

**Do:** read `mpv.log` before theorising about the rendering path. Every claim
in the stats panel was checked against it first.

### Clearing an observed property in React does not clear it

The player used to null `timePos` and `duration` when the target changed,
with a comment explaining that this stopped the previous file's position
leaking into the new one. It does not, and cannot: **both are observed properties**, so mpv pushes
the outgoing file's values straight back in — `loadfile` has not taken effect
yet, so the old file is still open and still reporting. The React state is
correct for a few milliseconds and then overwritten by the thing it was
protecting against.

This stayed invisible for as long as credits markers were guesses. A *measured*
credits marker exposed it immediately: the incoming episode's credits start
(~1360 s) was compared against the outgoing episode's position (~1400 s), the
segment read as active, and the Up next card was raised. Nothing ever lowered
it, because the offer effect only ever *sets* — so the card sat on top of a
freshly started episode for its entire duration.

**Do:** gate on whether the file mpv has open is the one you think it is. In
`session.ts` that is `open`: false on a new target, true only once this file's
own position has been read — and `active` returns null until then, one check
covering the Skip button, automatic mode and the Up next offer. It lives in a
reducer, not in React state plus a ref mirror for the mpv handlers: the mirror
is how the two used to disagree for a tick.

**The flag is not enough on its own either**, and the second attempt is the
instructive one. `file-loaded` and the property pushes arrive **on one channel,
in order** (an earlier version of this entry said two channels; the plugin's
source says otherwise) — but the `file-loaded` handler is asynchronous, and
pushes keep arriving while it awaits, so the flag flipped true while the last
push still described the outgoing file.

**Do:** on `file-loaded`, *ask* for `time-pos` and `duration` with `getProperty`
rather than waiting to be told, and ignore the pushes entirely until the file
is open. Dropping the pushes alone is not safe — `duration` may only be emitted
once per file, and a dropped one never comes back.

**And ask for `path` as well.** A `file-loaded` from the *outgoing* file can
land just after the new target's reset — press Next twice while an episode is
loading — and taking its position as the new episode's is the original bug by
another route. `openedFile.ts` says which film is open, by the load and not by
mpv's `path` (next entry), and `filmStart.ts` leaves an event for any other film
alone (an answer that cannot be read is let through, since refusing it would
leave the file never able to open). Seen in the mock: the
log says `file-loaded for …E03, not …E04: left alone`.

**And open it early in that handler, not late.** It was placed after
`applyPrefs`, the `video-sync` write and `readChapters`, so any one of them
throwing left the file permanently unable to raise a Skip button — with no error
visible anywhere except a missing button.

### The end of a file is not the end of the film

A half-copied file, one filled only partly, and one whose reads start to fail
all end with `eof-reached`, as a finished film does. Only the position says so,
and it has three traps, all measured on clips cut at 35 %:

- An **MP4 opened (`start=`) beyond the cut** reports `time-pos` equal to the
  whole length, with `eof-reached`, and nothing played. Taken as it comes, that
  is a finished film. A Matroska file there goes back to where the cut is.
  And for up to half a second the place asked for stands on screen as if it
  were being watched: offer nothing there until something has played
  (`playedPlace.waiting`), or Skip intro flashes ahead of the card.
- After a **seek beyond the cut** the pushed `time-pos` is the place asked for,
  until the end arrives. Ask for the position at the end; never use the last push.
  A save in between must not take it either where it would tick the film, as a tick
  is never taken back (`placeToSave`).
- **Media3 cannot open a cut Matroska file at a place**: its index was in the
  missing part, so it starts from 0 without a word, and the save every few
  seconds then wrote 0:01 over the person's place.

A cut `.ts` gives its cut length as its `duration`, so its position is right at
the end. **Do:** go through `playedPlace.ts` for "is this the end" and for what
to save as the place.

### `absolute+keyframes` is the keyframe before, not the nearest

mpv takes the last keyframe at or before the target. With one every 10.4 s
(x264's default at 24 frames a second) ten seconds on is anything from nothing
to 10 s, and ten back up to 20. `relative` without flags goes to a keyframe too,
the next one *past* the target. HISTORY said "nearest" for two months.
**Do:** skip with `skipTo` / `skipBy` (`engine.ts`); `seekTo` is exact. Beyond the
last keyframe `relative+keyframes` does not end the film: it lands exactly.

### mpv does not give a path back as it was given

On Windows mpv (0.42) tidies the path it opens, and its `path` is the tidied one:
`D:\\Films` and `D:\.\Films` come back as `D:\Films`, `D:Film.mkv` as
`D:\Film.mkv`, `\\?\D:\Film.mkv` as `D:\Film.mkv`. And **a path of 260 characters
or more comes back with `\\?\` in front**, in Skrin's process but not in a program
that declares itself long-path aware (Python's does, so the bare-engine test said
long paths were fine). mpv 0.37 on Linux gives it back as it was.

Skrin compared that text with the path it had asked for, to tell a new film from a
late event of the last one. For these paths the answer was always "not mine": the
film played, picture and sound, and both times stayed `--:--` with no seeking, no
skips and no watched mark (GitHub #85, #88). The only trace was `file-loaded for
…, not …: left alone` in `app.log`.

The odd path was often Skrin's own: first start's folder browser joined with `/`
(0.26.0 and 0.27.0), so a folder on a drive is stored as `D:\/Films`, and one under
`/` on Linux as `//mnt/films`. Those rows stay as they are, as a file's history hangs
on its path. **So do:** join with `joinPath` (folders.ts), and compare a stored path
with `comparable_here` (library.rs) or `rootHolding` (folders.ts), never as text.

**Do:** never compare mpv's `path` with one of ours, or read a file by it: ask
`openPath()`. It answers from the playlist (`openedFile.ts`). Each `loadfile`
replaces the whole playlist, so `playlist-playing-pos` is 0 when the load last
sent is what plays, and -1 from the moment a load is accepted until its file is
started, though `path` still names the outgoing film then. The same on 0.37 and
0.42. A load still being sent is waited for first: its file can open before
mpv's answer to `loadfile` arrives here. The fake mpv writes paths as the real
one does (`tidied`).

**And test paths in the real app**, not only through libmpv in a script: what
Windows does with a long one depends on the program.

### One-way UI state makes every transient bug permanent

The Up next offer effect only ever *raised* the card. So a card raised in error —
by any of the races above — stayed up for the entire episode, and because
`skipPrompt` is suppressed while a card is showing, it also silently hid the Skip
intro button behind it.

**Do:** let the effect lower it too. The offer is tied to being inside the
credits, so when the credits are no longer where we are, it comes down; a card
with a **countdown** is exempt, because that one means the file genuinely ended
and the next episode is coming regardless. One-way state turns a one-tick glitch
into a permanent one, and it is worth asking of any `setX` in an effect whether
the matching `setX(null)` exists.

**And:** clear derived UI on a target change, not only on the path that usually
causes it. `upNext` was cleared when a countdown advanced and by nothing else,
so every other route into a new file carried the old card in.

### A transparent window shows the desktop whenever nothing is drawn

The window is transparent so mpv can render behind the webview. The flip side:
**any moment with no opaque pixel in it shows whatever is behind the app**, and
there were three such moments, each one reported only as "the player goes see-
through for a second". Screenshots of the screen during a scripted run
(`scripts/selftest.ps1`) are how they were found; no log says any of this.

- **Before the page has painted.** WebView2 starts white, then transparent
  until the first paint. The window is now created hidden and shown by
  `App.tsx` after React's first commit (with a fallback show in `lib.rs`).
- **Before mpv's surface exists.** Initialising mpv — loading the library,
  creating the d3d11 device — takes most of a second, and it used to start
  when Play was pressed. It now starts behind Home, at launch.
- **Before a file's first frame.** mpv's idle surface is an **RGBA** image
  (`reconfig to 960x540 rgba` in `mpv.log`), so its transparent parts are
  transparent all the way through the window. `background=color` makes it
  opaque black, and `.player-cover` covers the player until `playback-restart`.

**Do:** when adding any view or transition, ask what is opaque at every instant
of it — and check with a screenshot, not by reasoning, since a white or
see-through frame lasting a few hundred milliseconds is invisible in any log.

### A screen that throws leaves the desktop, not a blank window

React unmounts the whole tree when a component throws during rendering and
nothing catches it. In an ordinary app that is a white page. Here the window is
transparent (above), so it is the desktop, complete with a player that may still
be sounding behind it, and no message, no log line about *why* the tree went,
and no way to leave but the window's own close button, which TV mode's
fullscreen does not have.

`ErrorBoundary` (`src/ui/ErrorBoundary.tsx`) is the catch, and its screen is
opaque. Two rules for it: keep it made of plain `<button>`s with their own arrow
handling, because `FocusButton` needs the spatial navigation that lives inside the
tree that failed, and never make its recovery reload the page, because mpv
initialises once per window (see "Initialising mpv twice"). Errors in event
handlers and promises do not unmount anything and never reach it; those are
`devlog.ts`'s.

**Do:** to test it, throw from a component in `dev:mock`, and revert.

### `loadfile` is asynchronous

Seeking immediately after it fails — there is nothing loaded yet. The first fix
was to decide the resume position before loading and seek on `file-loaded`. That
works, and `mpv.log` shows what it costs: every resumed file restarted at
`0.000000` and then again at the resume point, so its first frame and sound were
shown before the jump.

**Do:** pass the position *with* the load — `loadfile <url> replace -1
start=<secs>`. The `-1` is the playlist index, which mpv 0.38 put in front of the
per-file options; without it the options are read as the index.

**But mpv before 0.38 refuses the `-1`** ("invalid parameter"), and Linux
systems ship 0.37: every resume failed there while a start from 0:00 (no
options) played (0.18.0, issue 23). `loadfile.ts` tries the 0.38 form, falls
back to `loadfile <url> replace <options>` on refusal and keeps the form that
worked. The fake mpv refuses the wrong form too (`oldLoadfile`), so a test
catches either regression.

### A Blu-ray disc opens only as `bd://`, and its failures are only in the log

`loadfile <disc.iso>` and `loadfile <disc>/BDMV/index.bdmv` both fail with
nothing but `end-file` reason `error` (Windows libmpv, 2026-10-17). What plays
a disc folder or an image is `bd://` with the `bluray-device` option set to
it — through `set`, a plain string, rather than the per-file options, where a
comma in a folder name would need quoting. Two things follow:

- **mpv's `path` is then `bd://`**, never the disc. Anything comparing the
  open path with the file it meant to open (`samePath`) refuses it, and the
  file never counts as open. `openPath` in engine.ts answers with the disc's
  own path instead.
  The Dolby Vision / HDR10+ tab (`useDvLive`) read `path` too and had the same
  cause; it asks `openPath` and `dv_live.rs` reads a disc folder clip by clip
  (round 18 E).
  So does anything that reads the film itself by `path`: the Sound objects
  tab said "cannot be shown" for every disc folder until it asked
  `openPath` (round 17 F); the disc's film is then its longest playlist,
  read clip by clip in the playlist's time (`audio_source::Disc`).
- **Why a disc did not open is not in any event.** An encrypted disc gives
  the same bare `error` as a missing one; the reason is a log line,
  `[e][bd] AACS encryption detected but cannot find libaacs.` (Windows) or,
  where libaacs is installed but cannot decrypt, `[e][bd] AACS error: …`
  (Ubuntu), with libaacs's own words on stderr, not in the log. `disc.rs`
  reads it from the end of `mpv.log`, waiting up to a second, since mpv
  writes the log from a thread of its own.

A Blu-ray `.m2ts` played as a file has **no track languages and no
chapters**: they are in the disc's CLPI and MPLS files. Played as `bd://`,
libbluray supplies both. A loose clip with its CLPI still beside it gets its
languages from there, joined on mpv's `src-id`, which for a transport stream
is the PID.

### Initialising mpv twice corrupts native state

React StrictMode double-invokes effects and HMR remounts components; either can call
`init()` against a live instance and take the process down. The guard lives on
`window` (not module scope — Vite replaces the module on HMR). StrictMode is
deliberately **off** in `src/main.tsx` for this reason.

### Subtitle file names are not always the film's, exactly

mpv's own search (`sub-auto=fuzzy`) takes a subtitle file whose name holds the
film's, anywhere and to the letter. Both ways wrong: a release's own file said
`7. 1` where the film said `7.1` and was never offered, and "Show 1" was given
"Show 10.en.srt", another film's. It cannot be told either, and never looks in a
`Subs` folder. **Do:** let Skrin decide alone (`sub-auto=no`; the rules are at
the top of `subtitle_files.rs`): names compared by letters and digits, beginning
with the film's, with something other than a letter, a digit or a sequel's
number next. Never run two searches: mpv does not notice a file it is handed
twice, and lists it twice.

### With mpv's search off, four things it did silently are Skrin's

None of them gives an error (measured on 0.42 and 0.37, 2026-12-26):

- **A plain `Film.srt` no longer shows.** A file mpv found itself it also chose,
  even over a track the film marks as default; one added with `sub-add … auto`
  is never chosen. `besideFilm` (subtitlesBeside.ts) chooses it.
- **"Forced" and "SDH" are lost.** mpv 0.42 reads them only from the names of
  files it found itself. For `sub-add` it takes `auto+forced` without a word
  and the track still says `forced=no`; 0.37 refuses the command. `withMarks`
  puts them on the tracks again, by path.
- **A language is made up.** Without one, 0.42 takes the last part of the name:
  `No.Way.Out.srt` became "Out". Hand over `und`, which both versions keep and
  Skrin reads as none.
- **The languages in an `.idx` or `.mks` are lost.** Such a file can hold several
  subtitles and names each one's language. 0.42 forgets them all for a file it is
  handed, whatever the command says (0.37 keeps them). `with_inside`
  (subtitle_files.rs) reads them and `withMarks` puts them back, in order.

A file is also added to whatever is open, so ask before each one that it is
still the film the files were looked up for: a slow drive answers late.

### A language code in a file name is often a word

`Film.vi.srt` is Vietnamese and `Film VI.srt` the sixth film; `Do.It`, `No.Way`
and `Tin.Can` end in the codes for Italian, Norwegian (at the start) and
Catalan; and any three letters (`dts`, `web`) passed for a code. **Do:** read
the languages there are, spelled-out names first and codes only at the end, and
say nothing where it can be read two ways (`subtitle_names.rs`).

### A subtitle file mpv finds itself is titled by the end of its name

True of mpv's own search, which Skrin no longer uses (above); a title Skrin
gives with `sub-add` is kept as given. For `Film.en.srt` beside `Film.mkv`,
mpv's `track-list/N/title` was `en.srt`, the part after the film's name, and
`lang` was `en`. The mock gave the whole name, so a check for "title equals the
file name" passed every test and the real app still printed "English · en.srt ·
separate file" (cost a rebuild, 2026-10-30). **Do:** read `external-filename`
for the file's name, and drop a title the file name ends with.

### A track mpv cannot decode is dropped, and only the log says so

On Linux mpv uses the system's own codec libraries, and some systems' builds
leave formats out (Fedora's `libavcodec-free`: no HEVC, no E-AC-3, H.264 only
through OpenH264). mpv logs `Failed to initialize a decoder for codec 'hevc'`,
deselects the track (`vid` reads `no`) and plays on: sound and a black
window, or a picture and silence. To the player that silence looked exactly
like a sound output that refused to open, so it ran the output fallbacks and
said "playing in stereo" for a track nothing could decode. And the screen
switch waited its full 15 s, paused, for a first frame that could not come
(review 2026-11, A3-01/02/05).

A file with a picture nothing can decode **and no sound** does not open at
all: mpv ends it with an error and has unloaded it by then, so `track-list`
is empty at that point. The check that names the missing decoder
(`openFailedForDecoder`) then reads the library's probe instead
(`tracksFromProbe`); an outside video, with no library file, keeps the generic
"may be damaged" line. Unit tests with a list of tracks proved nothing here;
only the real Linux PC showed it (round 18 P).

A decoder can also open and then fail on every frame (10-bit, interlaced or
8K H.264 through OpenH264): the track stays selected, `vo-configured` stays
`no`, and no property counts the errors.

**Do:** read `decoder-list` as a **string** (JSON, like `vo-passes`; never the
node format) and look for the track's `codec`. For the decoder that turns out
nothing, read `reader-pts` from `demuxer-cache-state` (also a string): with no
picture it races to the end of the file within a second or two, where a
decoder that works holds it within a fraction of a second of the position
(also over an `smb://` share or `http://` with mpv's cache on: read-ahead
moves `cache-end`, not `reader-pts`).

**But not on one read.** A recording cut mid-GOP, through a full ffmpeg,
skips to its first keyframe: the position reads 0 while the reader is
already 6 s ahead, for a few milliseconds before its picture, and a full
ffmpeg logs decode errors for it too, so counting errors does not separate
the two cases either. Believe "no frames" only once it has held, still with
no picture, for 3 s. `decodeCheck.ts`.

### A libmpv's version number does not say what it does

Skrin's bundled libmpv called itself `v0.41.0-918` with libplacebo
`v7.360.0-109`, both before the releases that announced Dolby Vision
profile 7 enhancement-layer merging (mpv 0.42.0, libplacebo 7.387). It
merged the layer all the same: git builds carry a feature months before the
release that names it. The details panel, written from the version story,
told every profile 7 film "the enhancement layer is not used" while the
render passes read `reshaping … enhancement layer`. The layer is not in
`track-list` either (mpv pairs it with the picture as a hidden stream), so
nothing but the passes and the log shows it.

**Do:** ask mpv what it does, never what it is called: the passes it ran
(`vo-passes`, as a string), the log, or whether it accepts the option
(`dolbyVision.ts` sets `vf=format=enhancement-layer=yes` once before any
film; an mpv without it refuses).

---

### The picture's measured brightness is in `video-out-params`, not `video-params`

`video-params/max-pq-y` and `avg-pq-y` are the *file's* Dolby Vision L1
figures and are empty on a plain HDR10 film. What libplacebo measured with
`hdr-compute-peak` is under **`video-out-params/max-pq-y`** and `avg-pq-y`
(PQ, 0–1): on a generated HDR10 clip it followed the picture from 0.80 to
0.996 while `video-params/max-pq-y` stayed empty (round 13 B, Windows,
tone mapping to an SDR screen). Where a frame carries scene metadata,
libplacebo uses that instead of measuring (R12-B2), so the stats graph says
which it is (`statsGraph.ts` `peakSource`). Not seen on an HDR screen in
passthrough, where there may be nothing to measure for.

### `audio-pts` through PipeWire wanders: a line through it lies about its precision

The stats panel measures the sound card's clock by fitting a line through
mpv's `audio-pts` against the steady clock (`clocks.ts`). On Windows the
points sit within a millisecond of the line. Through PipeWire on the Linux
test PC the position wanders by tens of milliseconds over a minute (the
delay estimate moving), and two runs on the same machine gave +348 and -539
ppm, each with a small standard error from the fit, because that error
assumes even scatter. Nothing failed; the panel would simply have claimed "1
frame dropped every 80 s" that was not true. The error is now at least the
spread of the slopes of 15 s blocks (`BlockFit`), so a wandering clock gives
"under 1 frame every …" instead.

### A change of sound track can stop the film for good (mpv 0.37; 2026-12-22)

CI's player smoke test once ended at 2.79 s where over 4 was expected, was called slow and passed on a rerun. The clock had
not been slow: it stood still from that moment to the end. CI has no sound output, so Skrin tries its two fallbacks, and
each sets `aid` again. mpv then fetches that track from where the film is, says `Enter buffering`, and its reader never
delivers: `paused-for-cache` stays true with nothing on its way. Seen with plain mpv 0.37 (Ubuntu 24.04's) and
`cache=yes`, a 10 s clip read to its end: 58 of 100 runs of up to 18 changes with no sound output, 19 of 72 with one that
works, so choosing another language can do it too. Not seen with the 0.42 shipped for Windows (24 runs).
`cache-pause=no` does not help, `aid=no` does not free it, a seek to the same place does. `demuxer-cache-idle` says no, as
for a slow drive, so it cannot tell the two apart. **Do:** set `aid` through `chooseTrack` (engine.ts), which looks after
each change whether the film stands still and seeks to where it is (stuckSwitch.ts). And read a report's timeline before
calling a low position slow.

### After a change of sound track the film can play on in silence, for minutes (mpv 0.42; 2026-12-26)

Only in films with two Dolby Vision layers (profile 7). mpv cannot go back in the file for the new track there ("can't
issue refresh seek" in mpv.log, mpv issue 18869) and takes it from where it had read to: silence until everything read
ahead has played. The track list says the new track is chosen, so it looks right; only `audio-pts` (nothing) tells.
Not with mpv 0.37, 0.40 and 0.41 on Linux, which do not split the layers: the sound was back in 0.05 s with 107 s read
ahead, where Windows' 0.42 stayed silent on the same clip; a newer mpv there would need the repair as Windows does.
The sign is in `demuxer-cache-state`: the audio stream's `reader-pts` far ahead of `time-pos`. With the film read to its end the stream is missing instead, just as for a sound track that is
over. `stuckSwitch.ts` lines the sound up again, and every part of how has bitten:

- `demuxer-seekable-cache=no`, then `seek <place> absolute+exact`. A **relative** seek, or `drop-buffers` first, jumps
  elsewhere in the film.
- **The first seek can do nothing.** With nothing left to read mpv's reader sleeps and has not heard of the setting; the
  seek is answered from the read-ahead and only wakes it. The second one works. So look, and seek again if need be.
- Put the setting back to `auto` whatever happens, or the next film loses its quick skips back.

## Tauri

### The asset protocol needs a **Cargo feature**, not just config

`app.security.assetProtocol.enable = true` in `tauri.conf.json` looks like the
whole switch. It is not: the `asset://` handler is compiled in only when the
`tauri` crate has the **`protocol-asset`** feature. Without it the config key is
accepted and ignored, `convertFileSrc()` still returns a perfectly plausible
`http://asset.localhost/...` URL, and every image fails to load.

```toml
tauri = { version = "2", features = ["protocol-asset"] }
```

Both halves are required, and neither one warns about the other being missing.

### Scope patterns are matched with a literal separator

The scope is a glob, and `require_literal_separator` is on (it closes a real
advisory). `$APPDATA/artwork/*` therefore covers files directly in `artwork/`
but **nothing in a subdirectory** — a nested layout needs `/**`. Tauri
normalises `/` to the platform separator itself, so writing the pattern with
forward slashes is correct on Windows.

`$APPDATA` here means the *app's* data directory
(`…\Roaming\com.kinema.app`), not the OS `%APPDATA%`.

### A picture outside the asset scope renders as nothing

The page may load pictures only from the asset protocol's scope,
`$APPDATA/artwork/*`. A file written anywhere else gets a perfectly good
`convertFileSrc()` URL, the image simply never shows, and nothing is logged.
That is why the frames taken from videos live in `artwork/` as
`frame-<id>.jpg`, beside the posters, and not in a folder of their own (which
would also need `/**`, see above). Put any new kind of picture there.

### The content security policy refuses things without a word

`tauri.conf.json` sets a CSP: scripts from the app only, images from the app,
the artwork cache (`asset:` / `http://asset.localhost`) and any `https:` host,
IPC through `ipc:` / `http://ipc.localhost`. Anything else is refused by the
webview **with no error in the app** — a blocked poster is a missing poster, a
blocked script is a feature that never ran. `devlog.ts` listens for
`securitypolicyviolation` and writes each refusal to `app.log`, so the first
place to look after adding a new kind of resource is there. `devCsp` is null:
Vite's dev server needs inline scripts and a websocket, and `dev:mock` runs in
an ordinary browser anyway.

Images are allowed from any `https:` host on purpose. TMDB, TVmaze and OMDb
each serve posters from hosts of their own choosing, and an image cannot run
code — the policy's job is scripts.

### A command without `async` runs on the window's thread

`#[tauri::command] pub fn …` executes on the **main thread**. While it runs
the window cannot repaint or move and every other command queues behind it.
Nothing errors; the app just freezes, and a NAS waking from sleep makes that
freeze seconds long. Anything that reads beside the media or starts a program
is `async` and goes through `jobs::off_main` (see `jobs.rs`). Quick database
commands stay synchronous on purpose — the main thread serialises them, and
that ordering is what keeps a `save_progress` ahead of the Home reload that
follows it.

**One stat call is enough.** A share that goes *silent* (a NAS switched off at
the wall, a laptop off its Wi-Fi: connections open, nothing answering, nothing
refused) holds every call to it until Windows' SMB client gives up — about
three minutes. Four plain `fn` commands looked at the film's file
(`disc_source` on every open, the loose-video saves every 5 s, `save_progress`
at the end, `playable_path`, now `dropped_files`, on a drop) and the window sat "Not responding" for
up to 3 min 5 s; a second Skrin started meanwhile hung too, invisibly, as the
single-instance hand-over waits for the same thread. `off_main` alone is not
enough either: the look never comes back, so each call would leave one more
stuck thread. **Do:** look at a film's file through `files::within(path, wait,
…)`, which gives up after `wait` and starts no second look at a path whose
first is still stuck; say `files::NOT_ANSWERING` when it gave up. A command
that must stay synchronous for its order (`save_progress`) waits at most
half a second, far below the five seconds after which Windows calls a window
not responding. The single-instance callback runs on the window's thread
too: it hands the look to a thread of its own.

---

### The page's process can end and nothing says so

The whole interface runs in one process of the web engine. On a computer short
of memory the kernel kills it (seen on 3.7 GB with 4000×6000 posters), and it can
crash. Nothing in the page can notice, being gone; Tauri does not hear of it.
Skrin went on running with the last picture on its window, as if frozen, for
as long as anyone waited. **Do:** listen to each engine (`page_life.rs`):
WebKitGTK's `web-process-terminated`, WebView2's `ProcessFailed`, Android's
`onRenderProcessGone`. The kernel's kill reads as `Crashed`, not as a memory
reason, so words to the person cannot claim the cause.

- A reload brings up a page that knows nothing, over an mpv that never stopped:
  the film's sound goes on, and `window.__mpvInit` is gone. `init` on a live
  instance is harmless in plugin 0.3.2 (it returns), but loading the mouse
  script again would double every click: ask `mpv_started` first. The new page
  reads what mpv has open and reopens it there (`pageRecovery.ts`).
- WebView2's *browser* process ending cannot be reloaded from: only a new Skrin. `app.restart()` on the main thread skips the exit event that frees the single-instance lock, so the new one found it held and left, and Skrin simply closed. It showed only in a real release build, not under a self-test (no lock there): free the lock first (`tauri_plugin_single_instance::destroy`).
- Android: not answering `onRenderProcessGone` has the system kill the whole
  app, and answering means that WebView may never be used again. Tauri cannot
  replace it, so Skrin starts anew (`PageGone.kt`). `RustWebViewClient` is
  written out by wry's build and final: the one way in is wry's
  `WRY_RUSTWEBVIEWCLIENT_CLASS_EXTENSION`, in `.cargo/config.toml` **at the
  project root**. In `src-tauri/.cargo/` it was silently not applied: no error,
  the method was just not in the generated file.
- To test without root on the emulator: `Page.crash` over the debugging channel.
  Killing the renderer by hand needs a rooted image, which a production one is not.

## SQLite

### WAL does nothing with only one connection

`db.rs` has enabled `journal_mode=WAL` since the beginning, with a comment
saying it "keeps reads from blocking the scan writer". It did not, because
there was a single `Mutex<Connection>` for the whole app and the scanner held
it for the entire walk. WAL lets *separate connections* read while one writes;
a mutex around one connection serialises everything regardless.

**Do:** give the scanner its own connection (`ScanDb`). The mutex then only
serialises access to each connection, and SQLite does the rest.

### A blocking dialog in `setup` never appears on Linux

`app.dialog().message(…).blocking_show()` inside `setup` runs on the main thread. On
Windows and Android the dialog has a loop of its own and works. On Linux the plugin's
dialog is drawn by the GTK loop that the main thread runs, and the main thread is
blocked waiting for it: no window, no error, Skrin hangs with nothing on screen
(the main thread sits in a futex wait). Every start-up message had this since Linux
support began. **Do:** `startup_dialog::tell` / `ask`, which run a GTK dialog
directly on Linux. **And when testing it in WSL:** set `GDK_BACKEND=x11` and a
private `XDG_RUNTIME_DIR` beside `DISPLAY=:N`; with only `WAYLAND_DISPLAY` unset,
GTK still finds WSLg's socket and the window opens on the desktop of whoever is at
the computer.

### A dialog in `setup` spoils the page's start (Linux, Android)

The GTK loop a Linux dialog turns also runs the webview: the page starts while the
dialog waits, before `setup` has managed the library, and every call it makes fails
("state not managed for field `db`"). After "Put it back" the window showed those raw
errors over Welcome, as if the library were gone. On Android the page stayed black
until Skrin was started again. Windows waits and starts well. Nothing in the tests
showed it: the dialogs were checked, not the page behind them (seen on the Linux test
PC and the emulator before 0.15.2). **Do:** `setup` reloads the page once a
start-up dialog was shown (`startup_dialog::any_shown`), off Windows.

### Swapping a WAL database's file leaves its log behind

`library.db` in WAL mode has `library.db-wal` and `library.db-shm` beside it. Put
another file in the place of `library.db` and leave those, and SQLite may apply
the old log to the new file: a restored library that is silently damaged, or
silently missing what the log held. A crash leaves the log behind; a clean
close usually removes it, which is why "replace the file by hand" works nearly
every time and is worse for it.

`backup::swap_in` moves the logs aside and renames the copy in, before anything
opens the library. Moves and not deletes, in that order: on Windows a program
holding a log open refuses a delete just as it refuses a rename, and deleting
the library first and meeting that refusal second left no library and a message
saying "not changed" (2026-11). Copying the database out of a *running* app has the reverse
trap, and it is why every copy here is `VACUUM INTO` and never a file copy (see
`backup_before_upgrade`).

**The undoing must be remembered too (review 0.26.0, finding 04).** A swap cut
short leaves the old log under `library.db-wal.restoring` and the incoming copy
under `library.db.restoring`; the next start renames the log back. When that
rename was refused (a lock, Windows error 32) cleanup removed the incoming copy
anyway, and the start after read "no incoming copy" as "the restore finished",
deleting the log that held committed changes. **Do:** the incoming copy is the
record, and it goes only once every log is back (`finish_interrupted_swap`,
`undo_logs`). While one waits, `apply_pending_restore` retries, then fails;
`rollback_unfinished` is true and `open_library` stops with a message instead of
opening the library as it is without its log. A requested restore waits behind it.

### A deleted setting is still in the file

`DELETE` in SQLite marks the space as free and leaves the bytes. The safety copies
had their sign-ins deleted from 0.16.0 on, and a Linux copy still showed the tokens to
anyone who searched the file (`VACUUM INTO` writes no free space, but the delete came
after it). **Do:** `PRAGMA secure_delete=ON` before the delete (`leave_secrets_out`),
and test with the raw bytes of the file, never with a query. A copy that has been
through it carries an `application_id`, so older ones are found and written anew once
(`backup::tidy_copies`).

### A folder that fails to list is not a folder with nothing in it

A walk that carries on after a failed listing, then marks what it did not see as
missing, hides everything under that folder because of a permission or a dropped
connection. **Do:** keep what could not be read (`Unread` in `scanner.rs`) and let
`mark_missing` touch nothing under it. The same trap one level up: a disk not mounted
leaves its folder there, empty, so a folder empty where it held videos is left alone
too. A mount point removed with the disk cannot be told from a deletion by listing: it
is hidden and said with a count, never called deleted (HISTORY).

### `busy_timeout` is load-bearing the moment there is a second connection

SQLite allows one writer at a time. With two connections, a write that arrives
while another is committing fails **immediately** with `database is locked` —
it does not queue. `save_progress` fires every five seconds during playback, so
watching something during a scan would silently lose resume points.

**Do:** `conn.busy_timeout(…)` on every connection. Use the rusqlite method
rather than `PRAGMA busy_timeout`, which returns a row and so cannot go in an
`execute_batch` (`PRAGMA journal_mode` is the same).

**And:** bound how long any one transaction holds the write lock. The scanner
commits every 500 files rather than once per root, and — more importantly —
gathers file metadata *outside* the transaction. Stat calls over SMB are the
slow part of a scan, and they were all happening with the write lock held.

### `immutable=1` reports a WAL database as **empty**, with no error

Reading another application's SQLite file — Skiptro's, in `skiptro.rs` — the
obvious flag is `immutable=1`: it promises not to touch the file at all, which
is exactly the guarantee you want over someone else's data.

It also ignores the write-ahead log completely. Skiptro runs in WAL mode, so on
this machine `skiptro.db` is **4 KB** and all twenty-four detections live in
`skiptro.db-wal`. An immutable open therefore returns a database with no tables
in it: every query fails with `no such table: DetectedSegments`, which reads
exactly like "Skiptro has never scanned anything". Verified both ways against
the real file.

**Do:** `file:…?mode=ro`, which reads the WAL and still cannot write. It needs
the `-shm` file to be present and readable; when it is not, the open *fails
loudly*, which is the right failure.

### A WAL database's mtime is not its version

Following from `immutable=1` above: `skiptro.db` can go untouched through a
scan that adds hundreds of rows, because they land in `skiptro.db-wal`. Any
cache keyed on the main file's size and mtime looks completely correct and
never notices new data — the same shape of bug as a cache key that leaves out
the video itself (Library and intro detection, "A file that is still
arriving").

**Do:** stamp the `-wal` file too. `skiptro::version_stamp` covers both, and
there is a test that fails if the `-wal` is dropped from it.

---

### Making a key wider does not part what had already run together (2026-12-23)

Schema 46 let film 77 and show 77 have a row each, and a library that already
had one row for both went on with it: the first one matched had set `kind`,
the last one the name and text, so an episode's show stood under Movies with
its episodes as versions of the film. Nothing looked at it again: no detail
was missing, `fetched_at` was fresh, and every file was `matched`, so ten
scans asked the services nothing. A migration that lifts a limit has to say
what becomes of the rows the limit had made. Schema 47 does, by the files (an
episode number belongs to the show) and by what only one kind has
(`show_status`; `writers`, `collection_id`).

### A file with no title fails a whole query that reads `title_id` as a number (2026-11-01)

Since round 6 a file can stay in the library with no title (kept unmatched,
a video). `r.get::<_, i64>` on its `title_id` is "Invalid column type Null",
and inside `query_map(...).collect()` one such row fails the whole query:
measuring pictures stopped for the whole library, and the Continue rail's
last-watched query would have the same way after an unmatched episode is
watched to the end. Tests had no such row, so nothing failed. **Do:** a
query over `media_files` that reads `title_id` as a number says
`AND m.title_id IS NOT NULL`; a test library has one file with no title.

---

### `PRAGMA optimize` before the data exists makes the statistics worse than none (2026-11-13)

The scan ran `PRAGMA optimize` straight after the file walk, when no new file
had a title yet. SQLite recorded every file as sharing one title
(`idx_media_title 5000 5000`), so the title index looked useless. For each
title's counts the bundled SQLite then read the whole `media_files` table
(`SCAN m`; Python's SQLite, without STAT4, chose `idx_media_files_missing`,
which matches every file — the same cost): Home read every file once per
title, 11.4 s at 5000 titles, 51 ms with statistics that know the titles.
Nothing ever fixed it: `PRAGMA optimize` re-analyses a table only when its row
count changes a lot, and matching changes no counts. A second trap hides a
fix: an `ANALYZE` on one connection does not reach another — each loads the
statistics once, so the window's connection keeps the old ones until restart.
Measure in the bundled SQLite too (a Rust test): Python's picks other plans.
**Do:** take statistics
only once the columns the indexes cover have their real values
(`db::refresh_statistics_if_stale`, after matching); then `ANALYZE
sqlite_schema` on every other open connection (`db::reload_statistics`). The
tests in `db.rs` reproduce the poisoned plan in the bundled SQLite.

### `NOT (a OR b LIKE …)` skips every row where b is NULL

`m.match_reason LIKE 'manual:%'` is NULL, not false, when the reason is
NULL — and `NOT (false OR NULL)` is NULL, so `WHERE … AND NOT {HAND_DECISION}`
quietly left out every file with no match reason (unparsed, parsed,
machine-matched without one) instead of treating it as "no person decided".
No error, just fewer rows; found by the folder-kind test (GitHub #26).
**Do:** in a condition that is negated, make each part two-valued:
`IFNULL(col, '') LIKE …`, `IFNULL(flag, 0) = 1`.

### Rebuilding a table that another table refers to empties the other (2026-12-06)

SQLite cannot change a key, so a new key means the standard rebuild: create
`x_new`, copy, `DROP TABLE x`, rename. With `foreign_keys=ON` (always, here)
the `DROP` is a `DELETE` of every row first, and every `ON DELETE CASCADE`
pointing at `x` fires: rebuilding `playlists` would have emptied every
`playlist_items` row, inside a migration that then succeeds. `PRAGMA
foreign_keys=OFF` does nothing inside the migration's transaction. And the
other route, `ALTER TABLE … ADD COLUMN … REFERENCES …` with a non-NULL
default, is refused while foreign keys are on. **Do:** rebuild only tables
nothing refers to; give a referred-to table its column by `ADD COLUMN`
without `REFERENCES`, and delete its rows by hand where a cascade was
wanted (schema v42: `playlists`, `watch_history`; `profiles::delete`).

## Library and intro detection

### A graceful fallback with nothing to show for it is a silent bug

Adding season 2 of a show made the Up next card arrive eighteen seconds into the
credits. Nothing had broken: the new season had never been analysed, so the
credits marker fell through the whole ladder to `duration − 60s`, and the real
credits start about eighty seconds before the end.

Every layer behaved exactly as designed. The failure was that **the degradation
was invisible** — no badge, no count, no log line the user would ever look at,
and content that looked identical to content that worked. It was reported as a
regression in the player, which is where the several hours would have gone.

**Do:** when a source can be absent, show that it is. Each TV folder's Detect
button now carries "N episode(s) not analysed yet", from the same query Detect
uses so the number cannot drift from the work. The general rule already exists
in this codebase for matching — a visible refusal beats a silent wrong answer —
and it applies to every fallback, not only to metadata.

### …and a warning only counts where the user already is

The fix above was correct and did not work. Season 3 of the same show was added
some months later and produced the same silent result — an episode with no Skip
button at all — with "10 episode(s) not analysed yet" sitting on screen in bold
the whole time, **in Settings**, next to the button that would have fixed it.

That is the trap, and it generalises past this feature: a warning is only a
warning where the user will be *before* they know something is wrong. Settings
is where you go once you already suspect a problem and have guessed which
subsystem owns it. Putting the diagnosis there means it is only readable by
someone who no longer needs it.

Worse, it made the failure look self-inflicted. Nothing in the app connected
"the season I just added" to "a button in a screen about detectors", so the
honest reading from the sofa was that intro skipping had simply broken.

**Do:** prefer doing the work to reporting that it needs doing. The pass now
runs at the end of the scan that created the need for it. Where a report is
genuinely all that is possible — the analysis switched off, a configured Skiptro
that has gone missing — it now appears under the scan summary, which is what a
user reads after adding something, rather than beside the control that would act
on it.

**Also:** distinguish *never configured* from *configured and now broken*. The
first deserves silence — nothing was expected to happen. The second must speak,
every time, because the user believes it is working. Reporting both identically
is how a real failure gets filed as normal background noise.

### One intro comes back from the matcher in pieces (round 24)

Skip intro landed 11 to 75 s too early in whole seasons, in the middle of the
opening, with every episode agreeing. `match_fingerprints` (rusty-chromaprint) cuts
one match where its score changes by 0.7, and `consensus()` counted each piece
alone; every episode was cut in the same place, so agreement proved nothing. **Do:**
join touching pieces first (`joined`, `analyse.rs`), for openings only. **And** a
change in how a season is worked out reaches nobody by itself: `seasons_in_root`
skips files that have not changed, so raise `METHOD` with it.

### A file that is still arriving is a file, as far as everything is concerned

Four episodes of a new season produced no analysis at all. They turned out to be
partial — a torrent that had not finished, or a copy the scan caught mid-flight.
`ffprobe` cannot read a duration from them, so `analyse_season` skips them, which
is correct and self-healing: `analysed_segments` stores each file's size and
mtime, so the file completing invalidates the row by itself.

**Most of this area self-heals. Three things did not**, and they are worth
knowing because they are all the same mistake — treating a path as an identity
when the identity is the bytes:

1. **Watch state survived the file changing.** A partial MKV *plays* — the
   container streams — reports a plausible-but-wrong duration, reaches its short
   end, and `save_progress` marks it complete at 94% of a length that was never
   real. The scanner's "content changed" branch reset the parse and left
   `playback_state` alone, so the finished download stayed marked watched:
   invisible, and it drops the episode out of Continue Watching for good. MP4
   hides this — a truncated MP4 usually will not open at all, so nothing is
   recorded and the bug looks absent.
2. **The marker cache key did not include the video.** `local_key` covered
   Skiptro's database, the sidecar and the analysis timestamp, all of which go
   through `media_files` — which has not been updated yet for a file replaced
   *since the last scan*. Nothing moved, so markers measured against bytes that
   no longer exist were served.
3. **A growing file re-analysed its whole season on every scan.** Analysis
   compares episodes against each other, so one changed file makes all of them
   stale. Harmless when Detect was a button nobody pressed mid-download; minutes
   of ffmpeg per launch once the pass became automatic.

**Do:** clear derived state on **size**, never on mtime. An mtime moves for
reasons that are not content — a metadata write, a copy between drives, a NAS
touching a file — and clearing watch state on it would let *moving a library*
wipe every tick in it. Size changing is a real content change. `scanner.rs` has
both cases as tests, and the mtime one matters more.

**…but a size check alone misses the commonest download.** Preallocating
clients, and most torrent clients' sparse files, create the file at its final
size and fill it in, so its size never changes and the rule above never fires.
What does change is the mtime, *while* the data lands. So `save_progress`, at
the moment a save would mark a file watched, stats it and declines if it was
written to in the last two minutes. That is safe in the other direction: a
finished file stops changing, so it would have to have been modified during
the viewing to be held back.

**Do:** when a cache key claims to cover "everything that could change", check
whether the file itself is in it. Two of the three above were the same omission
at different layers.

### A renamed file is a new path, and a new path was a new file (2026-11-08)

Every row is found by its exact path (`WHERE path = ?1`, binary), so a rename —
a change of capitals on Windows too — made a new, empty row, and what was
decided by hand stayed on the old one, now missing (review 2026-11, finding 4).
`following.rs` now pairs them. Three things in it are easy to undo by accident:

1. **Pair after every library folder is walked**, never inside `scan_root`. A
   folder marks its missing only at its own end, and a file moved from one
   library folder to another is new in the second before it is missing in the
   first. A library folder left with no video at all hides nothing (an
   unmounted disk looks like that), so files moved *all* out of one are not
   missing there and cannot pair; a test that empties its folder proves nothing.
2. **Anything said about missing files waits for the pairing.** "videos gone: 3"
   was pushed by `mark_missing`, so a renamed folder of three episodes read as
   three episodes gone on Home. The lines are kept with their rows
   (`gone_lines`) and said in `scan_all`, less what was followed.
3. **One against one, or nothing.** Same size and time, else same size and name;
   two candidates either way and the file is new. Loosening this (a "best"
   candidate) hands one film's watch history and hand match to another.

**A row given to another library folder needs the path that folder's scan writes
(2026-12).** `merge_roots` changed `root_id` only, which is enough for a folder written
the tidy way. For `D:\/Films`, `//mnt/films` or `d:\films` typed by hand the next scan
looked for `D:\Films\...`, found no row, and wrote every file again; `follow` paired
them only if that whole scan finished and no two files were alike. **Do:** rewrite the
paths in the same transaction (`following::take_in`, `move_root`), names below the new
folder in the disk's own capitals.

### A season is not a folder

`analyse.rs` compares every episode of a season against every other, so how the
episodes are grouped *is* the algorithm — a group of one finds nothing, in
silence, and looks exactly like a show with no intro.

The obvious grouping is the containing directory. It is wrong on real libraries:
one real library's season had ten episodes in a `Season 1`
subfolder and two still loose in the show folder above it, because a renamer
moved some and not others. Grouping by folder would have compared ten against
each other, then two against each other, and quietly produced worse markers for
the two.

**Do:** group on `title_id` when the file is matched and `parsed_title` when it
is not, plus `parsed_season`. Falling back to the parsed title is also what lets
detection work on the Needs attention queue, which is the one thing no other
marker source can do.

---

### A fix to the matcher's ties can move a match that was right by luck

Comparing raw scores instead of scores held to 1 fixed ties like "The Courier"
2020 against 2019, and every unit test passed. The dry run on a real library
showed one film that had been matched right *because of* the clamp: its file
said 2020, the film is 2019, and TMDB also holds a same-name stub dated 2020.
Clamped, the two tied and popularity chose the film; raw, the exact year
(0.12 against 0.04) chose the stub — a wrong match, no error, the poster just
a different one. Now an entry of the same name a year off that has ten times
the votes *and* three times the popularity goes first (`score.ts`). Any change
to scoring needs the dry run against a real library's answers, not only
tests: compare every matched file before and after.

### guessit reads a bare folder name as an episode

With the type hint `episode`, `Staffel 1` is `{title: "Staffel", episode: 1}`,
`Disc 1` the same, and `24` is `{episode: 24}` with no title at all. Nothing
fails: the folder's word becomes the show's name, every show laid out that way
becomes one group, and the folder's number can become the episode. **Do:** ask
`isSeasonFolder` (`parse.ts`) before giving a folder to guessit. It and
`util::is_season_folder` in Rust are tested against one list,
`src/library/seasonFolderNames.json`; add a word to both, and to the list.

### A rule change does not reach a file that is already matched

`reask_after_new_rules` re-reads refusals and untitled files only, once per
`MATCHER_RULES`, and never a held or ignored file. A file matched wrongly under
older rules keeps that match, with nothing saying so. Tests of the matcher pass
and a real library looks unchanged: to see a fix on a library, look at its
refusals, or use the dry run in `notes/tools/review/l1-dryrun.test.ts`.
`reset_parses` (developer tools) is not the way out: it clears hand matches too. Since
round 8 L3, "Worth a look" lists such files once per `MATCHER_RULES` for a
person to decide; bump `MATCHER_RULES` for a parser or scorer change, or it
reaches neither refusals nor matched files.

### The parser in the built app is minified, and was another parser

Every parser test passed and the file-name guide said how `Season 1/04 - Name.mkv`
is read, while the app linked it, and `S01E04 - Name.mkv`, to a show called "Name". guessit-js looks its
rules up by `constructor.name`; minified, the names are gone, the rules run in
another order, and the answer differs with no error. Vitest and `vite dev` run the
package as it is. **Fixed** by keeping the names of that one package
(`guessitKeepsItsNames` in `vite.config.ts`, for the worker as well), and
`src/library/builtParser.test.ts` compares the built one with the package. **Do:**
prove a change to reading names in the built app, on names that were not chosen for
the tests, and when comparing before and after take the *shipped* parser
(`dist/assets/guessit-js-*.js` of that build) as before.

### A number in front of a film's name does not stop the match

"02 - Quiet Harbour" is 81 % like "Quiet Harbour", and 0.75 is the threshold, so
it links. A short name does not, nor most that begin with "The" (the article is
dropped from one side only), so a test with "02 - Pilot" or "02 - The Wall" passes
and shows nothing. The same luck is what found the films of a
collection named "01 - First Film" with no year. **Do:** test numbered names with
nine letters or more and no article, and ask first what the number means (`showSigns.ts`). The
same reading twice can also mean two things: one file `02 - Name` says nothing
that its neighbours do not, so parse through `parseBatchForLibrary`, which asks for
them; `parseForLibrary` by itself reads a file as if it stood alone.

### A stored reading is not what today's parser would make of the name

`parsed_title` was written by whatever parser version scanned the file. Comparing
it with today's reading to find "files the new rules read differently" listed a
third of the real library's candidates for nothing: an older parser wrote a
series' name without `Part 2` for a file correctly linked to Part 2. No error,
just a list asking people about right matches. **Do:** ask whether today's
reading would still take the linked title (`worthALook.ts`, `stillTakes`), not
whether the words changed.

### An episode with no season is matched and on no screen (round 21)

`Show - 12.mkv` is read as episode 12 with season null. The matcher took it, the
show's file count included it, and every list of episodes asks for both numbers,
so it was on no page and, being matched, not in Needs attention either. No error
anywhere. **Fixed** in `lifecycle/counting.rs`: every link and every scan ends by
giving such a file a season from the show's list or sending it to Needs
attention. **Do:** let nothing leave a series' file `matched` without both
numbers. Two readings to know before trusting the number: `Show 2nd Season - 03`
is read as episodes 2 to 3, and `Show - 12.5` as 12 (`doubt` refuses both). Only
the file's own folder gives a season: `Season 2/1080p/Show - 03.mkv` has none.
The other half was a file with a season and no episode number (`Season 2/Show -
The Wall.mkv`), fixed the same way: only the exact name of one episode of that
season places it (`by_name`).

### guessit reads a word before a hyphen as a release group

`Spider-Man.2002.1080p.mkv` is `{release_group: "Spider", title: "Man"}`, and
so are other names that start with a hyphenated word (not all of them). Nothing fails: the title is wrong and
the match may still pass on similarity. Since a file's own name outranks a
release folder's (round 8 L1), more files are read this way.
`Spider-Man.Across.the.Spider-Verse` reads right. **Fixed** (`withHyphenedTitle`
in parse.ts): a group whose name and a hyphen start the file name, followed by
the title's first word, is put back into the title. Except when the file's folder
names that group (`blow-film.2016.mkv` in `Film.2016…-BLOW`): a scene file named
after its group, which a first version of the fix turned into "blow-film" on a
real library. A group at the end and `[GROUP]` in front are untouched.

### A count that forgets `missing = 0` keeps a gone title on the shelf (round 13 F, GitHub #33)

`missing = 1` is how a file leaves the library: the scan sets it, and so does
"Remove from library". Everything that plays honoured it, but the title list's
`file_count` counted every row, and the shelves show a title whose count is
above 0. A film deleted from the disk stayed on its shelf with no Play, and
"Remove from library" on a show's episode set a flag that was already set or
changed nothing anyone could see, with no error either way. **Do:** every count
or pick of a title's files says `AND m.missing = 0`; a page a removal touches
reads itself again (`filesChanged`).

### A made-up test season finds no intro and no credits, with no error (round 19)

The analysis ran on three generated episodes and wrote empty markers. Two
reasons, neither reported: Chromaprint finds nothing to match in steady sine
tones, so a shared intro of plain tones is not "in common"; and the credits
are only looked for when the episode is longer than the end window (480 s)
plus the intro window, so a 7-minute clip never has its end read at all.
New files are also held back for 5 minutes (the settling rule). **Do:** give
a test season melody-like shared audio (`aevalsrc` with stepping notes),
episodes of 20 minutes or more, and backdate the files (`touch -d`) or wait;
`analyse::tests::calibrate_against_a_real_season` prints what was read.

## Child processes

### Draining stdout and stderr in sequence can deadlock

Pipe buffers are finite (~64 KB). A child that fills **stderr** while this side
is blocked reading **stdout** stops writing — so stdout never closes either, and
both ends wait forever. The symptom is a long-running job that hangs with no
output and no error, which is the worst shape a failure can take.

**Do:** drain one stream on its own thread and join it after the other closes.
`detect.rs` does this even though Skiptro writes progress to stdout and errors
to stderr, because "it usually does not write much there" is not a guarantee.

**Also:** on Windows, set `CREATE_NO_WINDOW` (`0x08000000`) via
`CommandExt::creation_flags`, or every spawned step flashes a console window
over the app.

### Cover art is a video stream

MP4 and Matroska carry a poster as a *video* stream flagged
`disposition.attached_pic`, and in an MP4 it is often stream 0. "The first
video stream" is then a 600×900 JPEG, and `-select_streams v:0` decodes the
poster rather than the film — which has no HDR10+, no Dolby Vision RPU, and
reports neither missing. **Do:** skip `attached_pic` streams, and select the
film by its absolute index (`-select_streams 3`), as `probe.rs` does.

### `-frames:v 1` counts frames at the output, not what a filter saw (2026-12-18)

`aspect.rs` cut each sample point at one frame with `-frames:v 1` on the
output, after `cropdetect`. Filters run ahead of the output: a second keyframe
often reached cropdetect before the output stopped taking frames, so a point
measured one frame or two, at random, and the same film measured differently
twice (9 of 49 files, in single samples). Nothing said so. **Do:** cut inside
the graph, before what measures (`trim=end_frame=1`), as `measure` now does.

### Raw frames out of ffmpeg: repeated frames, and `gray` is not the luma (2026-12-18)

Two traps met in one command (`aspect.rs` `measure`), each giving numbers that
look fine. **Repeats:** frames with gaps between them (one per sample point,
through `concat`) written as `-f rawvideo` are repeated to fill the time
between them, as for any constant-rate output: eight frames came out as 96,
in uneven runs, so one point outvoted the rest. `-fps_mode passthrough`
writes each frame once. **Range:** `format=gray` / `-pix_fmt gray` is
full-range grey, so a limited-range picture is stretched on the way (black 16
becomes 0, 30 becomes 16): every brightness limit moves. To read the luma as
stored, take planar YUV at the source's depth (`yuv420p`, `yuv420p10le`) and
use the first plane.

### A small ffmpeg's `filter_units` copies nothing from HEVC without `hevc_metadata` (2026-12-18)

Built with `--disable-everything`, `filter_units` reads HEVC only when the
`hevc_metadata` bitstream filter is built too, though nothing calls it. Without
it the Dolby Vision / HDR10+ copy (`dynamic_hdr.rs`) is empty, exit 0, no
message. `scripts/build-ffmpeg.sh` lists it for that reason.

### `ffmpeg -version` prints every configure option, the prefix too (2026-12-18)

A build configured with `--prefix=$HOME/...` carries the builder's user name
in every copy shipped, readable by anyone who runs `-version`.
`scripts/build-ffmpeg.sh` configures a fixed `/opt/skrin-ffmpeg` and installs
with `DESTDIR`.

### ffmpeg's libraries got RUNPATH `RIGIN`, and the programs still ran (2026-12-18)

`$$ORIGIN` appended to `LDSOFLAGS` in `ffbuild/config.mak` reaches the linker
as `RIGIN`: make expands that variable twice (it sits inside another), so
`$O` vanishes. The programs (`LDEXEFLAGS`, expanded once) had `$ORIGIN` and
load every library directly, so ffmpeg worked and only `ldd` on the `.so`
files said "not found": RUNPATH is not inherited, and a library loaded any
other way finds none of its siblings. **Do:** `$$$$ORIGIN` for `LDSOFLAGS`;
`scripts/build-ffmpeg.sh` checks every file's RUNPATH after the build.

### `cropdetect` ignores the first two frames it is given

(Skrin no longer runs cropdetect, which is GPL; kept for anyone who does.)
Its `skip` option defaults to 2. Fed one or two frames — one keyframe per
sample point, as `aspect.rs` does — it prints nothing at all and exits 0, and
every file measures as "no answer". **Do:** `skip=0`.

**Also:** with `-skip_frame nokey`, a seek past the file's last keyframe
yields no frame either, which on a short clip with one keyframe is every seek
but the first. Test clips need `-g` set.

### ffprobe's `vdr_in_max` is one fixed-point number

A Dolby Vision RPU stores `vdr_in_max` as an integer part and a fraction;
ffmpeg joins them into one number with `coef_log2_denom` fractional bits. So
the "1.0" that marks a minimal enhancement layer (MEL) is printed as
`8388608` (`1 << 23`), not `1`. A check for `vdr_in_max == 1` calls every MEL
disc FEL.

### An HDR10+ file may carry HDR10+ only in its first frames

The probe's frame read (first two frames) said HDR10+ for a 4K film whose
HDR10+ SEIs stop after the opening: none in ten places read across the rest,
neither in the bitstream nor in ffprobe's decoded side data. A badge from the
first frames is true of the file; any "the film's HDR10+ brightness" from
those frames alone would not be. `dynamic_hdr.rs` reads across the film and
the panel says "not found across the film" for such a file.

### ffmpeg cannot write several outputs to one pipe

Reading one frame at ten places in one ffmpeg run needs ten inputs (`-ss`
each) and ten outputs; pointing them all at `pipe:1` interleaves their
buffers. `dynamic_hdr.rs` writes each to a small file in a temporary folder
and removes it. One run with ten inputs costs about a third of ten runs
(measured: 1.1 s against 2.5 s on a 4K remux on a network share). The
`concat` demuxer with `inpoint`/`outpoint` instead copied whole GOPs per
point and took 4 s.

### Your ffmpeg may not write Dolby Vision, and says nothing

To make a Dolby Vision test clip, `-x265-params dolby-vision-profile=8.1:
dolby-vision-rpu=rpu.bin` is the documented way. With an x265 built without
Dolby Vision support — the one in gyan.dev's ffmpeg build, for one — it
encodes a perfectly good HDR10 clip, exits 0, and leaves the RPU out. Check
the result with `ffprobe -show_frames -read_intervals %+#1` before trusting
it. What worked instead: encode plain HEVC to a raw `.hevc`, append the RPU as
a NAL unit of type 62 (`00 00 00 01 7C 01` + the RPU) after each picture's
slice, and remux; ffprobe then reads it as a Dolby Vision stream.

---

### A parser can end Skrin in two ways, and only one can be caught (2026-12-26)

`dolby_vision` before 3.5.0 read a damaged RPU before testing its checksum. Some
panicked; some asked for terabytes, and a failed allocation aborts the process:
no panic, no log line, nothing for `catch_unwind`. A panic while a `Mutex` is held
also poisons it, and every later `lock()?` fails for as long as Skrin runs. **Do:**
keep the crate at 3.5.0 or later; read an RPU through `dynamic_hdr::read_rpu`;
wrap one item of many in `jobs::one_of_many`; and for anything that reads a length
from a file, check it against the file before allocating.

### A Blu-ray-style Dolby Vision file has no profile on its video track (2026-12-05)

On a UHD Blu-ray M2TS, the profile 7 enhancement layer is its own stream
(PID 0x1015), and the Dolby Vision descriptor sits on that stream, not on the
base layer. FFmpeg groups the two and mpv merges them (`el_pair`, and a
`vo-passes` entry naming "enhancement layer"), but mpv's video track —
the base layer — has no `dolby-vision-profile`, and `video-params/colormatrix`
can read `bt.2020-ncl`. Anything that asks the track whether the film is
Dolby Vision gets "no" for a film that is being merged as Dolby Vision. The
same frames in an MKV (one track) say profile 7. Read the profile from the
file's probe (all streams) or from the stream group, not only from the track.

The frame's L1 is missing from `video-params/max-pq-y` the same way, yet
libplacebo gets it: the merge joins the RPU to the frame after the track's
parameters are set. With `hdr-compute-peak=no`, `video-out-params/max-pq-y`
read the same L1 (0.508) as the MKV's `video-params`. With peak detection on,
`video-out-params` holds a measured peak instead (0.34 there), so it is no
stand-in for the L1 then.

---

### HDR10+ may be sent only when it changes

An HDR10+ encode can carry the metadata only at scene changes: x265's
`--dhdr10-opt` leaves it out of every frame where it would repeat. On
such a film (2026-11-29), 10 s held 1 to 12 frames with HDR10+ where
another film held 239 of 239. That looked like a reader that misses
frames, and it is not one. The value in force is the last one sent, so
`useDvLive.ts` carries it across stretches. A stretch with no frame yet
says so ("none in this stretch yet") instead of "not readable". Only a
stretch whose frames had an RPU that could not be found counts as
unreadable.

### A file full of zeros looks like a reader bug

A Matroska file whose Cues point at bytes that are all zero fails with
"not an element ID" after a seek, while the first minutes play. One
library film (2026-11-29) was an unfinished download: 24 of 40 evenly
spread 64 KB samples were zeros. Check the bytes at the failing offset
before changing `mkv_audio.rs`.

### The Blu-ray enhancement layer is Annex B, and stuffing is not payload

In a transport stream the enhancement layer's NAL units come with start
codes (`00 00 01`), not Matroska's 4-byte lengths. So `dv_live.rs` finds
the RPU as the last unit by start codes (`rpu_in_annexb`), and trailing
zero bytes belong to the next start code. A test stream that pads its
last packet by filling the payload with 0xFF puts junk after the RPU. A
real stream pads with adaptation-field stuffing, which the reader never
sees; the test kit's `ts_packet` does the same.

### A killed program can still hold you (2026-12-22)

The time limit on ffprobe (for a share that dropped out) killed the program and then waited for its end and for the
threads that read its pipes. Both waits can outlast the limit. An `ffprobe` that is a small wrapper, as package managers
install it, dies alone: the real one lives on with the pipes open (a 1.5 s limit returned after 20 s, when the inner program
had ended by itself). A program stuck inside a read of a dead drive ends only when that read does. **Do:** run a program
with a limit through `limited::output` (limited.rs), which after the limit waits for nothing. In a test, start the clock when
the program has started: starting one on a busy machine takes as long as it takes, and is not what the limit is about.
A limit and a low priority do not go together either: on Windows a below-normal program gets next to no time on a full
processor, so it is late with nothing wrong (`limited::output` sets normal priority itself). To measure that without
loading the computer, pin the program and two busy loops to one core.

## Spatial navigation (D-pad)

Every entry below is invisible with a mouse. Hovering re-establishes focus and
clicking reaches anything, so the UI tests perfectly on a desk and is unusable
from a sofa. **Test D-pad changes with the mouse physically untouched.**

Entries marked **(before round 7)** describe the spatial library
(`norigin-spatial-navigation`) that Skrin moved by until round 7 — removed in
F4, 2026-10-31. They are kept as history: what it measured, when it updated
itself later, and the timers that corrected it are all gone, and Skrin's own
engine (focusStore.ts, focusModel.ts) gives each one's right answer by
construction (focusModel.test.ts has the cases). The unmarked entries still
apply.

### A focus key that changes is never registered (before round 7)

`useFocusable` registers a control with the spatial library **once**, when it
first mounts, under whatever `focusKey` it had then. Later renders call
`updateFocusable` with the *current* key — so if the key has changed, the
update goes to a key that was never registered, and the control keeps the
`onEnterPress` it was born with. Nothing errors; OK simply does the old thing.

`ConfirmButton` walked into it. Arming swaps its button for a Fragment holding
the confirm button first, and React keeps that first button as the same
instance. Given a `focusKey` on the unarmed button only, the key changed from
set to unset under a mounted control — and the second press armed again
instead of confirming. **Do:** keep a control's `focusKey` the same for its
whole life, or give it a React `key` so a different key means a new control.

A list whose items move does it too. Settings' search keyed each match by its
setting and its focus key by its place (`settings-search:0` for the first);
typing "r" put the OMDb key 37th, typing on to "rotten" made it first, and
React kept the button — still registered as the 37th. `setFocus` on the first
match then found nothing and the ring vanished. **Do:** when the focus key
follows the place, put the place in the React `key` as well.

### Focus cannot travel up into an overlay nav (before round 7)

Going up, the library requires a candidate whose **bottom** edge is above the
current element's **top** edge:

```js
// smartNavigate, direction 'up'
sibling.bottom <= current.top
```

A nav bar drawn *over* the content can never satisfy this — its bottom edge is
by definition below the content's top edge — and here the hero deliberately
slides further under it (`margin-top: -4rem`). No rearrangement of the markup
fixes it, which is worth knowing before spending an afternoon trying.

**Do:** put a `nextFocusResolver` on the nearest common parent of the nav and
the content (`resolveNavHop` in `src/ui/Browse.tsx`). It is consulted only after
the geometric search inside the content comes up empty, so ordinary rail-to-rail
movement is untouched — only a press that has run out of content reaches it.

Note that the resolver **replaces** the geometric search at that level rather
than supplementing it, so it has to return `null` for the directions it does not
handle, and the parent needs exactly the children you think it has. The search
view got a container of its own for that reason: without one, its grid cards
were direct children of the shell and every vertical move inside the grid hit
the resolver.

### `useFocusable` reads the context of the component it is *called in* (before round 7)

Rendering a `FocusContext.Provider` does not put your own `useFocusable` inside
it. The hook reads the context that was already in scope when the component
rendered, so all of these end up as children of the **root**, not of the shell:

```tsx
// WRONG — nav and shell both end up parented to ROOT
function Browse() {
  const shell = useFocusable({ focusKey: 'browse-shell', nextFocusResolver });
  const nav = useFocusable({ focusKey: 'top-nav' });   // context here is ROOT
  return (
    <FocusContext.Provider value={shell.focusKey}>
      <FocusContext.Provider value={nav.focusKey}>…
```

The markup looks nested and the focus tree is flat. Everything still renders,
every button still focuses, and left/right inside the nav still works — the only
symptom is that a `nextFocusResolver` on the parent never sees the children it
was written for, because they are its siblings. It silently returns `null` and
navigation just stops.

**Do:** give each container its own component (`TopNav`, `SearchView` in
`src/ui/Browse.tsx`), so the hook runs in a render scope that is genuinely
inside the parent's provider.

### Focus parked on an unmounted component is silent death (before round 7)

Each view replaces the last entirely — opening a detail page unmounts every card
on Home. The spatial system keeps pointing at whatever was focused, so after the
transition the current focus key names a component that no longer exists. No
error, no ring, and every arrow press does nothing: indistinguishable from a
frozen app.

`getCurrentFocusKey()` still returns that dead key, so testing for
`ROOT_FOCUS_KEY` alone is not enough — pair it with `doesFocusableExist()`. Every
top-level view claims focus on arrival through `useClaimFocus` in
`src/ui/focus.ts`.

The same applies at startup: nothing holds focus until something claims it, and
a remote has no equivalent of a hover to bootstrap it.

**Closing a panel that holds focus: move focus out first.** Setting focus on
the opener *after* the panel closes loses — the library's own restore fires
300 ms after the unmount and lands on the parent's preferred child. The
player's track panel sent the ring to Pause this way. `closeTracks` and
`closeStats` in `usePanels.ts` aim at the opener while the panel still exists,
so there is nothing left for the library to restore.

"First" means *finished*, not *called*: `setFocus` is asynchronous, and the
library only records the new key when it completes. Unmount the focused
control in the same tick and, under load, the library still counts it as
focused — so it schedules the restore *after* `setFocus` has cancelled any
pending one, and 300 ms later the ring leaves the opener. Home's scan notice
lost its ring to the next notice's Choose this way, about one OK in four with
the machine busy, never on a quiet one. `dismissScanTrouble` in `Browse.tsx`
removes the notice in `setFocus(…).finally(…)`, and the player's panels close
the same way (`closeOnto` in `usePanels.ts`, which skips the close when the
panel was opened again meanwhile). Found only by running the flow 30 times
over 12 workers.

### …and a claim that succeeds can still be overwritten (before round 7)

`useClaimFocus` did all of the above and a remote was *still* dead after every
launch — found by `npm run dev:mock`, with the mouse untouched. Two library
behaviours, neither visible in its API:

- When a focused component unmounts, norigin restores focus to its **parent**,
  **300 ms later** (`AUTO_RESTORE_FOCUS_DELAY`). When a whole view is replaced,
  that parent has unmounted too. And `setFocus` is itself asynchronous, so a
  claim started by a view about to disappear — the first-run panel, shown for
  the instant before titles arrive — can finish after the next view's claim.
  Either way the last word goes to a key that no longer exists.
- A view that comes back re-registers its controls under the **same stable
  keys** (`hero-play`). The dead key the system was left holding then "exists"
  again, `doesFocusableExist` says yes, the view skips its claim — and no ring
  is drawn, because the new component was never told it is focused. Coming
  back from the player landed there.

**Do:** judge liveness by what is on screen — no element has the `focused`
class — not only by the key; look again after the restore window
(`SECOND_LOOK_MS` in `src/ui/focus.ts`); and keep the watchdog there, which
spends a navigation key pressed onto dead focus on putting focus back on the
current view's landing spot. It logs `focus: recovered …` when it fires, so a
new route into this state shows up in `app.log` instead of as a dead remote.

### A page's claim takes the ring back after a return has finished (before round 7)

Back from the player to the Folders page put the ring on the first file, not
the film just played. No error: the return worked, and then the page's own
claim (`useClaimFocus(…, page = true)`) took the ring again at its second look,
about 450 ms later, once `returnFocusTo` had finished.

**Do:** a page that claims focus must claim nothing when a return was pending
as it mounted (`hasPendingReturn` at mount). And key the claim per level, here
a small `Landing` component with `key={level}`, so each folder gets its own
count of "has the person pressed anything since arriving".

### `scrollIntoView({ block: 'nearest' })` is a no-op once on screen (before round 7)

Which is what you want almost everywhere, and wrong for the top row. Arrowing
down through the rails scrolls the page; arrowing back up to the hero reveals
nothing, because the hero's buttons are already visible — so the page stays
where the rails left it, with the hero cropped and the nav floating over half an
image. The top row is the one place where the correct scroll position is
absolute, not relative: see `scrollPageToTop` in `src/ui/focus.ts` and
`keepInView="page-top"`.

The bottom of a page has the mirror problem: `nearest` stops once the last
control is visible, so text under it (a card's year, the notes under the last
setting, the credits at the foot of Settings) stays below the edge with nothing
left to press. `keepOnScreen` in the same file goes to the very bottom when
everything below the control fits on screen with it. Use it, not a bare
`scrollIntoView`, for anything focusable in the browsing views.

### A scroll between two presses sends focus backwards (before round 7)

Holding Down in Settings bounced focus from a text field back up to a button
above it, and at the bottom of the page flipped it sideways between the two
buttons of the last row.

norigin re-measures the **current** control on every press, but reuses a
sibling's position if it was measured less than 16 ms ago
(`LAYOUT_STALE_TIME`). With `useGetBoundingClientRect` those positions are
relative to the viewport, so a scroll between two measurements moves them.
Under key repeat, a press compared the current control's new position with
its neighbours' old ones: a button *above* measured as *below*, or the one
beside it did, and Down went there. The first case came from `input.focus()`,
which jumps the page to the input at once — 746 px in the mock. Stopping that
jump was **not enough**: a smooth scroll catching up with a held key moves the
page 50+ px a frame, more than a button is tall.

Found by logging every focus change with its time and scroll offset (a
`MutationObserver` on the `focused` class) and holding a key at repeat speed.
At one press every 150 ms or more it never happens, because every sibling is
stale by then and gets re-measured.

**Do:** keep `throttle` in the `initSpatial` call in `src/ui/Browse.tsx` above
16 ms. Presses further apart than the cache lasts always re-measure every
sibling at the same instant as the current control, whatever is scrolling.
It is a correctness setting, not a feel setting — lowering it to "make
holding a key snappier" brings this back.

**And** keep `throttleKeypresses: true` beside it. Without it every key-up
**cancels** the throttle, so it only ever spaces out a key held down in one
unbroken press. The first attempt at this fix set `throttle` alone and changed
nothing in the mock, whose key repeat — like many remotes' — is a stream of
separate down/up presses.

### Focusing a container picks its "first" child by stale positions (before round 7)

`setFocus` on a container with no remembered child goes to the child nearest
the top-left corner — by `|left| + |top|` of the positions norigin last
measured, not where the children are now. The first setup page mounts while
the page is still scrolled the way the welcome page left it, and its rows
were measured at different scroll offsets: on CI's Linux WebKit, and here in
any window shorter than about 560 px, the ring landed on the second row. It
passed every time at full height on Windows.

**Do:** when focus has to land on a container's first control, put the page
where it will be first, call `updateAllLayouts()`, and only then `setFocus`
(`SetupPages.tsx`, `landOn`). And run a keyboard flow that lands this way in
a short window (`page.setViewportSize`), where the scroll makes it fail.

### A control drawn a moment after its neighbours is skipped by Up (before round 7)

Found 2026-10-17 with Trakt's resume row in Settings → Keep track of what I watch. The row read
its setting itself and appeared a few milliseconds after the Disconnect button
under it. norigin had measured Disconnect where it was before the row pushed
it down, so Up from Disconnect sometimes went past the row to the section
above — about one run in three in WebKit, never with a mouse.

**Do:** read what a group of controls needs together and draw them in the same
render (`AccountSection.tsx` reads the switch with the account's status), rather
than letting one fetch its own data after the rest are on screen. A keyboard
flow that moves onto such a control straight after it appears catches it;
repeat it (`--repeat-each`) before calling it passing.

### Focusing an empty container draws no ring anywhere (before round 7)

`setFocus` on a container with no focusable children focuses the container
itself. Containers render no `focused` class, so there is no ring, and every
arrow press goes nowhere — the watchdog in `focus.ts` "recovers" onto the
view's landing spot, which descends into the same empty container again. The
Keep track of what you watch setup page in a build without SIMKL's or Trakt's app and without an
OpenSubtitles key (every build but a release) has nothing to press: two
seconds after arriving the ring vanished for good, and the box's log said
`recovered from a dead focus key onto setup-pages` fifty times a minute.

The same silence comes from `setFocus` on a key nothing has registered: the
library holds that key, on purpose — the control is focused when it
registers (`focusOnPresetKey`), which Home's landing relies on — so a claim
for a button that is never drawn leaves focus on nothing.

**Do:** a container whose content can turn out empty is `focusable` only
while it has a control (`SetupPages.tsx`, `PageBody`), and a claim's `ready`
is true only when its control will be drawn (`AccountSection`'s Connect
needs `status.available`, not just a status).

### A container that renders nothing is still a place to move to (before round 7)

`useFocusable` registers the component whether or not its `ref` is ever
attached. A rail that returns `null` when empty — Continue Watching with
nothing to continue — stays in the tree with no element, and the library
then measures it at the screen's top left. Usually something else is closer;
with the scan's notice pushing Home down a few rows, Up from Play chose the
empty rail over the top bar, and the ring vanished.

**Do:** pass `focusable: false` while the component renders nothing
(`ContinueRail`, `Rail`, `HomeNotices`). An early `return null` after
`useFocusable` is the pattern to look for.

### The library's own restore counts as "something live holds focus" (before round 7)

A page that waits for its data before claiming focus — a series' page waits
for the next episode, so Play exists — gives the library's
`AUTO_RESTORE_FOCUS_DELAY` time to act first: the button that opened the
page is gone, and 300 ms later focus is restored to whatever the library can
find, the top bar. That is a live control with a ring, so the page's claim
stood aside and the page opened on Home's tab.

**Do:** a whole page passes `page` to `useClaimFocus`: it then claims when
ready unless the person has pressed, clicked or moved anything since it
arrived. Never for part of a page — data arriving while the person browses
the list beside it would pull the ring out of their hands.

### A press nothing answers goes to the parent — and from there anywhere (before round 7)

When a group's resolver (or the library's own search) finds nothing that way,
the press is handed to the group's parent, and on up. In the player that
reached the page behind it: Up or Left from Back put focus on a control that
was not drawn, and the ring vanished until the next press. Returning `null`
does **not** mean "stay". **Do:** say which arrows a group holds with
`isFocusBoundary` plus `focusBoundaryDirections` (`stopAt` in
`useFocusGroup`); a held arrow with nothing that way leaves focus where it is.
A row holds Left and Right, the player and a page of its own all four.

### A panel that is not a closed group shares Down with the controls behind it (before round 7)

The player's details panel ("Stats for nerds") failed a WebKit test about one
run in twenty-five: Down from one group of facts to the next sometimes landed
on **Pause**. The panel's groups had no group of their own, so they and the
player's controls were all siblings, and Down chose between "the next group"
and "Pause" by distance. While the panel was still smooth-scrolling the
previous group into view, the next one could measure farther away than the
control bar. Nothing failed; the ring just left the panel.

**Do:** any panel drawn over the player or a page is `useFocusGroup('menu')`
with its own `FocusContext.Provider`, as Audio & subtitles is. Inside a menu
the group's own resolver measures only the panel's children, at the moment of
the press, so nothing behind it is a candidate whatever is scrolling.

### A focus zoom can swallow the gap to the control below it (before round 7)

Continue Watching's **Remove** sits below its card precisely so Down reaches it
— and Down never did. The card grows to 105% when focused, and the spatial
library measures the **scaled** box: the focused card's bottom edge ended 1 px
below Remove's top, so Remove never counted as "below" and Down jumped to the
next rail. The layout was right; the zoom ate a 4 px gap. Found by reading
`focusableComponents[key].layout` in the mock, not by looking.

**Do:** keep the gap to any neighbouring control larger than the zoom grows the
focused element (half the scale excess of its size, per side), in `rem` so it
holds at TV scale. And do not let a container of a card-plus-secondary-control
`saveLastFocusedChild`: arriving should land on the card, not on Remove
because it was touched last.

Sideways it is worse, because nothing looks wrong. Settings' Add movies folder,
Add TV folder and Scan now sat edge to edge, and the focused one's 106% zoom
covered the middle button entirely, so Right went straight from the first to
the third. The row had lost its `gap` (below). **Do:** every row of buttons
needs a real `gap`, not buttons that happen to touch.

A gap is not enough on a **wide** button, because a share grows with its size:
a title page's Version button, as long as a release name, grew nearly 30 px a
side at 106 % — three times the row's gap — and the button to its right
painted over its ring (every `.btn-secondary` has `backdrop-filter`, so each
is its own layer, drawn in page order). **Do:** a highlighted control gets
`position: relative` and a `z-index`, and a button's growth is capped at a
fixed amount: `scale(min(1.06, calc(1 + 0.75 / var(--w, 1))))`, where `--w`
is its width in rem, set by `noteWidth` in `FocusButton` when the highlight
arrives (CSS cannot read an element's own width).

### A control overlaid on a card is unreachable, wherever you put it (before round 7)

The corollary of "Focus cannot travel up into an overlay nav" and the focus
zoom above, and the one that decides layout. Spatial movement is geometric, so a button drawn *inside* another focusable's rectangle
— a ✕ in the corner of a card, a badge on a thumbnail — cannot be reached from
it in **any** direction: right needs the candidate's left edge past the current
right edge, up needs its bottom edge above the current top edge, and an overlay
satisfies none of them by construction.

So the position of a secondary control is a navigation decision before it is a
visual one. Continue Watching's **Remove** sits *below* its card rather than in
the corner for exactly this reason — and below rather than beside, because in a
horizontal rail a sibling to the right doubles the presses needed to travel the
rail, while one below is reached by Down and costs nothing.

### Two focusables inside one row need a container, not adjacency (before round 7)

The same geometry that stops focus reaching an overlay nav stops it reaching a
control drawn *inside* another focusable. Going right requires
`sibling.left >= current.right`; a button rendered within the row's own
rectangle can never satisfy that, so adding a second `useFocusable` next to the
row's produces a control that renders, styles, hovers and clicks — and that a
D-pad simply cannot reach. Identical symptom to a bare `<button>` (below), and
identically invisible with a mouse.

**Do:** make the row a **container** (`trackChildren`, `saveLastFocusedChild`)
holding the two focusables as children, each declared in a component of its own
so `useFocusable` runs inside the container's provider. Left/right then moves
within the row and up/down still moves between rows, because norigin walks up to
the parent level when the current level yields no candidate. `PlayableEpisodeRow`
in `src/ui/TitleDetail.tsx`.

A container is only worth having if it has a reachable child. An episode the
library does not hold has neither a play target nor anything to mark, so it is
rendered by `MissingEpisodeRow` with no focusable at all — a container whose
children are all unfocusable becomes a landing spot that swallows focus and
answers nothing, which looks exactly like the dead-key hang above.

### A button alone on its line: Down goes to the column beside it

Under a lone "Try again" nothing lay straight below, so Down jumped to the list
of files at the side, and Up from the row under it went to the button in Edge
and to the top bar in WebKit. No error; only the navigation map and a
measurement showed it. **Do:** put such a button in the row of its neighbours.

### A bare `<button>` is invisible to a remote

`useFocusable` is what puts a control in the focus tree. A plain `<button>`
renders, styles, hovers and clicks perfectly while being completely unreachable
by D-pad. Four of them survived several phases of development this way.

**Do:** use `src/ui/FocusButton.tsx` in the browsing UI. The player OSD was the
last place still holding eighteen of them — every control except the two
prompts, including audio and subtitle selection, which is the one a remote needs
most.

### Two live key handlers cannot share the arrow keys

The player binds its own `window` `keydown` for seeking; the spatial system
binds one of its own at `init()`. Both fire on every press, and **`preventDefault`
does not stop the other listener** — it is a separate handler on the same event,
and the spatial system's was registered first, so even `stopImmediatePropagation`
would be too late. Handling `ArrowLeft` in both places seeks *and* moves the
focus ring on one press.

**Since round 7 (F4):** the other handler is the focus engine's, and the
switch is the player's screen taking no keys while watching (`FocusScreen
keys={osdFocus}`, Player.tsx); the seek bar keeps Left/Right through the
engine's `onArrow`. The rest of this entry is how it was done before.

**Do:** make exactly one of them live at a time. `pause()` and `resume()`,
exported from the spatial navigation package, are the switch — the player starts
paused so arrows seek, and `resume()`s only once Up or Down brings the controls
up. The player's own handler then has to `break` on every arrow *and* on
`Enter`, or both handlers act again. A focusable that needs the arrows for
itself while the controls are up (the seek bar) takes them in its
`onArrowPress` and returns `false`, which stops the library moving the ring —
one handler per press, still.

**Also:** `resume()` before `setFocus()`. Navigation is ignored while paused, so
focus aimed at a control the system is not yet listening for lands nowhere.

**And:** `resume()` on unmount. The player pausing on the way in and not undoing
it leaves the browsing UI underneath unable to navigate at all, with no error
and nothing on screen to suggest why.

### A focus ring that lies is worse than no focus ring

The ring means "the arrow keys move between these". In the player that is only
true in OSD focus mode; the rest of the time arrows seek. Whatever the spatial
system believes is focused after the browsing UI unmounted beneath it, no
control may show a ring outside that mode — `.player:not(.osd-focused) .focused`
in `ui.css` enforces it.

### Read-on with the ring still in sight leaves the page down for good

Down with nothing below reads on (`readOn`), and Up reads back (`readBack`) —
but only while the control left behind is under the top bar. On a short page
(a setup page with nothing to press but Next) reading on moved the page 90 px
and Next stayed in sight, so `readBack` had nothing to do, Up had nowhere to
go, and nothing scrolled: the page never came back up. The suite's flow only
checked the ring was in view, so it passed. **Do:** Up that moves nothing is
the top — `backToTop` (focusScroll.ts) brings the page up as far as keeps the
ring in sight; a flow checks `scrollTop` is 0, not just that the ring shows.

### A corner button drawn over an open panel hides the ring

Skip intro and Audio & subtitles both sit at the player's bottom right, and
Skip has the higher `z-index`: with an intro on, the panel's last rows (and the
ring on them) were under the button, and a tap there skipped. Nothing reports
it — the ring's rect is on screen; only `elementFromPoint` on it tells. **Do:**
Skip is not drawn while Audio & subtitles or Chapters is open (Player.tsx).

### Back can only return to a control with a stable key

Back remembers the focus key held on each view when it was left
(`history.ts`) and puts focus back there on return (`returnFocusTo`). A
focusable declared without a `focusKey` gets a generated one, and a remounted
view generates **new** ones — so the remembered key names nothing, the wait
times out after two seconds, and focus falls back to the view's landing spot.
No error, just Back that lands at the top of the page instead of on the card
you opened. Anything a user can open something from needs a key that is the
same every time it renders, and unique on the page: cards are keyed by where
they sit as well as what they show (`rail:<heading>:<id>`, `grid:<id>`,
`search:<id>`), because one title appears in several rails at once.

### Back restores the page's scroll, and a grid's landing claim must not undo it (before round 7)

Back puts the ring on the remembered card, but the returning view is built at
the top, so the page stayed there (or ended wherever the card's focus scroll
put it). `open()` now keeps `.browse`'s scrollTop with the entry and
`returnFocusTo` sets it just before the ring lands. A grid's page claim
(`useClaimFocus`, 450 ms second look) then saw "no input since arrival" and
pulled the ring back to the first card with a smooth scroll to the top; it now
leaves a ring that is within where Back just put it. **In a test of scroll
under parallel load:** Look `Auto` may switch to the light look mid-run
(cards 38 px tall, the grid short, the page clamped to the top) — set
`setLook('full')` first, or the flow fails in one engine only.

### A pointer "really moved" cannot be told by `screenX` alone (round 12b)

`focusStore.ts` tells a real pointer move from the move some engines send
after a scroll under a still pointer. It compared `screenX`/`screenY` only —
and Playwright's WebKit reports **0 for both on every move** (a Wayland
window cannot know where it is on the screen either). The first move counted,
every later one looked like "not moved": after a key, the pointer never took
over again, and no error said so. Compare `clientX`/`clientY` as well; a
scroll under a still pointer leaves those the same too. Also: a pointer move
is not an act — it must not drop a Back return still waiting for a big page
(GitHub #30); only keys, presses and the wheel do (`countInput` vs
`countPointerMove`).

### Every press measures every sibling of the focused control (before round 7)

Left to itself the library answers an arrow press by calling
`getBoundingClientRect` on **each sibling** of the focused control and sorting
them by distance. A rail is capped at thirty cards; a grid or search is not, so
on a library of a thousand every press measured a thousand cards — nothing wrong
on a PC, a stall on a TV box, and no error.

**Do:** give a long, regular list its own focus group with
`measureChildrenLayout: false` and a `nextFocusResolver` that works out the
neighbour from the index (`CardGrid.tsx`, `gridMove.ts`; the column count is
read when the grid is resized, not per press). The resolver replaces the
geometric search for that group only, so keep the group to the cards: Back, the
order buttons and the search box sit beside it in a group that still measures.
A press the resolver answers `null` to (Up from the first row) goes on to the
parent's own search, which sees the whole grid as one block. A group with no
cards is `focusable: false`, and names a `preferredChildFocusKey`, or focusing
the group measures all its children after all.

### A big grid draws only the rows near the screen, and the ring needs rows ahead of it (round 8, part I)

Index steps (`gridStep`) work on the cards that are drawn, so a grid with rows
left out must always keep a few rows beyond the ring: past the last drawn row
a press finds "nothing further down" and stops, with no error. `CardGrid.tsx`
draws the visible rows plus three either side, and the ring's own rows too
(`navWatch` tells it when the ring moves, before the page has scrolled); Back
(`navWanted`) draws only the place it is returning to, since the page is put
there next. Empty space (padding of one measured row height) stands in for the
rest, so the page is as tall as before. Rows of unequal height (a search
result's note) cannot be skipped by arithmetic: those grids are drawn whole.
Measured on a 2-core PC with 1000 films: 100 ms a frame by keys before, 40
after (17-38 at 416 before); 6000 elements drawn before, 490 after.

The card holding the ring must stay drawn even when the page has scrolled far
from it (a wheel, the scroll bar): `CardGrid.tsx` keeps the ring's rows as a
part of their own, with empty space between. Left out, the card went, the
focus engine put the ring on another card and scrolled the page back to it — a
wheel turned fast moved the page 622 px instead of 2500 (WebView2) and 59 px a
notch instead of 149 (WebKit), with no error (round 8, part I2; e2e/big-grid
"a wheel turned away from the ring").

### A ring in `:where()` loses to any other rule without weight

`:where([data-nav-key]):focus { outline: none }` hides the browser's own ring.
Moving the buttons' ring to `:where(.btn…).focused` gave both the same weight,
and the stylesheet loaded last won: no ring on the buttons, only where the
control also had the page's real focus, and nothing failed but one flow that
reads the outline. **Do:** rules written with `:where()` depend on their order;
keep the two in the same file (base.css), the hiding one first.

### The page that scrolls must be a stacking context, or WebKit repaints every card (round 8, part I2)

`.browse` scrolls but had no z-index, so it was not a stacking context, and each
card's picture box (`position: relative`, for its badges) belonged to the
window's paint order. Whenever one card's level changed — the focused or
hovered card's zoom sets `z-index: 1` — WebKit (Linux) repainted every one of
them: about 3,800 paints and a 250 ms frame per key press at 1000 films on a
2-core PC, growing with the library, and every wheel step over the grid too
(the pointer hovers a new card). Chromium (Windows, Android) is not affected.
No error; it looks like "a big page is slow". **Do:** `isolation: isolate` on a
scrolling page (`.browse`): same picture, 47,000 paints for eight presses fell
to 284. Find such a case by counting paints, not by timing: WebKit's own
inspector (`WEBKIT_INSPECTOR_HTTP_SERVER`, its Timeline domain) reports one
Paint per layer painted.

### A picture too big to shrink is not shown as itself (round 8, part I)

`thumbs.rs` decodes at most 512 MB per picture. A poster beside a file of
14000×14000 (a 7 MB JPEG) is over that, so no small copy is made — and the page
used to fall back to the original, which the web process decodes at full size,
780 MB each: thirty on screen took a 3.7 GB PC to 66 MB free, a full swap and the
kernel's out-of-memory killer, with no error in the app. `Art.tsx` now, where a
small copy is asked for, falls back to the remote picture and then the drawn
poster, never to the original (same PC, same pictures: peak 909 MB, no stall).

The title page's backdrop and poster and Home's big picture were left out (no
`thumbRem`), so a print-size fanart (14000×14000: 780 MB; 30000×30000: about
3.6 GB) was drawn as itself there. They now pass `screenRem` to `Art`: a
screen-sized `thumb://` copy (window width, or the poster's rem, times the
pixel ratio, never above 1920 — the largest size `thumbs.rs` makes), with the
same fallback, remote picture then drawn one, never the original. **Do:** a new
picture on any page asks for a copy (`thumbRem` in a grid, `screenRem` where it
is the point); `Art.test.tsx` checks the three call sites.

### An Enter a text field acts on must stop there

A field's `onEnter` that answers at once (a sign-in against the mock) put
the ring on the next screen's first button before the spatial library saw
the same keydown, which then pressed that button too. **Do:** FocusInput
stops the event when its `onEnter` takes it.

### A rule inserted into a selector list takes the whole list

A new rule (the My list ribbon, `.card-listed { position: absolute; width:
1rem; … }`) was put after a light-look list ending in a comma —
`.card-art, .continue-art, .detail-poster, .skip-button,` — so the list
became its selectors. In the light look every poster took the ribbon's place
and size, from 0.14.0 for a week, with no error; it surfaced only when a new
control on the poster was clicked on a loaded CI runner, where Auto picks the
light look. **Do:** insert a rule only at a blank line after a `}`; a test
that matters in both looks sets `data-look` itself (e2e/cardmenu.e2e.ts).

### OK held: every repeat must stop at the card, even after it opened the menu

The card menu opens on OK held (Card.tsx). Once the card had decided "menu",
it let the next repeat through untouched; the menu was drawn by then, the
spatial library took the repeat as a press on its first item, Play, and the
film started. The e2e flow, with repeats seconds apart, passed; the real app,
with repeats 60 ms apart, did not. No error. **Do:** a card swallows every
Enter while focused, repeats included, and the menu's guard against the same
held key registers in `useLayoutEffect`, before paint. Test a hold with
real-rate repeats.

### A control that turns disabled under the ring strands it there

On the playlist page, ↑ on the first row was disabled, since nothing is above
it. Pressing ↑ on the second row moved that item to the top; its ↑ became
disabled while it held the focus, and no arrow moved the ring any more. No
error, no log line. **Do:** Up at the top and Down at the bottom are no-ops, not
disabled. Never disable a control that can hold the focus as a result of its
own press.

### Two buttons in a heading above a row of tiles: engines disagree which tile is nearer (before round 7)

On a Videos folder's page, "+ Playlist" sat beside Play all, so the two buttons
lay between two tiles. Down picked the second tile in Edge and the first in
WebKit; the navigation checker caught it. **Do:** make the heading a `row`
focus group, arrived at on Play all, and the tiles a `list` group, arrived at
on the first video, so the groups decide the move and not which tile is a
pixel nearer. A list group alone was not enough: leaving a list upwards uses
the list's whole box and skipped the heading's own Play all.

### A row that wraps hides its second line from a remote (before round 7)

A `row` group answers only Left and Right, measured; Up and Down leave it. The
title page's buttons wrap when the window (or another engine's font) is too
narrow, and nothing lies to the right of the first line's last button, so the
buttons on the second line could not be reached at all. Edge at 1280 × 720 fit
them on one line; WebKit on Linux did not, and only CI saw it. Measuring every
button, not only those on the line, was no better: Right from the second line
went back up to the first, and the walk changed with where the line broke.
**Do:** Left and Right keep to the line, then go on in reading order
(`resolveInGroup`); a flow that walks a row walks all of it both ways, once
anything loaded late (the versions) is in it, in a window narrow enough to
wrap on every engine.

---

### The spatial library calls `preventDefault` on every key, even while paused (before round 7)

Skrin's own focus engine (focusStore.ts, round 7) first ignored a key whose
`defaultPrevented` was set, so that a control keeping a key to itself could
claim it. Every arrow on Home then did nothing, with no error: the spatial
library's window listener, registered first, calls `preventDefault` (and
`stopPropagation`, which cannot stop another listener on the same `window`)
on every key in its map **before** it checks whether it is paused. **Do:** a
control that keeps a key stops its *propagation* (a card's OK held in the
capture phase, a text box's Left in React); the engine listens in the bubble
phase on `window` and never reads `defaultPrevented`.

### Enter in a text box that closes a dialog clicks the button the ring returns to

Rename on a title page and "+ Playlist"'s name field reopened themselves
after Save, on both engines, with no error: the field's Enter saved and
closed the form or dialog, the ring and the DOM focus went back to the
button that had opened it (all before the browser was done with the press),
and the browser's `keypress` that follows every Enter keydown then landed on
that button — which a browser activates on Enter — and pressed it again.
`stopPropagation` does not stop it; it is the default action of the same
key. **Do:** FocusInput's Enter calls `preventDefault` as well, which cancels
the keypress.

### A scroll animated per frame stretches on a starved page

Skrin's scroll spring (focusScroll.ts) capped each frame's step at 50 ms.
A busy CI machine — and a weak box — gave WebKit a frame every few hundred
milliseconds, so every 220 ms scroll took seconds, the flows waiting for the
page to settle ran out of their minute, and it looked like a flake in the
focus engine. **Do:** advance an animation by the time that really passed;
the spring is solved exactly for any step, so a long one just lands. Test it
with frames handed out by hand (focusScroll.test.ts), not by waiting.

### A control's place in the engine's tree is where its hook runs, not where its element is drawn (round 7, F3)

A component that calls `useFocusLeaf` / `useNavLeaf` and renders its own
`FocusGroup` registers its control under the group's *parent*, because the
hook ran above the group's provider. In the DOM the control sits inside the
group; in the tree it is a sibling before it. Down from it then skipped the
whole group (Needs attention: Enter opened a row, Down went past its panel).
**Do:** put the control in a component of its own, rendered inside the group.

### A claim must outrank a recovery, and a screen swap must remount the screen (round 7, F3)

When the control the person pressed is replaced (Connect becomes Disconnect, a
question is answered) the engine has already recovered the ring to a
neighbour by the time the successor says it wants it, so "claim only if
nothing live holds the ring" never fires. `useClaim` (focusStore.ts) also
takes it when the ring was put there by recovery with nothing pressed since.
A ring placed on purpose afterwards (`navFocus`) ends that: Settings' search landed
on SIMKL, Trakt was drawn a moment later and took it, as two answers need not come
together. An e2e where both come in one step cannot show it.
And two `FocusScreen`s that are the same element type in the same place are
one screen to React: Home's first run, setup pages and rows need `key`s, or
the second never "arrives" and its landing is not fresh.

### A tall area scrolls by its top; the ring still has to be on screen (round 7, F3)

Settings' scroll anchor is the whole layout (a row above the section's
column), taller than the window: lining it up put the layout's top under the
bar and a control far down stayed below the fold. `lineUp` now also clamps so
the ring itself is in sight. And typing room (`placeForTyping`) must stop a
glide the ring started (`stopGlide`), or the spring pulls the page back.

### Buttons side by side in a dialog are a row, or Up lands on the last of them (round 7, F4)

Moved onto the engine, the folder browser's Use this folder, Up a folder and
Cancel were plain children of the dialog's column, so Up from the first folder
went to the one just before it in the markup — Cancel, one OK from closing
the browser. The spatial library had picked Use this folder because it was
nearest. **Do:** controls side by side are a `FocusGroup kind="row"` with
the one to arrive on as `current` (the password field and its Show button
too: Right from the password's end is Show, Down is Connect).

### A test that fills a field moves the ring to it (round 7, F4)

Playwright's `fill` focuses the input. The engine follows the DOM focus
(`focusin`, focusStore.ts), so the ring is on the field afterwards, not on the
button it was on — the library ignored the DOM focus and left its ring where
it was, and a test that pressed Up to get back to the field then left it.
**Do:** after `fill`, expect the ring on the field.

### A heading far above still led the row (round 7, F7)

The one scroll rule lines an area up with the heading before it, when the
two fit. `headingBefore` looked for the last heading before the area at any
level up, so in a Settings section it found the section's title — or the
page's "Settings" — five rows of choices away, and while they fitted on
screen that heading went to the third, the focused row sat near the bottom,
and the page did not move at all for the first rows. The F3 note above
("keeps the ring in sight") was this. **Do:** a heading leads only the area
right after it: a control between them ends the search (`pressable`,
focusScroll.ts).

### The scroll rule scrolled the page behind a dialog (round 7, F7)

A dialog is drawn fixed over the page, but the nearest scrolling ancestor of
its controls is still the page, so every arrow inside the Poster dialog lined
the page *behind* it up, and Back gave the ring to its button while that
page was still gliding — under the bar, 2 runs in 30 on WebKit. Nothing
visible moved, so nothing looked wrong. **Do:** a control in a dialog
scrolls only what is out of sight (`nearest`), and read on / back never
scrolls the page behind one (`readablePage`, focusScroll.ts).

### A control disabled until a form is filled cannot be reached by remote (round 7, F7)

"Bring it in" was `disabled` until the address and key were typed. The
engine passes over a disabled control (as it must), so with a remote it was
not there at all, and nothing said why. **Do:** keep a form's button
enabled; on press, say which field is empty. Disable only while it works.

### A `<button>` centres its content vertically (round 7, F7)

Cast faces in a flex row are stretched to the tallest, and a button lays its
own content out centred, so a face whose name took two lines had its picture
pushed up out of line with the rest. A `div` does not do this, which is why
it showed only once the faces became buttons. **Do:** a button that is a
picture over words is `display: flex; flex-direction: column;
justify-content: flex-start`.

### A ring needs room the layout does not give it (round 7, F7)

An outline is drawn outside the box and takes no space, so a caption right
under a row of choices, or a line right above a dialog's Cancel, was drawn
under the ring (worst in TV mode: 4 px + 3 px offset + growth). Nothing
failed; the text was just covered. **Do:** keep `--ring-room` (ui.css)
above and below rows of controls; `ringCovers` (e2e/kb.ts) lists any text
the ring overlaps, and e2e/ring-room.e2e.ts walks screens with it.

### Round 19's nav checks proved the ring could be reached, not that it could be seen (round 20, I)

After the 0.26.0 glow-up the ring covered text again (a sign-in's Connect over
its help line), and Settings' section tabs had it cut off on both sides. The
many-step review of round 19 never saw it, for three reasons: the nav map
measures *where focus goes* (reachability, under-the-bar, off-screen), never
what the ring is painted over; `ringCovers` (kb.ts) looked at text, but only on
the five screens somebody had once seen it on, in a few keys each; and the new
look had replaced the `--ring-room` margins with its own spacing without
anything noticing, because **nothing failed**. Clipping by an `overflow` box
(the tabs' `padding: 3px` against a 7+ px ring) was never measured at all.

**Do:** `e2e/ringGuard.ts` runs inside the nav walk (`npm run verify -- nav`):
for every control of every screen, at TV 1920x1080, desktop 1920x1080 and
Android TV 960x540, it takes the painted ring (outline + offset, box-shadow
spread, the focus zoom already in the box) and fails on text under it, on the
*content* of another control under it (edge-to-edge choices are fine, their
padding is their own), and on any clipping ancestor or the window cutting it
off. One line per failure in `navmap-results/ring-guard.txt`; tolerances are in
that file only. The sticky top bar is the one overlay allowed over what
scrolls beneath it (checked for clipping only). A new screen needs a nav-map
entry (`navmap.nav.ts`), as any: the guard walks what the map walks, so a
screen the map cannot reach is a screen the guard does not see (the network
sign-in was one until round 20). Spacing is shared: a label above a field, a
row of buttons, a form's stacked parts and every `overflow` box around a
control keep `var(--ring-room)`.

### A ring measured the moment focus moved can be left under the bar (round 20, I2)

Two traps that showed only once the guard focused each control *as a key move
does* (`__navw.focusAndSettle(key, 'key')`; a programmatic focus uses `reveal`
and never the keyline rule, so the first guard saw landings, not arrivals).
(1) `lineUp` measures the page before React draws the focus's own render: a hint
that closed as the ring left Privacy's field moved everything above it 240 px
and the field ended under the top bar. `scrollFor` now looks again two frames
later (`reveal`) and brings a ring left out of sight into it. (2) A label kept
for a screen reader (a 1 px clipped span) still has text boxes that stick out
of it: the guard skips such a parent, or every icon-only button looked like
text under its neighbour's ring. And the Home/detail top bar's shade faded out
behind the tabs (`60%`), so the hero's meta line scrolled under it read through
them: shade to the tabs' foot (test in top-bar-logo.e2e.ts).

### A button disabled while a press works has nowhere to take the ring back (round 8, G1)

Needs attention's Link set `busy` while it fetched the show, which disabled
the Link button under the ring; the question it then opened ("Season 2
already has these episodes…") closed with the ring on nothing, on both
engines, no error. **Do:** while a press fetches before opening a dialog,
guard a second press with a ref instead of disabling the button.

### Two Back handlers on `window`: the one added first runs first (round 8, G1)

A dialog adds its Escape/Back listener (capture, on `window`) when it opens;
a sub-view inside it (one row's episode menu) adds its own later.
`stopImmediatePropagation` in the later one is too late: the dialog's ran
first and closed everything. **Do:** the sub-view tells the dialog through a
ref (`pickingRef`, PlaceChooser.tsx) and the dialog's handler steps aside.

### A menu's `axis` was dropped on its way to the engine (round 17 B1)

`useFocusGroup('menu', { axis: 'x' })` made a column menu: `areaFor`
(focusGroups.ts) passed `current` and `wrap` but not `axis`. The picker's
row of profile tiles took no Left or Right at all — no error, the ring just
stayed; the letter jump (which calls `navFocus`) worked, so the keyboard
flow passed and only the remote and controller ones failed. **Do:** a
group option that reaches the engine needs a flow that presses along it.

### Cards added before the ring push it out of its row

Only a key move scrolls a row (`focusScroll.ts`), so titles that a scan put
in at the front of a Home row moved the highlighted card along, past the
window's edge, and it stayed there until the next press. The browser's own
scroll anchoring does not work sideways. It looked like a flaky test: the
check measured before Home's last read (at most one a second) had landed, and
passed; on a slow CI machine it measured after, and failed.

**Do:** a row whose cards change moves with its ring's card before it is drawn
(`carryTrack`, called by `RailTrack.tsx`). In a test, wait for the last read by
what it must bring (the row's length), then measure.

## Frontend

### A condition inside `try` switches the react-hooks rules off for the whole component

The react-hooks rules run on the React Compiler, which cannot yet lower a
condition — `?:`, `||`, `??`, `?.` — inside a `try` block. It does not report
that; it skips the component. Every rule in the file goes quiet at once, and
the only trace is a crop of "unused eslint-disable directive" warnings where
disables that used to be needed no longer are. Found when adding "Find
subtitles online" to the player. **Do:** keep `try` out of components and
hooks — put the awaited work in a function outside that returns what to show
(`onlineSearch` in useOnlineSubtitles.ts, `subtitlesShown` in engine.ts) —
and treat a sudden batch of unused-disable warnings as the compiler bailing
out, not as tidying to do.

**To check rather than infer:** `npx eslint --rule '{"react-hooks/todo":"error"}'
src` names every function the compiler could not lower. Not every entry there
switches the rules off: the `try … finally` in useSkipMarkers.ts is listed,
yet a setState put in an effect in that hook is still reported. Before
concluding the rules have gone quiet, put a known violation in and see. And an
unused disable can also mean the code moved: a state setter passed into a hook
as a plain function is no longer known as a setter, so the disable that its
call needed in the component is not needed there.

### A screen's own stylesheet loads before ui.css, and loses to it (2026-12-12)

`detail.css` is imported by its component, so the bundle puts it before
ui.css, and at equal weight the later file wins. `.drawn-poster { width: 100% }`
there beat `.detail-poster { width: var(--cover) }` here: a title with no
poster had a cover as wide as the page and no words beside it, no name and no
Play. A library where every title has a poster never shows it; the mock did.
Give such a rule two classes (`.detail .detail-poster`).

### A scroll-driven animation is at its end where animations are off

A fade tied to the scroll position (`animation-timeline: scroll()`) stood at
its last frame, covering the title on an unscrolled page, as soon as
animations were fast-forwarded. Whatever an animation shows must also be right
without it. The fade under the title page's bar is now a class set by an
IntersectionObserver (`TopFade`, TitleDetail.tsx).

### A CSS block pasted into a selector list takes the list's rule with it

`.settings-row,` was the first half of `.settings-row, .settings-toggle-row {
display: flex; gap … }`. A later change inserted a new commented block between
the two lines, so the stylesheet read `.settings-row, .choice-row { margin … }`
and the settings rows silently lost their flex layout and their gap: no error,
nothing in the diff that looks like a deletion. **Do:** when adding a block to
`ui.css`, check the line above it does not end in a comma.

### `process is not defined` from guessit-js

guessit-js reads `process.env.DEBUG_*`. In Node those are harmlessly `undefined`; in a
webview the bare `process` reference throws on the **first parse call**, so the parser
appeared to work and find nothing. Fixed by a Vite `define` mapping `process.env` to
`({})` — those three debug flags are its only `process` usage.

**Lesson:** a library working under Node proves nothing about WebView2. Test in the app.

### …and that `define` value must be `{}`, not `({})`

The obvious fix has a second trap in it. esbuild requires a `define` value to be
a JS literal or an entity name, and rejects `'({})'` with:

```
Invalid define value (must be an entity name or JS literal): ({})
```

`vite dev` never validates defines, so the parenthesised form worked perfectly in
development while `vite build` — and therefore `tauri build`, which runs
`npm run build` — could not produce a bundle at all. Nothing that runs day to
day touches the failing path, so it stayed broken silently.

**Do:** run `npm run build`, not just `npm run check`, before trusting that the
app can still be shipped. `check` is `tsc + eslint` and never invokes the bundler.

### Don't swallow errors in a parser or a command wrapper

A parser that throws on every file looks *identical* to one that works and finds
nothing. Surface failures; the `catch` that hides them costs more than it saves.

### The spatial library marks every control it ever focused

norigin sets `data-focused="true"` on a control when it focuses it, and takes
it off again only when `shouldFocusDOMNode` is on — which Skrin leaves off.
So the attribute means "was focused at some point while it was mounted", not
"is focused". **Do:** read the `focused` class that FocusButton sets, never
`[data-focused]`, in tests and styles alike.

### Stale closures silently use old values

`runMatch` read a `tmdbKey` captured before the key was entered, so matching fell back
to OMDb while the UI showed TMDB as active. No error, just quietly wrong behaviour.
ESLint's `react-hooks/exhaustive-deps` is set to **error** for this reason.

**Better still:** read values that matter (API keys) from the database at use time
rather than from component state.

### The webview console is invisible from outside

`src/devlog.ts` forwards `console.*`, uncaught errors and unhandled rejections to
`app.log` (in `%APPDATA%\com.kinema.app\logs\`). Without it, frontend failures
leave no external trace at all. The Rust side writes there too, through
`crate::log!` — `eprintln!` reaches no console in a release build.

### Confirmation at the top of a long page makes a working button look dead

Settings writes every action's result to one `settings-note` banner under its
heading. When Settings was one long page, **Save commands** sat about 300 lines
further down, so pressing it saved three settings and put "Commands saved."
entirely off screen. It was reported as a dead button and proposed for
deletion; reading the handler was the only thing that showed it was not.
Settings is one section at a time now, and those fields save themselves.

**Do:** when a page is longer than a screen, put the confirmation next to the
control, or remove the need to confirm — saving on change, as Settings does.

**And:** an explicit save button next to fields that something *else* reads is a
second trap on its own. Typing a new detect command and pressing **Detect**
without saving ran the previous one, silently. `runDetect` flushes the fields
before invoking Rust, so the debounce is a courtesy rather than a race.

### A standard scrollbar property switches the styled one off

WebView2, like Chrome, ignores every `::-webkit-scrollbar` rule on an element
that sets `scrollbar-width` or `scrollbar-color` — and only the pseudo-elements
can round the thumb and drop the arrow buttons. Adding `scrollbar-color` to
"help" brings Windows' grey bar straight back. The rails and cast rows set
`scrollbar-width: none` on purpose, to stay hidden. **Do:** style scrollbars
with the pseudo-elements only (`ui.css`, after `.browse`).

### A random pick per step disagrees with itself

Up next and the Next button both ask `playlist_step`. With a fresh random
pick on each call they named different items, and Previous could not retrace.
**Do:** draw the shuffled round once and store it with the playlist
(`playlists.rs`); every step reads from that order.

---

### A page decodes a picture at its full size, however small it is drawn

`loading="lazy"` and `decoding="async"` change when, not how much. 33 posters on
one screen are 800 MB at 2000×3000 and 3 GB at 4000×6000, in the web process,
kept while the page lives. Fetching only rows near the screen cannot help the
first screen. **Do:** a card gives `thumbRem` to `Art`, and gets a small copy
(`thumbs.rs`, `thumb://`). The page cannot make the copy itself without decoding
the very picture it should not decode. A new `thumb.localhost` needs the content
security policy too, and nothing says when it is missing but the fallback.

### Full screen paused the film on every screen, switching off or not

Pressing F (or a double click) in the middle of a film paused it for ~40 ms
every time, even with display switching off. `mayswitch()` asks whether any of
the three policies is on, and the resolution one defaults to `auto`, so it is
true on every desktop; `toggleFullscreen` paused first, then `matchScreen`
found nothing to change. No error, a short stall in the picture that looked
like part of the full-screen change itself, and it was taken for #24's pause.

**Do:** pause only when a switch is certain: `matchScreen` takes a
`beforeSwitch` that `switchForFilm` awaits after it has found a target and
before it asks the screen (`useScreen.ts`, `displaySwitch.system.test.ts`).
Proved on the Linux test PC by sampling mpv's `pause` every 50 ms through two
full-screen toggles (`scripts/proof/linux-click-proof.sh`).

### Tauri takes the window out of full screen when a page's full screen ends

On Windows, `tauri-runtime-wry` (2.11) listens to WebView2's
`ContainsFullScreenElementChanged` and sets the **window's** full screen to
match: a YouTube trailer entering its own full screen makes the window full
screen, and leaving it takes the window out, whatever the window was before.
In TV mode, which is always full screen, the trailer's way out left Skrin in a
window; films then played in that window, with no display switching, and
nothing said why. Skrin's own trailer code could not see it: it never touched
the window, and the change arrives through Tauri's event queue a moment
*after* the page's `fullscreenchange`, so a check at that event still reads
"full screen". Found with a recorder in the real app (fullscreenchange,
resize, key and a 250 ms poll of `is_fullscreen`), the owner pressing
YouTube's button by hand: the test setup's WebView2 refused a frame's full
screen to CDP clicks and user-gesture evaluates alike ("not granted").

Putting full screen back after the event (at once and 500 ms later) worked,
but the owner still saw Skrin drop out and snap back for a moment.

**Do:** in TV mode no page content may take full screen. The trailer hides
YouTube's button (`fs=0`, no `fullscreen` in the frame's `allow`) and has
Skrin's own **Full screen**, which only grows the trailer inside the window
(`TrailerOverlay.tsx`, `.trailer.filled`). `tv.ts keepTvFullscreen` stays as
a safety net: on a page full-screen exit, on closing the trailer and at a
film's start (`usePlaybackEngine.ts`). Outside TV mode YouTube's own full
screen is kept: the window was not full screen, and returns to that. Any new
full-screen content in a page meets the same rule. e2e: `trailer.e2e.ts`, a
50 ms poll that the window never leaves full screen.

### Linux: any `alsa/` device is the card itself, also when not "straight to the receiver"

Choosing a named device mid-film failed with "Device or resource busy" and fell
back: PipeWire had just been playing on that card and still held it. Only
exclusive plans reserved the card. **Do:** reserve for every `alsa/` device
(`holdDevice`, audioOutput.ts).

### The 3D page is broken in WebKitGTK on a real Linux PC (open)

The nested-reflection page passes its pixel check in Edge and in headless
Linux WebKit. In the app on a real Linux PC (WebKitGTK 2.54, GPU drawing, side
by side) the second eye shows the controls and subtitles mirrored and not
squeezed, and the first eye is a little wider than its half — no error. A bare
WebKitGTK page showed no mask-free variant is enough: putting every unwanted
copy off screen plus `will-change: transform` on the eye drew correctly there,
but in the app the second eye was then empty. **Do:** prove 3D page changes
with a picture from the Linux test PC; headless WebKit does not show this.
Fail-safe in place (2026-12-06): `stereo_output` is off on Linux and 3D files
play in 2D; the cause waits for a later round.

### A dialog laid over the player is drawn once in 3D unless it is wrapped

In 3D output only what is inside the player's own boxes is shown once per eye.
The folder browser is rendered by `App`, beside the player, so it lay once
across the whole frame, half in each eye. **Do:** wrap a dialog that can open
during a film in `StereoEyes` (`src/player/StereoEyes.tsx`); in 2D it takes no
part in the layout.

### A `-webkit-box-reflect` mask is laid on before the reflection is turned over

The 3D output shows the player's page once per eye by a reflection of a
reflection (`stereoLayout.ts`): the outer reflection holds both a mirrored
and a right-way copy, and a mask must hide the mirrored half. Written as the
reflection is seen ("the far half, `transparent 50%, #000 50%`"), Edge showed
the mirrored half over the first eye and hid the copy — no error, the
geometry was right. The mask is in the coordinates of the box *before* it is
mirrored. **Do:** name the near half (`#000 50%, transparent 50%`), and check
with pixels: `stereo-output.e2e.ts` compares the two eyes' screenshots.

### `overflow: hidden` on a reflected box empties its reflection in WebKit

The eye's box had `overflow: hidden` to keep the page inside one eye. Edge
drew the second eye; WebKit (Linux, the app's engine there) drew none —
nothing in the console. Narrowed in a bare page: the same nested
reflections with the clip removed draw in both engines. **Do:** never clip a
box that carries `-webkit-box-reflect` (`stereoLayout.ts`).

### Playwright's WebKit on Windows draws no reflections

The same flow passes on Edge and draws only one eye on Playwright's WebKit on
Windows (its WinCairo port): `-webkit-box-reflect` is accepted and not
painted. The app's Linux WebKit (WebKitGTK) is a different port.
**Do:** the pixel check skips WebKit on Windows only; the Linux run
(`scripts\wsl.ps1`, CI) is the one that proves reflections in WebKit.

### `NAV_ONLY` with a screen's exact id walks nothing and passes (round 20, N)

`NAV_ONLY` filters the nav walk by screen id as a regex, and an opened item's
screen has its own id (`settings-review-item`, not `settings-review`).
`NAV_ONLY=settings-review-item` walked no screen at all, and
`NAV_ONLY='^settings-review$'` walked the list but skipped the item, so both
**passed** while the full walk failed on that item. One platform's entry of
the expected map had been left stale since round 19 this way.

**Do:** use a prefix (`NAV_ONLY='^settings-review'`) and check that the run's
output names the screen you meant; a nav run that compares nothing is not a pass.

## Testing and tools

### Playwright's WebKit on Windows is not Linux's WebKit

Playwright ships its own WebKit build per system. The Windows one is neither
WebKitGTK (Linux's window) nor Chromium (WebView2, Android's WebView), and it
disagrees with both on one navigation tie: on Android's Settings → Intros, Up
from "Off" lands on "30s before" there and on "At the end" in Edge and in
WebKit on Linux. Every release from 0.13.0 to 0.14.0 approved that "WebKit-only
tie" by hand. **Do:** take WebKit's answers from Linux (CI, WSL, a cloud
session), Edge's from Windows; `npm run verify` and the nightly map already
run them that way. A difference seen only in Windows WebKit is not a bug in
Skrin.

### WebKitGTK's bounding box of a row in CSS columns is wrong

The stats panel's All tab lays its rows out in CSS columns (`.sw-groups`,
`columns: 4`) inside a body that scrolls. On the Linux test PC (WebKitGTK,
2026-11-30) `getBoundingClientRect()` of such a row answered ~1270 px tall,
starting 590 px above the screen and as wide as up to four columns, though the
row was drawn right. `panelAudit` counted ~650 "overlaps" from it. Neither
Chromium nor Playwright's WebKit on Windows does this, so it showed only on
the PC. `getClientRects()` on the same rows gave the right boxes. **Do:** to
measure where something in CSS columns is drawn, use its `getClientRects()`
pieces, and take WebKit's answer from Linux (entry above).

### The dev server can go on serving a stylesheet from before an edit

Seen during the September UX pass: after a run of edits to `ui.css`, a reload
of `dev:mock` still had the old rules — `document.styleSheets` held the previous
`.player-label` — while script changes were arriving fine. The layout looked
wrong for a reason that was not in the code. **Do:** when a style change does
not show, read the rule back from `document.styleSheets` before theorising, and
restart the dev server if it is stale.

Scripts can go stale too: after files were rewritten by a script,
`FocusButton.tsx` was served in its old form while the other edited files were
fresh, and a whole round of scroll tests measured code that was not the code on
disk. **Do:** before believing a test in `dev:mock`, fetch the source the
server hands out (`await (await fetch('/src/ui/FocusButton.tsx')).text()`) and
check it contains the change.

### The mock library lives in the page, so a reload empties it

`mockBackend.ts` keeps playback positions, watched flags and settings in memory.
A `location.reload()` to pick up a change also throws away the state a check
built up — the watched episodes, the answered notice — and the check then reads
a fresh library as if it were the result. **Do:** set state with
`__TAURI_INTERNALS__.invoke(...)` and move between screens to re-read it, and
use the `localStorage` switches (`kinemaMockReview`, `kinemaMockUpdate`,
`kinemaMockEmpty`) for anything that has to survive a reload.

### A local picture path in the mock throws the whole screen

`Art` turns a `*_path` into an address with `convertFileSrc`, which Tauri's
`mockIPC` does not provide: the first mock value with a path (a poster beside
a file, round 6 T20) drew "Something went wrong" and the flow failed on a
missing dialog, with nothing in the test output saying why. Every fixture had
null paths until then, so nothing had needed it. Fixed with
`mockConvertFileSrc('windows')` beside `mockIPC`. **Do:** when a mock flow
fails on a missing element, print the page's console errors
(`page.on('console', …)`) before guessing; the error boundary hides them.

### A self-test's mute lasted one mpv; mpv is ended after each film (round 12b, R)

mpv is ended 30 s after the player closes (`GIVE_BACK_MS`, to give back its
memory) and a new one is started for the next film. A self-test (and the
Kinema MCP run) set `mute yes` once, on the mpv running when it began, so the
second film of a run played with sound — no error, `mute` read `yes` until
the engine was given back. The log line that gives it away is
"mpv instance … not found" between two films. **Do:** anything a test sets
on mpv for the whole run goes through `muteEveryEngine()`-style state that
`startEngine` applies to every new mpv; check a setting on the *second* film,
after a wait of more than 30 s.

### A self-test's mute is mpv's: a trailer still played aloud

The trailer is YouTube's player in the page, so its sound is WebView2's, and
the plan's mute never reached it. A picture of the trailer window played a
whole trailer on the PC of whoever was sitting there. The MCP now starts its
copy with `--mute-audio` beside the debugging port. Checked on Windows' own
meter with a 10 Hz tone nobody can hear: 0.02 without the flag, 0 with it.
**Do:** close a trailer as soon as its picture is taken, and restart the MCP
after a change to it: a running server keeps the old arguments.

### The test copy's page never shows while the installed Skrin is open

Two programs that use the same WebView2 data folder share one browser process,
and it can only have one set of arguments. The MCP starts the test copy with a
debugging port, so beside an open Skrin its WebView2 was refused: the window
came, the page never did, no error. The MCP now gives its copy a folder of its
own (`WEBVIEW2_USER_DATA_FOLDER`, %TEMP%\kinema-mcp\skrin-mcp-webview; `fresh`
empties it). **Do:** the same for anything else that starts the app with its
own browser arguments.

### Playwright empties `test-results/` at the start of every run

Any `npx playwright test`, with either config, deletes the whole
`test-results/` folder before it starts — not just its own files. The
navigation checker first wrote its map there, and the next keyboard-flow run
deleted 24 minutes of results without a word. **Do:** anything meant to
outlast a run goes elsewhere; the checker writes to `navmap-results/`.

### Most tools do not read `.gitignore`

Claude Code keeps its worktrees — whole copies of the project — under
`.claude/worktrees/`. Git ignores them; ESLint, Vitest and Vite's file watcher
do not, so `npm run check` linted and tested every copy (2,687 errors and over
a thousand test files, 2026-10-10) and the dev server watched them. All three
now skip `.claude/` (`eslint.config.js`, `vite.config.ts`); a new tool that
walks the project needs the same line.

### A fixed wait in a test is a bet on the machine (round 7, F5)

`waitForTimeout(500)` after a press "worked" until a runner was starved,
then the check ran before the page had answered (or, for "nothing happens",
long before the thing that should not happen could). 60 of them sat in `e2e/`.
**Do:** wait for a state — `expect.poll` on the focus key, `drawn(page)`
(two frames) after a press you will not poll for, `settled(page)` for a scroll,
`quiet()` in the nav checker (counts frames, not milliseconds). The few real
time checks and the input pacing go through `pause(page, ms, why)` in
`e2e/kb.ts`, the one place eslint allows `waitForTimeout`. `open()` waits
30 s for the page: expect's 5 s ended a starved startup as a failure.

### The e2e suite fails under load and passes alone (2026-11-13)

A full `npm run verify -- --all`, or any run beside a cargo build or another
worktree's verify, ended a few flows with a timeout (`page.goto`, "Previous
file" never attached) that passed alone. No app error: the app was right and
late. Cause: one worker per core, and `verify` ran the keyboard flows and the
nav walk at once, so two pools of that size plus cargo on 6 cores; WebKit on
Windows runs the same flow about 4x slower than Edge (10 s became 45 s of a
60 s test), and the first pages of a run all waited on Vite's cold
transforms. (`useFolderNeighbours` is a plain async call, no timer: not an
app race.) **Do:** workers default to half the cores (`KINEMA_E2E_WORKERS`
overrides; verify halves them again when ui and nav share the machine),
`e2e/warmupSetup.ts` loads the app once before the flows, and the dev-server
port is `KINEMA_E2E_PORT` / `KINEMA_E2E_NAV_PORT` (verify picks free ones, so
two worktrees can verify at once; a plain `npx playwright test` is still
1440). Do not answer the next one with a longer timeout or a retry.

### A lost module leaves a blank page: Windows refuses a random port now and then (2026-12-23)

About once in several full runs, one Edge flow waited 30 s for its first focus on a page that had drawn nothing, and
passed alone. One module of 378 had been refused; a module that fails is not asked for again, so the page stays blank for
good and no wait is long enough. The app, the branch and the load had nothing to do with it.
**Cause:** since version 141 Chromium asks Windows for a random port for each connection (`SO_RANDOMIZE_PORT`), and Windows
now and then answers that with error 10055, "no buffer space", with thousands of ports free. Chromium knows
(crbug.com/572515601) and asks again in newer versions; Edge 159 does not. Measured in Edge: 15 refused of 331,178
connections, none of 320,309 with the random ports off; a few lines of Python show the same without a browser. A page opens 7
connections, a full run some 3,650, so it was bound to hit a run now and then.
It has two faces. On `127.0.0.1` it is `net::ERR_NO_BUFFER_SPACE`. On `localhost` it is `net::ERR_CONNECTION_REFUSED`: `::1`
fails that way, Edge goes on to `127.0.0.1`, nothing listens there, and only the last error is told.
Windows' own events 4231 and 4266 ("all such ports are in use") come on most days with some hundred ports in use: do not
read them as a shortage. A refusal that a program can make happen once in ten thousand is found by asking a hundred thousand
times, not by loading pages.
**Do:** start Edge through `e2e/edge.ts`, which turns the random ports off (WebKit and Node never used them); the dev server and
`baseURL` stay on `127.0.0.1`, one address, so that an error is the real one. The installed app reads its own interface
without the network and cannot meet this at a start; a picture or a trailer from the internet can, as in any Chromium browser.
A failed flow leaves `page-log.txt` and `page.html` in its folder under `test-results/` (`e2e/test.ts`: import `test` from
there, eslint holds you to it). Read that file before calling a flow slow.

### A network change while a page loads drops its modules (2026-12-27)

A browser flow waited 30 s for a page that had drawn nothing, with `net::ERR_NETWORK_CHANGED` for 42 modules in
`page-log.txt`. A VPN had reconnected that very second (Windows' own log): Edge then drops every request under way, also
to `127.0.0.1`. Neither Skrin nor the load. **Do:** `e2e/test.ts` loads the page again for exactly this error, three times
at most, and says so in the run (`e2e/loadAgain.ts`). A page opened by other means is not covered. Do not add other
errors to it: each has its own cause.

### A pace measured on the real clock can pass when it is wrong (2026-12-22)

A test that asks twice and checks that at least 3 s lie between the answers also passes when its own second question comes
3 s late, which a starved WebKit does. **Do:** let the test own the page's clock (`page.clock.install`, `pauseAt`, then
`runFor`), ask both in the same moment, and check the exact gap (`e2e/home-reads.e2e.ts`).

### Screenshot baselines are per engine and per OS

`toHaveScreenshot` names a picture `name-<look>-<engine>-<platform>.png`:
Edge on Windows, WebKit on Windows and WebKit on Linux are three sets (fonts
differ; one set would fail on the others). A new engine or OS with no
baseline writes one and **passes** the first time — so a missing set is not
a green check. Linux's come from Ubuntu 24.04 (CI's image; WSL's distro is
the same): `scripts\wsl.ps1 'npx playwright test e2e/screens.e2e.ts
--update-snapshots=all'`, then copy the `*-linux.png` back. Plain
`--update-snapshots` rewrites only pictures that fail: a small change inside
the tolerance passes and the old picture stays, missing what was added. The Look is seeded
by `kinemaMockLook` in localStorage: the mock's settings are in memory, so
setting it after load is lost on a reload.

### A model-based nav map saves no time, only certainty (round 7, F5)

`navmap.nav.ts` asks the engine's pure rule (`__nav.model`) for where each
arrow goes and presses only where the ring moves (to see where it lands on
screen); a press that disagrees with the model is flagged `model-differs`.
Edge, full map: 3 m 57 s with the model, 3 m 53 s pressing everything
(`NAV_MODEL=0`) — the time is the screens' set-up and the held-key tests, not
the presses. Do not expect a speed-up from here.

### A self-test's screenshots are of whatever window is in front

`selftest.ps1` photographs the primary screen, not Skrin's window. Started
from a script while someone is using the PC, Windows' focus-stealing rules keep
the new window *behind* the one they are working in — fullscreen or not — and
every screenshot is of their browser. The run itself is fine (the report's
timeline shows every step); only the pictures are wrong, and they show someone
else's screen. **Do:** the self-test now sets the window always-on-top for the
length of the run (`on-top` in the report's timeline); if it says
`on-top-failed`, do not trust the screenshots.

### …and after a screen-mode switch they can be seconds old

On the test TV, with the refresh rate and HDR switched as a film opened, the
screenshot taken at 12 s showed the player as it was at 4 s — no times yet, a
Play icon — while the report's clock had been running for three seconds. The
one at 20 s still showed the volume as it read before the sound output opened,
and was taken as proof of a bug that was only half there. **Do:** read what
the report's timeline says was on screen (`screen` entries record the volume
label and whether the controls are shown) before believing a picture, and
read mpv with a `probe` action while the file plays. The plan's own `probe`
list runs after the player has closed, when there is no file and no sound
output to ask about.

### A mapped network drive can be missing from a tool's session (2026-11-21)

A self-test started from a tool session may run in a logon session without
the user's mapped drives: the library's paths (`Z:\…`) then open nothing —
the film fails with "Failed to execute command 'seek'", seek previews say
"could not open the file" — while the same share by its `\server\share`
path answers. `net use Z: …` there and `net use Z: /delete` after it
**removed the user's saved mapping** (`HKCU\Network\Z`), which had to be put
back by hand. **Do:** check `Test-Path` on the library path first; map it for
the test only if needed, and never delete a mapping afterwards — leave it, or
check `HKCU\Network` is unchanged.

### Moving effects into hooks moves them in React's order

A component's effects run in the order they are written; a hook's run where
the hook is called. Splitting Player.tsx into hooks (October 2026) grouped
effects that had been spread through one file, so within a commit they ran
in a different order. Usually that changes nothing — React runs every cleanup
before any effect, and state set in one batch renders once. Against
`dev:mock` it changed something: the mock backend answers at once rather
than a round trip later, so the request for the episodes either side, now
sent earlier in the batch, was answered before React drew the cleared state,
and the previous/next buttons were updated in place instead of disappearing
for a frame. Moving only that one effect earlier in the unsplit file did the
same, which is how it was told apart from a real change.

**Do:** when moving effects between components or hooks, compare the DOM in
fixed states before and after, not only the behaviour, and write down which
effects changed place and why that is safe. A difference that appears is
either a real change or the mock's instant answers; moving the one effect in
the old code tells which.

### The navigation checker's walk is part of what it measures

The checker stands on every control in turn and presses each arrow, so a
group that remembers its last control (a rail, the letter pad) answers with
wherever the walk last stood. Its first map said Up from a rail went to "the
last card" of the rail above and Up from a search result to the key "8" — both
were the memory working, the walk having just visited them. **Do:** before
calling a move wrong, ask what the walk had just focused in the group it
lands in.

### An edit during a Playwright run reloads the page under it

The tests run against the Vite dev server, which reloads a module the moment
its file is saved. Saving a component while `test:nav` or `test:ui` is running
reloads the page mid-screen: a screen comes back "not walked", or a flow fails
at a step that has nothing to do with the change. **Do:** leave `src/` alone
while a run is going (docs and notes are safe), and re-run the screen rather
than reading anything into the failure.

### A hidden browser pane never scrolls smoothly

When testing `dev:mock` in a browser pane embedded in another program: while the pane is hidden,
`requestAnimationFrame` never fires, so a `behavior: 'smooth'` scroll never
starts. `document.visibilityState` still says `visible`, instant scrolls
still work, and the result looks exactly like `keepInView` being broken — the
focus ring walks off the screen and the page stays put. Make sure the pane is
visible before believing any scroll result.

### A stubbed gamepad press shorter than a frame is never seen

The Gamepad API has no button events; Skrin reads the pads once a frame
(gamepad.ts). A test that sets a stubbed pad's button down and up again in
two quick `page.evaluate` calls often does both between two frames, and the
press is simply not there: no key, no error, and it looks like the mapping
is wrong (round 13 C). Milliseconds do not help either: 100 ms down and up
passed everywhere but a starved CI runner, where frames took longer and the
ring never moved (round 17 K, letter-jump). And a release sent as its own
call can arrive after the 400 ms repeat delay: an extra step. **Do:** tap
with `padTap` (e2e/pad.ts), which presses and releases inside the page,
down for exactly one read. Hold a button only in a test about holding.

### A glided scroll is not there yet when the next scripted press lands

A press and its two frames take less time than the scroll's glide, so a loop
of "press Down until the list is at its end" presses once more from the last
row, leaves the list, and reads the position mid-glide (round 17 K, the
details panel on CI). **Do:** walk until the ring is on the row meant, then
`expect.poll` the scroll position. And in CSS columns the last row of the
list need not be the lowest one: which column reaches furthest depends on
the fonts (5 px apart on one Linux, none on CI).

### Two key presses 25 ms apart are one key press

`Browse.tsx` sets `throttleKeypresses` with a 25 ms throttle, which is what
keeps a held arrow from racing through a rail. A scripted test that presses
Right and Enter back to back — as a browser tool's batch does — has the
Enter dropped, and it looks exactly like a control that does not respond, or
focus that will not move. No remote presses that fast. **Do:** wait between
scripted presses before believing a key did nothing.

### Restoring files after a "without the fix" build can leave cargo on the old one

Copying the originals in, building, then copying the fixed files back and
syncing from the worktree (rsync keeps the source's older times) leaves the
sources *older* than the last build, so cargo keeps the experimental build
and the tests fail for no visible reason. **Do:** `touch` the restored
files.

---

### A test clip opened from outside resumes where the last run left it

Opening a generated clip by `open-video` in a `kinema_run` resumes it from the
position the previous run saved for that path (the library copy keeps it). A
40-second clip probed to 24 s earlier opened at 24 s, ended during the check,
and the player was gone by the step that read it — a failure that looked like
the feature. **Do:** a `{call: 'seek', args: [0]}` step after opening (round 13 B).

## quick-xml (NFO parsing)

Two behaviours that both silently truncate text rather than failing. A
round-trip test — render an NFO, parse it back, compare — caught both; reading
real files would not have, because most titles contain neither an entity nor an
ampersand.

### An entity reference is its own event

`&amp;` does not arrive inside `Event::Text`. It arrives as a separate
`Event::GeneralRef` between two text events, so code that reads the first
`Text` and moves on turns `Fish &amp; Chips` into `Fish`.

**Do:** accumulate text across events and commit at the closing tag, handling
`GeneralRef` (`resolve_char_ref()` for `&#38;`, the name for `&amp;` and
friends) and `CData` into the same buffer.

### `trim_text(true)` trims every run, not the whole value

Combine it with the above and `Fish &amp; Chips` becomes `Fish&Chips` — each
fragment is trimmed individually, so the spaces around the entity disappear.

**Do:** leave trimming off and trim the accumulated buffer once.

### Fields belong to a depth, not a document

`<movie>` legitimately contains `<set><name>` and `<actor><name>`, and
tinyMediaManager writes a `<title>` inside `<set>`. A parser that takes the
first `<title>` anywhere gets the collection's name and searches the provider
for it. Only accept fields that are direct children of the root.

---

## Community skip services

### TheIntroDB and IntroDB.app are two different services

`introdb.rs` is **TheIntroDB** (theintrodb.org, TMDB ids, arrays of segments);
`introdb_app.rs` is **IntroDB.app** (introdb.app, IMDb ids, one object or null
per segment). Different people, different data, different shapes. The source
strings are `introdb` and `introdb-app`, and the settings keys
`introdb_enabled` and `introdb_app_enabled`. Reading "IntroDB" in an issue does
not say which is meant — ask.

### IntroDB.app says "nobody has timed this" with a 200

Not a 404, though its documentation lists one: an untimed title is a 200 with
every segment `null`. Both are answers and are stored for a month. Only a
failure to ask — offline, a timeout, a 429 — is not stored, or one moment
offline would mean no skip times for a month.

### Community answers contain the wrong kind of segment

Seen in IntroDB.app's real answers for films: an `intro` at the very end of a
film, and a `post_credits` scene that ended where the credits began (a
mid-credits scene, labelled as the other kind). Nothing errors; the Skip button
simply lands somewhere absurd. **Do:** read only the segments the API
documents for that kind of title, and check a scene against the credits and
the file's length before offering it (`checkedAgainstFile` in `skip.ts`).

### A cached skip row outlives switching a service off

`skip_markers` is served straight back when the local sources have not
changed. Its key used to cover only local sources, so switching TheIntroDB off
left its times on every episode already played, with no way to tell why.
**Do:** anything that decides which sources may answer belongs in the cache
key (`local_key`'s `remotes`).

---

## SIMKL

### Nobody saying no looks exactly like nobody having answered yet

The device sign-in has no "declined". A person who presses No on SIMKL's page
produces `authorization_pending` forever, the same as one who walked away.
**Do:** stop at the code's own expiry, by the clock, and offer to start again.

### Polling early locks the sign-in out

The poll timer is reset by the attempt itself, including one refused as too
early (`slow_down`). A client that retries at once keeps re-arming it until the
code expires. **Do:** add five seconds on `slow_down` and actually wait; Rust
answers the page's faster timer with "waiting" rather than asking SIMKL early.

### One grant, one live access token

Refreshing replaces the access token for everyone holding it. Two processes on
one library — a development build beside the release, or a self-test on its
copy, tokens included — cut each other off with 401s that look like random
expiry. **Do:** on a 401, look for a token someone else already refreshed
before refreshing; a self-test never talks to SIMKL.

### No date means now

A watch sent without `watched_at` is dated by the request itself, by SIMKL and
Trakt both, with no error. SIMKL's "date unknown" is `1970-01-01T00:00:01Z`, and it
reads anything before 2000 as that; Trakt's is the word `unknown`. **Do:** keep
"nobody knows when" apart from every date (`watch_history.undated`), and never
fill in the clock where a source is silent.

### Emby leaves the date out unless it is asked by name

Emby's `UserData` has `Played` but no `LastPlayedDate` until the request says
`Fields=UserDataLastPlayedDate`; nothing says it is missing. Jellyfin sends it
always. **Do:** ask Emby for it, and only Emby (`read_jellyfin`).

### An unrecognised scope becomes read-only without a word

A typo in `scope` gets a working token that fails at the first write. **Do:**
check the granted `scope` for `media:write` before storing a token.

---

## OpenSubtitles

### A value equal to the default is answered with a redirect

`machine_translated=exclude` is OpenSubtitles' default, and sending it gets a
301 to the same address without it — a second round trip per search, and
redirects are where headers go missing. The same goes for names out of
alphabetical order and upper-case values. **Do:** send only what differs from
the default, names sorted, values in lower case (`query` in opensubtitles.rs).

### A sign-in lasts about a day

The JWT from `/login` expires in roughly 24 hours; OpenSubtitles' own Kodi
add-on renews it after 20. There is no refresh token and no device approval,
so renewing means the password. Skrin keeps it (DPAPI on Windows) and, when
signing in again fails, carries on with the free allowance rather than
failing the download.

---

### Speech by loudness counts a film's music and effects as speech (2026-11-21)

Automatic subtitle timing (`sub_timing.rs`) first called a 10 ms frame
"speech" when its voice-band energy stood a fixed amount above the stretch's
noise floor. Every unit test passed on made-up sound; on a real film 40–80 %
of each stretch came out "speech" and only 3 of 8 stretches agreed, so the
check said "could not tell" on a subtitle 2.5 s late — safely, but uselessly.
**Do:** find speech by its syllables — energy rising above its own
half-second average — and take the centre channel where there is one
(`pan=mono|c0=FC`, retried on the whole mix if the track has none). Tune on
real sound, not only on made-up signals: the harness is
`cargo test --lib real_film -- --ignored --nocapture` with
`SKRIN_TIMING_VIDEO/SUB/DURATION` (libmpv copied to `target/debug/deps/lib`).

### A built-in subtitle's cue times need the video decoded

On a second libmpv handle reading a stretch with `vid=no`, `sub-start` /
`sub-end` saw 1–2 of 15 cues: subtitles advance with video frames. With
`vid=auto` and `vo=null` every cue arrives (round 10 D's measurement), at the
price of decoding the video — so `sub_timing.rs` gives that reference a time
budget per stretch and falls back to speech.

## Trakt

### Trakt counts every play it is sent

SIMKL ignores a watch it already has; Trakt records it again, as a rewatch.
"It is up to your app to verify this and not send duplicate plays." **Do:**
never send a history without first reading what the account has, and never
re-queue a batch Trakt accepted.

### Trakt's watched lists are paged, and no longer list episodes

Both found on the first real connect (2026-09-30), and both silent:
`/sync/watched/movies` answers a hundred at a time (`X-Pagination-Page-Count`
says how many pages; an account's 135 films arrived as 100), and
`/sync/watched/shows` returns the shows **without** their seasons and episodes,
whatever `extended` says — so a comparison built on it saw no watched episodes
at all. `/sync/watched/episodes` has them, but names each by its own ids, not
its show's. **Do:** read every page of the films, and ask each show Skrin has
episodes of for its progress (`/shows/:id/progress/watched`, by IMDb id, or the
Trakt id found from the TMDB id), which marks each episode `completed`.

### A refresh token works once

Each refresh returns a new refresh token and kills the old one. Store the pair
before doing anything else; a crash between the answer and the write loses the
sign-in. A refresh refused because another process already used the token looks
exactly like one revoked by the user — compare with what is stored first.

---

## Output hardware (Windows)

What the screens and the audio device can take. Every entry here is something
that fails without an error — silence at the receiver, or a picture that is
quietly not what the disc carries.

### mpv relabels a refused bitstream as AC3

When WASAPI refuses a passthrough format, `find_formats_exclusive` in mpv's
`ao_wasapi_utils.c` retries it **with the sub-format set to AC3** ("Retrying as
AC3"). A device that takes AC3 but not TrueHD then *accepts* the TrueHD stream,
and the receiver gets data it cannot decode: silence or noise, no error
anywhere. Only when every attempt fails does mpv fall back to PCM.

**Do:** never put a codec in `--audio-spdif` that the device has not said yes
to *in its own right*. `equipment.rs` asks per codec, in exactly mpv's shape:
AC3/DTS 2 ch @ 48 kHz, E-AC3 2 ch @ 192 kHz, TrueHD/DTS-HD MA 8 ch @ 192 kHz,
16-bit, IEC 61937 sub-format — and a test pins those shapes, because if they
drift from mpv a "yes" stops meaning anything.

### HDR "passthrough" is not the default

`--target-colorspace-hint=yes` sends HDR, but with `--target-colorspace-hint-mode`
at its default, **`target`**, mpv first adapts the picture to the peak Windows
reports for the screen — which comes from the EDID and is often generic. `source`
is what a disc player does: the film's own HDR10 metadata, and the TV tone maps.
`mpvOptions.ts` sets `source`; before native output (HISTORY → Native output) it
said "passes through untouched" while mpv used `target`, and nothing showed it.

### mpv sends HDR10 to an SDR screen, and Windows quietly converts it

With `target-colorspace-hint` at `yes` **or `auto`**, playing an HDR file on
the development monitor here (Windows HDR off, DXGI reporting `RGB_FULL_G22_NONE_P709`) still
logged "New swap chain configuration received from hint: … G2084_NONE_P2020".
Nothing looks broken — Windows converts the HDR swap chain to SDR itself — so
for as long as the hint was `yes`, mpv's BT.2390 tone mapping, the one chosen
deliberately in `mpvOptions.ts`, never ran on an SDR screen, and nobody could
tell. `auto` did not help.

**Do:** decide the hint from the display, not from mpv: `displayHdr.ts` sets it
`no` unless Windows has HDR on for the screen the window is on. With `no`,
`video-target-params` reads `gamma2.2 / bt.709 / 80 nits` and the swap chain
stays SDR.

**And ask again while the film plays.** Until 0.29.0 the display was asked only
before a film and after Skrin's own switch, so leaving full screen (which turns
Windows' HDR off again), a move to another screen or a switch made in Windows
left HDR10 going to an SDR screen, with nothing in the log. `followHdr` asks
400 ms after `screen-changed` (`display/win.rs`: `WM_DISPLAYCHANGE`, or
`WM_MOVE` onto another screen) and after leaving full screen. mpv follows a changed
hint in 0.1 to 0.2 s without a new window, also for a paused film.

### The stats panel's HDR row asked for a property that does not exist

`stats.ts` read `target-params/gamma`. mpv's property is
**`video-target-params`**; the other name returns nothing, and `describeHdr`
treated nothing as "tone mapping". So every HDR file said "tone mapped" — on an
HDR TV that was receiving HDR10 — and the panel whose whole purpose is to
answer "passthrough or not?" could never say passthrough. Found from the test TV
log, where the swap chain plainly went to `RGB_FULL_G2084_NONE_P2020`.

The trap that stays: **mpv answers a property it does not have with nothing**,
exactly as it answers one with no value yet. **Do:** never let "no answer" stand
for one of the answers; `describeHdr` now says it does not know.

**Since 2026-12-11** a name Skrin uses must be in `src/player/mpvProps.ts` to
compile; the fake mpv refuses any other (e2e/mpv-names.e2e.ts); the self-test
fails on a catalogued name the real mpv's `property-list` lacks and lists the
parts under a name not seen in its film; and engine.ts writes one app.log line
per catalogued name this mpv lacks, once per run.

**How to tell what really happened:** in `mpv.log`, "New swap chain
configuration received from hint" gives the output colour space, and a
`pl_shader_color_map` block containing `tone_map(` in the shader dump means a
tone curve ran — in `target` mode it does even HDR→HDR, adapting to the peak
Windows reports.

### `display-fps` is the rate the system reports, not one mpv measured (2026-11-28)

The stats panel's Refresh row said "as measured by mpv" for months. It read
`display-fps`, which is the system's word (or Skrin's own
`display-fps-override` after a display switch). mpv's measurement is
`estimated-display-fps`, and like `vsync-jitter`, `vsync-ratio` and
`mistimed-frame-count` it answers **nothing while `video-sync=audio`**, the
default (Windows, mpv 0.42, read on the real player).
`vo-delayed-frame-count` answers in every mode. **Do:** say "as the system
reports it" unless `estimated-display-fps` has a value; work forecasts such
as frame drift out from `screen_now`'s `exact_rate` (the fraction, e.g.
24000/1001) and call them forecasts.

### A half-configured Windows spatial sound leaves mpv with no audio at all

mpv's shared-mode 7.1 stream passed `IsFormatSupported` and then failed
`Initialize` with `0x887C0077`, and mpv carried on with `Audio: no audio` — a
film playing silent, no error in the UI. **Cause, found on the test TV:**
a half-configured spatial mode — the device's format dropdown switched to an
Atmos option without Dolby Access installed and spatial sound enabled. Nothing
could play in that state, not just Skrin. Once Dolby Access was set up and
only the spatial-sound option switched on, mpv's 7.1 opened normally
(`equipment:` then read `dynamic=20 static-mask=0xc1ffe`) and the fallback
never ran. Keep the fallback: a misconfigured Windows is exactly the case it
is for, and it now says so on screen.

**And what "Atmos" means there:** mpv decodes the track (a DTS:X track went
through the `dca` decoder) to 7.1 PCM, and Windows wraps that 7.1 as Dolby
Atmos for the receiver. The receiver's display says Atmos for anything played
this way; the film's own height and object sound is gone. Only "straight to the
receiver" (bitstream) keeps it.

### A failed audio open deselects the track

When mpv cannot open the audio output it logs "Audio: no audio" and
**deselects** the audio track, rather than leaving it selected with nowhere to
go. So "is a track selected but not playing?" never fires. The sign is a file
with audio tracks and none selected — which Skrin never asks for, having no
"audio off". Putting the same track back (`set aid N`) is what reopens the
output with new settings; `ao-reload` alone leaves it silent.
`silencedAudioTrack` in `audioOutput.ts`; staged in `selftest.ps1` by setting
`audio-device` to a GUID that does not exist and calling `ao-reload`.

### Exclusive mode with the default `audio-channels` is stereo

`auto-safe`, mpv's default, means "the system's preferred layout, and stereo if
there is none" — and in exclusive mode there is no system mixer to ask. So
"straight to the receiver" would have been a stereo downmix of every track not
bitstreamed. The plan sets an explicit list from the device's own answer
(`7.1,5.1(side),5.1,stereo` for an 8-channel receiver). With it, the onboard sound
here opened as `7.1 s32 … (exclusive)` — **with Windows Sonic switched on**,
which confirms exclusive output goes around Windows' spatial sound.

### The spatial audio API says "available" whether spatial sound is on or not

`IMMDevice::Activate` for `ISpatialAudioClient` succeeds on every device here
with spatial sound *off*, `GetNativeStaticObjectTypeMask` returns `0xffffe` and
`IsSpatialAudioStreamAvailable` returns S_OK — Windows provides a spatial
renderer regardless. So none of those means "Atmos for home theater is on", and
a first attempt that trusted them reported it on for all three devices.

**Do:** use `GetMaxDynamicObjectCount` alone. It is 0 with spatial sound off
and non-zero with it on — 128 for Windows Sonic, 20 for "Dolby Atmos for home
theater" set up through Dolby Access. It read 0 once with Atmos apparently on,
but that was the half-configured state (an Atmos format chosen in the device's
dropdown, spatial sound itself never enabled), in which nothing plays at all.

### Display-clock timing switches itself off while bitstreaming

With `video-sync=display-resample` and a passthrough stream, `adjust_sync` in
mpv's `player/video.c` just returns (`if (resample &&
using_spdif_passthrough(mpctx)) return;`). Nothing breaks and nothing is
logged — the frame-timing switch simply has no effect for that file. So the two
are not "incompatible", but the switch is inert.

### A bitstream played faster or slower loses whole frames, silently

At `speed` ≠ 1 with `audio-spdif` passthrough, mpv keeps sending the
bitstream (`audio-out-params/format` stays `spdif-ac3`) and puts its `drop`
filter in the chain (`[autoaspeed] adding drop`, then a `drop` line per
frame in the verbose log): whole bitstream frames are thrown away to keep up.
The receiver gets sound with holes in it; nothing errors (measured round 15 A,
generated AC-3 clip, `ao=null` and `ao=pcm`). **Do:** empty `audio-spdif`
while not at 1× and put the list back at 1× (`speed.ts`); mpv reopens only the
sound for it, mid-file (`spdif-ac3` → `float` → `spdif-ac3`).

### From Windows 11 24H2, "advanced colour" does not mean HDR

`DISPLAYCONFIG_GET_ADVANCED_COLOR_INFO` reports `advancedColorSupported` for an
SDR screen with automatic colour management, too. Ask
`DISPLAYCONFIG_GET_ADVANCED_COLOR_INFO_2` (type 15) instead: bit 4 is
`highDynamicRangeSupported`, and `activeColorMode == 2` means HDR is on. It is
not in `windows` 0.61, so `equipment.rs` lays it out by hand, from wingdi.h.
Older Windows refuses type 15 and the code falls back to the old query, where
advanced colour did mean HDR.

### mpv does not notice the screen changing mode

Switch the development monitor from 59.972 to 23.976 Hz under a playing file and mpv's
`display-fps` stays at 59.972 — its window is a child of the app's, and the
display-change message never reaches it. Everything that uses the number goes
quietly wrong: display-resample timing, and the stats panel's cadence row,
which would report 3:2 judder on a screen now running at an even 1:1.

**Do:** after a switch, set `display-fps-override` to the rate Windows reports
for the new mode (`QueryDisplayConfig`'s exact fraction, not the nominal
23.976 — mpv warns that even slightly wrong values spoil display-sync), and set
it back to 0 on restore, when mpv's own stale value is right again.

### A full-screen window keeps the size of the mode it was made full screen in

On the TV PC, with the desktop at 1080p, Skrin switched the TV to 4K for a 4K
film and the film went on playing in the top-left quarter of the screen: the
window was still 1920×1080. Tauri sizes a full-screen window once, to the
screen's bounds at that moment, and Windows moves nothing when the screen
changes mode under it. No error; the stats panel then blamed "the desktop is
set lower than the video", which was no longer true. Reproduced on the second
monitor (720p switched to 1080p: mpv's `osd-dimensions` stayed 1280×720). A
desktop already at 4K, switching only HDR, never showed it.

**Do:** after a switch and a restore, and whenever Windows sends
`WM_DISPLAYCHANGE`, set a full-screen window to its screen's bounds as Windows
reports them now (`display.rs` → `fit_window`, `display/win.rs` →
`fit_to_screen`); app.log says "full-screen window … → …". The self-test's
`windowAndScreen` call reads window, screen and picture side by side.

### Turning HDR on puts back Windows' own HDR mode

On the test TV, a switch that set 4K@23.976 and *then* turned HDR on ended at
4K@**30** — the mode that screen had last used with HDR — and from a 1080p
desktop at 1080p@30. Windows keeps a mode per HDR state and restores it when
HDR changes. **Do:** change HDR first, then the mode, and check the mode
afterwards (`switch_screen` sets it again if it moved, and logs "asked for …
and Windows kept …" if it still did). Restore in the reverse order.

The same round left the TV receiving 4K 60 Hz while Windows reported a 1080p
desktop — the desktop scaled up to a signal nobody asked for — and only a full
mode change in the NVIDIA panel cleared it. `ScreenNow.signal` reads the signal
actually on the cable (`QueryDisplayConfig`'s target mode), the one before the
first switch is saved, and `restore` forces a full mode change (`CDS_RESET`) if
the signal did not come back with the desktop.
That forced change is belt and braces and must never fail the restore: it
once returned its error before the record was cleared, and a record saved on
a day the desktop was 4K@60 — a mode the TV no longer offered — failed at
every launch and after every film, and stood in for the real desktop at
every switch (TV PC, round 8 J). A refused forced change is now logged and
the record cleared.

### A temporary display mode dies with the process; HDR does not

`ChangeDisplaySettingsEx(…, CDS_FULLSCREEN)` never writes the registry, and
when the app was force-killed with the development monitor at 1080p@23.976, Windows put it
back to 2560×1600@60 by itself within seconds. Turning HDR on
(`DisplayConfigSetDeviceInfo`) is a persistent Windows setting and would stay
on. That is what the restore record in `display_restore` and the restore at the
next launch are for — the mode half is belt and braces, the HDR half is the
belt.

### Windows lists 23.976 Hz as `23`

`EnumDisplaySettings` gives whole numbers, and the NTSC rates are listed one
below the round figure: `23` is 23.976, `59` is 59.94, `119` is 119.88. That is
the convention madVR and Kodi rely on. The *current* mode is exact —
`QueryDisplayConfig` gives it as a fraction (`59972/1000` on the development monitor here) — so
use that for anything already running.

### The old mode call refuses a rate the link has room for only in a smaller colour format

On the TV PC (desktop at 4K 30 Hz, 10-bit YCbCr 4:2:2, set in the graphics
driver), a 59.94 fps film asked for 4K@59.94. `EnumDisplaySettings` listed the
mode, and `ChangeDisplaySettingsEx`'s `CDS_TEST` answered "not supported"
(`DISP_CHANGE_BADMODE`). Windows' own Settings set the same mode at once, at
8-bit YCbCr 4:2:0: the link had room for 4K60 only in the smaller format, and
the old call keeps the format the link is in. The film played at 30 Hz with
every second frame left out, and app.log was the only place that said so.

**Do:** when `CDS_TEST` refuses a listed mode, ask as Settings does —
`SetDisplayConfig` with the desktop's new size, the path's refresh as an exact
fraction, no target mode (`DISPLAYCONFIG_PATH_MODE_IDX_INVALID`) and
`SDC_ALLOW_CHANGES`, validated first (`display/win.rs` →
`set_mode_letting_driver_fit`). Not saved to the database, so `reset_mode`
(`ChangeDisplaySettingsEx(NULL)`) still puts the desktop's mode back — proven
on a second monitor at 50 and 59.94 Hz — but unlike `CDS_FULLSCREEN` it does
not die with the process: the restore record covers a crash. The link's format
before is kept in the record and the restore checks it came back. The details
panel says a refused mode (Motion) and a lowered link (Colour depth).

On the TV PC (GTX 1070, receiver in its limited 4K mode) that call was taken
without an error and Windows still kept 30 Hz — `SDC_ALLOW_CHANGES` let it pick
the nearest mode the link could carry in the format it was in. So it is no
cure: the "asked for … and Windows kept …" check after every switch is what
catches it, and the details panel is what says it.

### Probing the device's formats needs nothing open

`IAudioClient::IsFormatSupported` in exclusive mode answers without opening the
device, so it is safe to ask at any time. It cannot answer while another program
holds the device exclusively (`AUDCLNT_E_DEVICE_IN_USE`): report that as
"busy", not as "no", or a receiver in use by something else looks like one that
takes nothing.

---

## Environment (Windows)

### A running Skrin does not see a program installed after it started

The same as the shell entry below, inside the app: a process keeps the `PATH`
it was started with, so `Command::new("ffmpeg")` fails for an ffmpeg winget
installed a minute ago — winget adds `%LOCALAPPDATA%\Microsoft\WinGet\Links`
to the *user* `PATH` in the registry, which nothing running re-reads. No
error, only "not found" until the next start. `ffmpeg.rs`
(`installed_since_start`) looks in the registry's `PATH`, winget's links
folder and its package folder when the bare name is not found. Anything else
Skrin learns to install the same way needs the same.

### Spawned shells inherit a stale PATH

Newly installed tools won't resolve. Refresh from the registry at the top of each shell:

```powershell
$env:Path = "$([Environment]::GetEnvironmentVariable('Path','Machine'));$([Environment]::GetEnvironmentVariable('Path','User'))"
```

### Killing the app leaves Vite holding port 1420

`tauri dev` then fails with "Port 1420 is already in use". Kill the listener too:

```powershell
Get-NetTCPConnection -LocalPort 1420 -State Listen -ErrorAction SilentlyContinue |
  ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }
```

### A new Rust can refuse code that passed yesterday

A lint added in a new release fails code nobody touched. It happened twice
while CI took the newest Rust by itself (`rust-toolchain@stable`): 0.7.0's
release commit, and every push once 1.101.0 was out. So the version is named in
`rust-toolchain.toml`, and only the Nightly run tries the newest.
**Do:** raise it as CONTRIBUTING, "The Rust version", says. rustup picks the
toolchain by the folder `cargo` is run **from**, not by `--manifest-path`: run
from outside the repository, it is not the named one.

### `cargo build` fails while the app is running

The running `.exe` is locked. Stop `kinema` first. `npm run app:build`
checks for the process and says so, rather than letting it surface as a linker
error.

### `libmpv-2.dll` must sit beside the **exe**, not beside the wrapper

The plugin looks for `libmpv-wrapper.dll` in the executable's directory *and* in
`<exe dir>/lib`, so putting the pair in a `lib/` subfolder looks like it should
work. It does not: `libmpv-2.dll` is a load-time dependency of the wrapper, and
Windows resolves that through its own search order, which starts at the
**executable's** directory and never looks in the directory the wrapper itself
was loaded from.

The failure is at load, before any of this app's code runs, so there is nothing
in `app.log` — and `mpv.log` does not exist yet either.

**Do:** copy both DLLs next to the exe. `scripts/build-app.ps1` does.

**And this is why the Tauri bundler is off in `tauri.conf.json`**
(`bundle.active` is `false`; only `tauri.installer.conf.json`, passed with
`--config`, turns it on, with the DLLs mapped beside the exe). It used to be `true` with
`"resources": ["lib/**/*"]` — which installs the pair into `<install>/lib/`,
exactly the layout described above. An MSI or NSIS build from `tauri build`
therefore produced an app that installed cleanly, launched cleanly, and then
failed the moment you pressed Play, with nothing in either log. Nobody had ever
run it, because `build-app.ps1` passes `--no-bundle`.

The installer (2026-10-17) is built from `tauri.installer.conf.json`, which maps
the DLLs to sit beside the exe, and it was tested by *playing a file* — an
installer that starts the app proves nothing. Keep it that way.

### Running a newer setup by hand uninstalls instead of updating

The NSIS "already installed" page pre-selects "uninstall before installing"
and runs the old uninstaller without `/UPDATE`: Tauri unpins and deletes the
shortcuts and our `--uninstall-cleanup` drops the default-player entries. The
page cannot be told to pass `/UPDATE`, and `hooks.nsh` is read before the
template's variables, defines and plugins exist (no `$UpdateMode`, `${VERSION}`
or `nsis_tauri_utils::` there). So `hooks.nsh` has a `MUI_CUSTOMFUNCTION_GUIINIT`
function that, for a newer setup started without `/P` or `/UPDATE`, starts the
setup again with `/P /UPDATE /R` and quits. `.onGUIInit` is MUI's: defining it
yourself fails. Proof: `scripts/sandbox-installer-update.ps1` (previous release
→ new setup with defaults). A real taskbar pin cannot be made by script, so
the Sandbox run uses a copied shortcut for it.

### Windows Sandbox: the app needs WebView2 found its own way, not the installer's

A sandbox has no WebView2. Setting the EdgeUpdate `pv` value and mapping this
PC's WebView2 folder in makes the setups pass (exit 0), but the app itself then
opens "Could not find the WebView2 Runtime" (an error box with a sound) and
never creates its data folder: its loader does not find the engine by that
value. Many sandbox runs were lost to this, each looking like a test failure.
`WEBVIEW2_BROWSER_EXECUTABLE_FOLDER` set machine-wide to the lent version's
folder is what the loader reads. Every `scripts/sandbox-*.ps1` does it through
`scripts/sandbox-common.ps1` (`Add-SandboxWebView2`), which also stops a run
with a result line if the engine is missing, before any app starts. A new
sandbox script uses that helper; nothing else. Also: a self-test run keeps its
library beside its plan, so a test of the real library starts the app plainly.

### A new product name is a new program to the installer

Tauri's NSIS installer files everything under the product name: the install
folder (`%LOCALAPPDATA%\<productName>`), the Apps entry
(`Uninstall\<productName>`), the shortcuts (`<productName>.lnk`) and the
"already installed" check. Renaming Kinema to Skrin would have installed Skrin
beside Kinema with no error: two Apps entries, two Start-menu entries, one
library. `hooks.nsh`'s `NSIS_HOOK_PREINSTALL` runs Kinema's uninstaller first
with `/S /UPDATE _?=<old folder>` (update mode: no library question, no
default-player clean-up), then deletes the shortcuts an update leaves. The app
id (`identifier`) is separate and decides the data folder, so it stayed
`com.kinema.app`. Linux has the same trap: a new package name installs beside
the old one. apt follows the deb's `Conflicts`/`Replaces` and removes Kinema
(checked with `apt-get install -s`). dnf does not: `dnf install ./skrin.rpm`
and `dnf upgrade ./skrin.rpm` both left Kinema installed beside Skrin on the
Linux test PC, `Obsoletes` or not, and an unversioned `Provides: kinema` makes
dnf read the `Obsoletes` as Skrin's own. Only `dnf swap kinema ./skrin.rpm`
swaps them, so the release notes say that.

### A clean Windows lacks `VCRUNTIME140.dll`, and error 126 blames the wrong file

The plugin's prebuilt `libmpv-wrapper.dll` needs Microsoft's Visual C++ runtime
(`VCRUNTIME140.dll`), which a fresh Windows may not have. Then the player cannot
start: "Failed to load libmpv-wrapper", Windows error 126, "module not found".
That error names the wrapper, which is there, and not the runtime it needs,
which is not. The ZIP had this fault too, and it hid for a long time because
every PC used for testing already had the runtime, and the Sandbox harnesses
copied `vcruntime140.dll` in.
**Do:** Windows builds the wrapper from its pinned source with the C runtime
built in (`scripts/build-mpv-wrapper.sh`, `crt-static`), and `skrin.exe` has
its own built in already. **Never copy a runtime into a test sandbox** — it
hides exactly this.

### Verify a Rust rebuild by timestamp

`cargo build` output is easy to misread when filtered. Compare the binary's mtime
against the source file you just edited.

---

### Splitting one file's changes over two commits: never `--unidiff-zero`

Without `git add -p` (no interactive tools here), staging some hunks of a
file by piping `git diff` into `git apply --cached` works — but with `-U0`
and `--unidiff-zero` the pure insertions land on the wrong side of their
neighbours: a component's opening line moved below the code that followed it,
a fallback prop went to another `<Art>`. No error; the commit was simply a
different file (caught only by `git diff HEAD`). Use `-U3` hunks and plain
`git apply --cached`, write and read the patch as **bytes** (Python's text
mode on Windows turns every `
` into `
` in the index), and check
`git diff` afterwards shows only the other feature's lines.

### Stopping a film does not give back mpv's memory

After 4K, mpv holds about a gigabyte of picture buffers and decoders for as long
as it runs: `stop` and `drop-buffers` change nothing. Only ending it does. On
Linux that alone leaves most of it with the process, in the allocator's free
lists (565 MB against 190): `malloc_trim(0)` after ending it is what returns it.
**Do:** nothing by hand; `giveBackEngineSoon` in engine.ts ends it 30 s after the
player closes and the next film starts it again. Anything set on mpv only once
per run would be lost with it: options belong in `startMpv` or the file's opening.
The timer must be set in the same moment the player unmounts, not after the
asynchronous stop, or it lands after the next film's `startEngine` cleared it,
and ends mpv under that film.

### A UDP send to a closed port breaks the next read on Windows (2026-12-06)

Copy a library's search found nobody on Windows while Python on the same PC
found the receiver. The search also asks this device (127.0.0.1); nothing
listens there, so Windows answers "port unreachable", and hands it to the
socket's **next `recv_from` as an error** (WSAECONNRESET) — ahead of the real
answers. A loop that stops at the first error stops there, with no error shown.
Linux drops it. **Do:** in a UDP read loop, stop only on a timeout or
would-block; read on past any other error (`copying.rs` `ask`, its test asks a
closed port first).

## Linux, and building it from Windows

### pkexec from an app started over SSH finds no password window

Skrin's update button hands the package to `pkexec dnf|apt-get install`, and
polkit asks the *session the process belongs to* for its password window. An
app started from an SSH shell belongs to the SSH session, which has no
graphical agent: pkexec gives up at once with exit 127 ("Error creating
textual authentication agent … /dev/tty"), though the desktop's agent is
running. A desktop launch (Plasma 6, GNOME) puts the app in a systemd user
scope, outside any session, and polkit then uses the user's graphical
session. **Do:** start test copies over SSH with `systemd-run --user --scope
skrin …`; then KDE's "Authentication Required" window appears as for a person.

### A Windows path in a test is one file name on Linux

`Path::new(r"C:\tools\ffmpeg\bin\ffmpeg.exe").parent()` is `C:\tools\ffmpeg\bin`
on Windows and **empty** on Linux, where a backslash is an ordinary character.
Four Rust tests passed for months on Windows and failed on their first Linux
run for that reason alone. **Do:** build test paths with `join`, never from a
Windows literal, unless the test is about Windows paths.

### Rebuilding a path from its parts loses its root

Splitting on separators, dropping empty parts and joining with `/` turns
`\\NAS\TV\Show` into `NAS/TV/Show` and `/media/TV/Show` into `media/TV/Show`.
Compared with the library folder afterwards, nothing on a network share or on
Linux was "inside" it, and no error said so. **Do:** cut a parent off the end
of the string; never rebuild one.

### File names are case-sensitive on Linux

`tvshow.nfo` does not find `TVShow.nfo` there, and the result is simply "no
NFO". Any file named by the user or by another tool is looked up through
`util::existing_file`, which searches the folder when the exact name is
missing (and does not on Windows, where the filesystem already ignores case).

### Code only Windows uses is dead code to Linux's clippy

Helpers shared by design but called only from a `#[cfg(windows)]` module
fail `-D warnings` on Linux (and the other way round). **Do:** allow it on
those items by name — `#[cfg_attr(not(windows), allow(dead_code))]` on the
function, as `display.rs` does for its two signal helpers and
`audio_reserve.rs` for Linux's — and on a whole file only when all of it
is one system's (`equipment/edid.rs`, Linux's EDID reader). A file-wide allow
outlives its reason: `display.rs` kept one after Linux gained its own
switcher, and it hid from Linux's clippy whatever that switcher stopped using.

### A constant used only off Android is dead code to Android's clippy

A constant (or helper) used only inside `cfg(not(target_os = "android"))` code
passes every local check and fails CI's Android clippy under `-D warnings`.
Nothing on a desktop shows it. **Do:** give the item the same `cfg`, as the
frame constants for Videos have. It happened twice in round 10 (seek
previews' `prepare`, then all of `sub_timing.rs`, a desktop-only feature whose
platform-free core has no caller on Android): for a module that is all one
such core, one `#![cfg_attr(any(target_os = "android", target_os = "ios"),
allow(dead_code))]` at its top, with the reason beside it. **Check before
committing** a module whose callers are desktop-only, as CI runs it — in WSL,
in the Android kit's copy (`~/kinema-android`, which has the generated
Android files): `NDK_HOME=~/Android/ndk/<NDK_VERSION>`, the
`CC_/AR_aarch64_linux_android` lines from ci.yml, then
`cargo clippy --manifest-path src-tauri/Cargo.toml --target
aarch64-linux-android --all-targets -- -D warnings` (~30 s once built).

### New files on Linux are readable by every account

Windows' app data is private to its user; a folder created on Linux with the
default umask is not. Skrin's holds sign-in tokens, so `util::keep_private`
makes it `0700` at every start.

### Inside WSL, `npm` is Windows' npm until Linux has its own

WSL appends Windows' `PATH` to Linux's. With no Linux Node installed, `npm`
resolves to `/mnt/c/Program Files/nodejs/npm` and a build silently mixes the
two systems. **Do:** install Node in the distribution before anything else.

### `wsl` hands its arguments to a shell, and pipes gain a CR

`wsl -d Ubuntu -- wslpath -a C:\x\y` passes the path through bash, which eats
the backslashes — the repository's own path survived only because its spaces
made PowerShell quote it. **Do:** use `wsl --exec`, which runs the program
directly. And text piped from PowerShell into a native program ends in CRLF,
so a script fed to `bash -s` ran `npm run check<CR>`. `scripts/wsl.ps1` writes
the script to a file with LF endings instead.

### One checkout cannot serve Windows and Linux

`node_modules` and `src-tauri/target` hold one platform's binaries, building
across `/mnt/c` is slow, and with `core.autocrlf` the files here have CRLF
endings that no Linux checkout has. `scripts/wsl.ps1` snapshots the working
tree through git (uncommitted work included) into `~/kinema` in the
distribution and runs the command there. That copy is a mirror: never edit it.

### A path stored in the library carries the separator of the system that wrote it

Cached artwork is stored as `artwork` + the system's separator + a file name,
and read by joining it onto the data folder. A Windows library opened on
Linux said `artwork\52.jpg` — one file name there — and every picture
"failed" and was quietly fetched from the network again; the only sign was a
warning per picture in `app.log`. `artwork::use_this_systems_separator`
rewrites them at every start. **Do:** store anything relative with `/` or
rewrite it on open; never let a stored path depend on where it was written.

### On Linux, mpv opens a window of its own

`force-window=yes` keeps an idle surface for the transparent window to show,
and on Windows that surface lives in Skrin's window through `--wid`. On
Linux it does not, for two different reasons. Under Wayland the plugin
cannot give mpv a window at all ("Window embedding via --wid is not
supported on Wayland"). Under X11 it does — `options/wid` reads Skrin's
window — but mpv still picks its Wayland context first whenever
`WAYLAND_DISPLAY` is set, and opens its own window anyway. Only an explicit
`gpu-context` would make it draw into Skrin's window, and on X11 that is on
top of the page, not under it.

### A library's warnings go nowhere unless something listens

The libmpv plugin reports through the `log` crate. Nothing listened, so its
one useful sentence — why mpv got no window — was never written anywhere,
and the first Linux runs could only guess. `applog::forward_library_logs`
now sends every library's warnings and errors to `app.log`, named by crate.

### In WSL, Mesa renders in software unless told otherwise

Ubuntu's Mesa in WSL picks `llvmpipe`, and mpv refuses a software renderer
— it tries every context and ends with no picture, while playback, the
clock and the events all look fine. `GALLIUM_DRIVER=d3d12` is WSL's route to
the real card (`glxinfo -B` then names it); `selftest.sh` sets it inside
WSL. With it, mpv decodes on the card (`hwdec-current` = `nvdec-copy` on
the development PC).

### The libmpv wrapper crashes on a client message

`script-message` is the obvious way for an mpv key binding to tell Skrin
something, and the first key pressed took the whole program down. The
wrapper (libmpv-wrapper v0.1.1, `src/event.rs`) walks a client message's
arguments until it meets a null pointer, but mpv gives a count, not a
terminator; it reads past the end. Nothing in Skrin may send or cause a
client message while that stands. Keys come through an observed property
instead (`mpvKeys.ts`).

### `user-data` looks made for passing values, and is not

Values set under `user-data/…` come back from a string read as JSON —
`"9a"`, quotes included — so a binding's `cycle-values` never recognises the
current value and a key pressed twice is one change; `add` on them is
refused (`-2`). A plain string option nobody reads (`term-status-msg`, with
`terminal=no`) behaves as expected.

### mpv runs a mouse button's binding when the button is released

An ordinary binding on `MBTN_LEFT` (`keybind`, input.conf) runs on the
*release* — mpv marks mouse buttons "emit on up" so a double click can be
told from a click — so nothing bound that way ever hears the press, and a
seek bar cannot be dragged. Only a script's binding with `complex = true`
is told both. That is why the mouse on mpv's own window goes through a Lua
script (`pointer/mouse.lua`), and the keys do not.

The script reports through a property, and Skrin hears a property's latest
value, not every value it had: a quick click's press and release can fall
between two readings. Each report therefore carries the last several
events, numbered (`mpvMouse.ts`).

### mpv can know of a click on its window and not where it was

A window opened under a pointer that has not moved since may be told of a
button but never where the pointer is: mpv then says 0,0, and `mouse-pos`'s
`hover` still says true (seen in a nested GNOME). 0,0 is the corner Back
sits in. The script acts on a click only after a move since the window
opened; the first move puts it right.

### A press and release handed to WebKit together are no click

A touchpad tap reaches mpv's window as press and release in the same moment
(mpv's script then reports one "press"), and Skrin handed both GDK events to
the page back to back. WebKitGTK dropped the pair whole: no mousedown, no
mouseup, no click, and no error (GitHub #40, GNOME). A gap of 20 ms was
enough, so a release handed on less than 30 ms after its press now waits out
the rest (`pageMouse.ts`, `RELEASE_AFTER_PRESS_MS`); events keep their order.
Found in `scripts/headless-gnome-selftest.sh` — GNOME Shell headless with its
own virtual pointer, no window on any screen, and an mpv of 0.38 or later
(WSL's 0.37 cannot scale the page and makes Skrin fill the screen instead,
which hides GNOME's window layout). At scale 2 its pointer takes the screen's
pixels, and the player's controls are smaller (icons without words): aim from
a photo, or a click lands between buttons and rightly pauses.

### Made-up DOM events cannot drag a slider; GDK events can

`dispatchEvent(new MouseEvent(…))` runs the page's handlers but not the
browser's own: no `:hover`, and a range input's thumb does not move. A GDK
event built in Rust and handed to `gtk_main_do_event` — what WebKit's own
test runner does — is taken by WebKitGTK as the user's, covered window or
not: hover, dragging, its own double-click counting from the event times
(`pointer/linux.rs`). Build it with the C functions: `gdk::Event::new`
copies the new event and leaks the original, one per mouse move.

### A covered WebKitGTK window stops producing snapshots

On Linux the player's page reaches the screen as a snapshot mpv draws
(`overlay.rs`), taken while mpv's window covers Skrin's. With the WebKitGTK of
2026-10, in nested KWin 5.27 and GNOME 46, the snapshots simply stopped
arriving after about a second — no error, the callback never runs — because the
compositor stops asking a covered window to draw, and WebKit's DMA-BUF renderer
waited for it. `WEBKIT_DISABLE_DMABUF_RENDERER=1` kept them coming.

That setting cost browsing smoothness on every Linux computer (22–37 frames a
second on a weak one, against 60), so since 2026-11-08 the card draws and the
snapshots are watched instead (`webkit_drawing.rs`): one not back within 3 s is
remembered, and the next start on that system draws on the processor. With
WebKitGTK 2.52 and 2.54 the stop was **not** seen anywhere it was looked for:
real KDE + Intel, headless Sway, nested KWin, an X11 display, and even with the
compositor frozen for 6 s. A frozen *page* process does not imitate it either:
its own requests freeze with it, so nothing waits. The fallback's trigger has
therefore never fired for real; its file and its next start were checked by a
unit test and a start with the file in place.

### `crate::log!` before the log is open goes nowhere

`applog::write` drops a line while no log file is set, and the file is set in
`setup`. Anything decided in `run()` before that (how WebKit draws) has to keep
its sentence and say it later (`webkit_drawing::say_choice`).

### On Android, `Log.i` never reaches a bug report

It goes to Android's own log, which a user cannot read. The player said why a film
would not play there for months, and every report came without it. In Skrin's
Kotlin use `Say.i`, `Say.w` or `Say.e` (`Say.kt`): Android's log and `app.log`
both. `StartNote.kt` is the exception: its steps come before the log is open, and
`startup.rs` brings them in.

### Frame gaps are not the screen's rate

The Look check read the screen's pace from the quickest tenth of the gaps
between frames. Where frames come unevenly — a late one, then an early one to
catch up — that read 8–11 ms on a 60 Hz screen, with the processor drawing *and*
with the card, and Auto chose Light "on a screen that takes one every 11 ms".
The system knows the rate: on Linux GTK has it from the display server for the
monitor the window is on, on any desktop (`page_screen_hz`); elsewhere the
equipment check's. Gaps are the last resort.

### Two listeners of one property shared a "last seen" number

The player hears mpv's mouse script through an observed property whose value
lists the last events, numbered (`mpvMouse.ts`). The engine kept the last
number it handed on in one module-level variable — and two listeners were alive
during every film on Linux (one of them, the first ever made, across all films;
why it lives on is not known). Whichever heard a change first marked the events
seen; when that was the long-lived one, the player's own found nothing new and
the page heard no mouse for the whole film. On the slow Linux test PC with the
processor drawing that was about half the openings, with the card none — a
race, so timing decides. Which events are new is now decided once, where they
reach the page (`pageMouse.ts` `handMouseEventsToPage`), and any listener may
offer them.

### A transparent window without DMA-BUF loses everything but what just changed

That same setting has a price if the window is see-through. WebKitGTK then
repaints only what changed, and on a transparent window the rest is not kept:
hovering a button left that button alone over the desktop, and a real KDE
Wayland box with an Intel card showed the whole page missing, with no error in
any log (GitHub #17). Our WSL and headless runs never showed it, which is why it
reached a release. So Linux's window is opaque (`tauri.linux.conf.json`), which
costs nothing: mpv has a window of its own there, so nothing has to show through
Skrin's.

The page stays transparent, and that is what the player needs. The photo for mpv
asks WebKit for a transparent background, and keeps its see-through parts with an
opaque window behind it (seen on that box: the film moving behind the controls).
If the photo ever came back solid, the controls would hide the film, again with
no error: after a change here, look at a real picture, not the logs.

Linux's config replaces the main config's whole window list rather than adding to
it, so a new window setting has to go in both; a test in `capabilities.rs` fails
if they drift apart.

### `overlay-add` takes a size to scale to only from mpv 0.38

Before that it has exactly nine arguments, and eleven are refused ("has only
9 arguments"). `overlay.ts` tries with `dw`/`dh` and falls back once; the
unscaled page then only lines up when Skrin's window is the screen's size.

Decide that by `mpv-version`, not by the failure. The error that reaches the
page is the plugin's generic "error running command" — the "9 arguments" is
only in `mpv.log` — and the same error comes from an mpv shutting down as the
player closes. The first version took any failure for an old mpv: on the test
stick, mpv 0.41 logged "cannot scale the page" as each run ended, and in use
that path would have made Skrin's window full screen after the player had
gone.

### mpv draws the page's photo over its own `osd-overlay` drawing

The Sound objects room drawn by mpv itself (`osd-overlay`, ASS) came out
under the open panel, dimmed by its background: mpv puts `overlay-add`
pictures (the photographed page) over its ASS overlays, whatever `z` says.
So the page leaves a hole in the photo where mpv draws (`setOverlayHoles` →
`overlay_frame`'s `holes`, cleared in the pixels), and the drawing brings
its own backdrop. Seen with red test discs on the Linux test PC, 2026-11-29.

### Quitting with mpv still running crashes on Linux

The plugin shuts mpv down only when a window's close button is pressed.
Skrin also quits by itself — Leave → Close, sleep, shut down, the end of a
self-test — through `app.exit`, and mpv was left running. On Linux the
graphics library then unloads its driver while mpv's video thread is still
drawing with it: a segfault in the `vo` thread during `exit()`, after
everything else had worked (seen in a nested KWin under gdb; WSLg happened
to survive it). `RunEvent::Exit` now destroys mpv first, on every system.

### Quitting with a film on a dead network mount: three silent waits

A film on a share that has stopped answering (sshfs stopped, a dead SMB
server) left Skrin running after its window closed, with nothing in the log:

1. The close button never reaches `ExitRequested`: the mpv plugin's own
   `CloseRequested` handler prevents the close, destroys mpv (which waits on
   the demuxer's read for good) and only then closes the window. A quit
   limit armed in `ExitRequested`/`Exit` never starts. Arm it at the main
   window's `CloseRequested`.
2. `std::process::exit` runs the exit-time clean-up, and that waited on the
   mount too: the limit fired, logged, and the process stayed. End with
   `_exit` (Linux) / `TerminateProcess` (Windows).
3. Even then a thread stuck on the mount keeps the ended process listed
   (defunct) until the mount answers — the kernel's doing — and its single-instance D-Bus name stays owned, so the next start
   waits on it for good. Give the name back (`tauri_plugin_single_instance::destroy`)
   before ending. `engine.rs`, `arm_exit_limit`.

### GNOME's colour mode 2 is not HDR

Mutter's `DisplayConfig` lists a screen's `supported-color-modes` as
numbers: 0 is the default, **1 is BT.2100 (HDR)**, and GNOME 50 added **2,
"sdr-native"** — wide-gamut SDR from the EDID's primaries, offered on screens
that cannot do HDR as well. A screen without HDR therefore lists `[0, 2]` and
one with it `[0, 2, 1]`, so "the first one that isn't 0" picks the wrong
mode. Asking for 2 is accepted, and reading the state back says 2, while the
TV stays in SDR and the compositor goes on telling clients "gamma 2.2, 80
nits" — nothing reports an error. Ask for 1 by number.

### Cinnamon answers GNOME's questions under its own name

Cinnamon's window manager, Muffin, is a fork of Mutter and kept
`DisplayConfig` request for request — the same `GetCurrentState` and
`ApplyMonitorsConfig`, the same shapes — but renamed the service to
`org.cinnamon.Muffin.DisplayConfig` at `/org/cinnamon/Muffin/DisplayConfig`.
Asked by GNOME's name, a Cinnamon session answers nothing, and Skrin used to
offer no switching there at all. It answers in Cinnamon's X11 session (Linux
Mint's default) as well as on Wayland, lists no colour modes and has no HDR.
To test it without a Cinnamon machine, Xvfb is not enough: its one mode has
no refresh rate (Muffin reports `1920x1080@-nan`), and it will not take new
ones. Xorg's dummy driver with modelines in its config gives real modes.

### The ELD files in /proc belong to ports, not to sound devices

`/proc/asound/cardN/eld#C.P` is one file per graphics-card pin, and on many
cards (NVIDIA's among them) the kernel attaches a pin to a PCM device only
when something is plugged in. The receiver on the TV PC was `eld#0.4` and played
on PCM device 3 ("HDMI 0", `hdmi:CARD=…,DEV=0`); nothing in the file says so.
Matching by position works until a second screen is connected. ALSA's `ELD`
control (interface PCM, `device` = the PCM number) holds the same bytes for
the device it is attached to — read that.

### zbus reports a taken bus name as an error

`request_name_with_flags` with `DoNotQueue` on a name someone else owns
returns `Err(zbus::Error::NameTaken)`, not `Ok(RequestNameReply::Exists)` as
the D-Bus reply would suggest. Code that matches on the reply never reaches
its "ask the owner" branch — the device reservation (`audio_reserve.rs`)
gave up on every card the sound server held until a stand-in holder
(`scripts/reserve-holder.py`) showed it. Map `NameTaken` to `Exists`.

### NVIDIA's Vulkan fails if its device files were never made

The driver needs `/dev/nvidia-modeset` and `/dev/nvidia-uvm` besides
`/dev/nvidia0` and `/dev/nvidiactl`. On Ubuntu its udev rule makes them
(`ub-device-create`); on a live USB session with the driver added to the
persistence that never happened, and the driver still loaded, GNOME ran on
it and OpenGL worked — but every Vulkan window failed at
`vkGetPhysicalDeviceSurfacePresentModesKHR` with `VK_ERROR_UNKNOWN`,
`vulkaninfo` crashed inside the driver, and NVDEC could not start. Making the
two files (`mknod`, as `nvidia-modprobe` would) fixed all three at once. mpv
hides the failure by falling back to OpenGL and playing: two failed `…vk`
contexts followed by `Initializing GPU context 'wayland'` in `mpv.log` is the
sign. Check `ls /dev/nvidia*` before blaming mpv.

### NVIDIA's Vulkan offers no HDR colour space on Wayland

With GNOME in HDR, the compositor tells mpv "PQ, BT.2020" — and NVIDIA's 580
driver still lists only `VK_COLOR_SPACE_SRGB_NONLINEAR_KHR` for the window's
surface (mpv.log: "Available surface configurations"). With nothing HDR to
pick, mpv converts the film to SDR and `video-target-params` says gamma 2.2,
BT.709, 203 nits; nothing is logged as an error. OpenGL is no way round it:
mpv has no colour-space hint there and targets BT.1886. This is the driver,
not Skrin, and not fixable by an option: on such a machine HDR films play
tone-mapped to SDR. (Mesa's Vulkan for AMD and Intel is meant to offer the
HDR colour spaces through `wp_color_management`; not yet tried here.)

### `kscreen-doctor` sometimes crashes, and one crash used to cost a session

Plasma 5.27's `kscreen-doctor -j` aborted now and then on its own heap
corruption (`corrupted size vs. prev_size in fastbins`, exit by SIGABRT) —
twice in three Skrin starts under a nested KWin, both while a film was
starting, and not once in 200 calls made one after another or in pairs
under load. Skrin asks once per launch which desktop it is on, so one crash
at that moment meant "not a desktop Skrin can ask" for the whole session:
no switching, and the equipment check saying it could not read the screens,
with nothing else logged. `kscreen.rs` now asks once more when the program
ended by a signal (an ordinary failure, such as an unknown mode, is not
repeated), and `desktop.rs` logs why a Plasma session was not recognised.
Plasma 6.6's did not crash once in a full run on a real TV (six Skrin
starts, a switch and a restore), so it may be 5.27's alone; the retry stays.

### Tiling desktops tile Skrin's window beside the film's

On Linux the player's controls are a photo of Skrin's window drawn over
mpv's. Sway and Hyprland tile windows, so when mpv's window appears Skrin's
is squeezed beside it (933 of 1920 pixels on Hyprland) and the photo is
scaled to the film's shape — stretched and soft, with no error anywhere; on
GNOME and Plasma windows float and it never showed. Both float a window
whose minimum and maximum size are equal *when it appears*, so
`display.rs` → `player_window` hides Skrin's window and shows it again
undecorated at the screen's size, fixed, while the film is full screen.
Undecorated matters: GTK's invisible shadow margins and title bar made a
"1600×900" window 1560×860 of page. It must stop floating when the film
leaves full screen (it would sit over the windowed film) and get its own
full screen back only when the player closes (or it covers the film).
Floating is for sharpness only, not for shape: no desktop's size is trusted.
Sway 1.11 floated it 90 pixels larger than asked, so the page is laid out in
the largest box of the film screen's shape that fits the window
(`overlay.ts` `stageFor`, `#root` sized from `--stage-w/h`) and only that
box is drawn; `app.log` says `overlay: page W×H, drawn W×H on mpv's W×H`.

### A film's window that opened full screen has no place to go back to

mpv's own window opens full screen, so the desktop never placed it. When it
leaves full screen, GNOME (46) puts it at 0,0, in the video's size and with its
top under the top bar: Back and the title could not be reached, and Skrin's
bigger window showed a second set of controls round it (GitHub #40), at 100 %
as at 150 %. Plasma places it, but in the video's size, so a 1080p film on a
1080p screen had its controls under the panel. No Wayland program can say where
its window goes; maximised is the one place it can ask for. So the film's
window is maximised when Skrin's own fills the screen, or when the desktop
draws no frames (`zxdg_decoration_manager_v1` is not offered), as nobody could
then move it (`display.rs` `film_maximised`, `engine.ts` `maximiseOnceOut`).

**The order matters, and the wrong one looks right in every log.** Asked to
maximise while it is still full screen, GNOME answers "maximised" with the size
0×0, meaning "choose", and mpv keeps the full screen's: `window-maximized` says
yes and the title is still under the bar. It did so at 100 % and not at 150 %,
so test both. Plasma ignored the request altogether. **Do:** leave full screen,
wait until mpv's size has changed (the desktop has answered), then maximise.

### WebKit tells the page nothing of a controller while another window is in front

WebKitGTK gives a page its pads only while the page's own window has the focus.
During a film mpv's has, so `navigator.getGamepads()` goes quiet, on top of the
frames that stop coming: every button was dead, with no error. mpv reads pads
itself with `input-gamepad` (through SDL; Fedora's and Ubuntu's are built with
it), and `mouse.lua` hands the presses on. Four things to know:

- It is read once, at mpv's start, and an mpv built without it does not know the
  option and **would not start**: ask first (`mpv_reads_pads`).
- mpv hears a pad whatever window is in front. The script counts a press only
  while mpv's `focused` is true, or a pad would steer the film from behind a game.
- SDL takes over SIGTERM and SIGINT unless `SDL_NO_SIGNAL_HANDLERS=1` is in the
  environment, and mpv drops what comes of it: `kill` would no longer end Skrin.
- A stick pushed aslant is told as one direction, its release, and then the
  other. The script takes a second direction within 250 ms for the same push.

To try it without a controller: `sudo python3 scripts/linux-pad.py "8:y 10:b"`.

### `AppHandle::restart` on the window's thread skips the whole exit

A Tauri command without `async` runs on the window's thread, and there
`app.restart()` starts the new process and calls `exit(0)` at once:
`RunEvent::Exit` never comes. The player is not shut down, the screen keeps the
film's mode, and the log lacks "Skrin closed", so a report calls it a crash.
From any other thread the same call goes through the exit. **Do:**
`app.request_restart()`, which does so from both. `scripts/restart-selftest.sh`
shows it in the running app.

### Changing the screen under a window leaving full screen froze mpv for a minute

On Linux, leaving full screen used to set mpv's `fullscreen=false` and then
put the screen's mode back at once. In a nested GNOME Shell the desktop
answered that pair with a window of **1×1** (`mpv.log`: `Resizing due to
xdg from 1920x1080 to 1x1`). A paused film is redrawn at the new size, and
with `correct-downscaling` shrinking 1920×1080 to one pixel takes a filter
thousands of taps wide (`Required filter size 4320 exceeds the maximum
allowed size of 4096`), which libplacebo writes out tap by tap: a 300 KB
shader that took the graphics driver close to half a minute per pass. mpv
answered nothing else meanwhile, so every property read, the stop and the
next film waited 50–60 s and then all answered at once. No error anywhere;
`mpv.log` just has a gap. It happened in every paused run tried (both
the Back button and the Back key), depending only on which of the two
requests the desktop handled first; while playing it never showed.

**Do:** where the picture is mpv's own window, put the screen back *first*,
while that window is still full screen and simply follows the screen
(`useScreen.ts` → `leaveFullscreen`), and do not take it out of full screen
at all when the player closes — the window closes with the film. Skrin's
own window (Windows) keeps the old order.

### Hyprland's report does not show HDR it passes through

With its defaults, a full-screen HDR window takes Hyprland's passthrough
path: the window's HDR metadata goes to the screen and the screen's own
colour setting is untouched, so `hyprctl monitors` keeps saying `srgb` and
an 8-bit format while the TV is in HDR. The connector says what is sent:
`modetest -c` shows `Colorspace` and `HDR_OUTPUT_METADATA` (empty when
SDR); Hyprland's log (`debug:disable_logs = false`) says `[CM] Updating HDR
metadata from surface`.

---

## Android

### A new Kotlin `@Command` is refused until build.rs lists it (round 14)

The app's own plugins (media3, storage, network) are `InlinedPlugin`s in
`src-tauri/build.rs`, and their permission is "allow every command *listed
there*". A `@Command` added to the Kotlin class and called from the page
builds and installs fine, then the call is refused by Tauri's permission
check — and a caller that treats a failure as "no" (links.ts asked
`television`, and took a refusal for "not a TV") does the wrong thing with no
error on screen. **Do:** every new Kotlin command goes into the plugin's
`.commands(&[…])` list in the same change, and is proven once on the
emulator, not only by a test of the page's side.

### A plugin with no Android side breaks the build twice

`tauri-plugin-libmpv` and `tauri-plugin-single-instance` have no mobile
code. Moving them under a target-specific dependency
(`cfg(not(any(target_os = "android", target_os = "ios")))` in Cargo.toml)
is not enough: `capabilities/default.json` still names `libmpv:default`,
and tauri-build stops on Android with "Permission libmpv:default not
found" and a list of hundreds of others. **Do:** put such a plugin's
permissions in a capability file of its own with `"platforms"` limited to
the desktop systems (`capabilities/player-mpv.json`). In Rust, `#[cfg(desktop)]`
and `#[cfg(mobile)]` come from tauri-build; `engine.rs` is the one place
the player plugin is named.

### Android's Back closes the app from any screen

The system's Back — a remote's Back button, a phone's gesture — is not a
key the page receives. Tauri's activity sends it to the WebView's own
history, and Skrin has none, so Back in the middle of Settings left the
app for the TV's home screen. **Do:** listen with `onBackButtonPress`
(`@tauri-apps/api/app`); with a listener present Tauri leaves the press to
it. `backButton.ts` passes it on as a `BrowserBack` key press to whatever
has focus, which every screen already handles.

### A held key's repeats are not marked as repeats

Android's WebView gives `event.repeat === false` for every repeat of a held
key, on current versions too (seen on Android 16 with a key held through
`uinput`; `input keyevent` cannot hold one). Code that drops a held OK by
`event.repeat` alone works everywhere else and fails there with no error: My
list changed 26 times in 1.5 seconds. **Do:** take a key that comes again
before its `keyup` as the hold (`followHold` in focusStore.ts, useScrub.ts),
with a time limit for a release that never arrives. In a browser test, send
the repeats with `repeat: false`.

The other side of it: **a press made in the page needs its release.** The keys
mpv's own window hands over (Linux) had none, so a second OK within 0.7 s was
taken for the first one held and lost, and two quick Rights went 13 s instead of
20. And a key sent straight to `window` runs its listeners capture first in
WebKit, but in the order they were added in Chromium: one engine can hide what
the other shows.

### OK does nothing until an arrow has been pressed

At start the WebView does not have Android's focus. An arrow key goes
looking for something to focus and finds it; the remote's OK (DPAD_CENTER)
does not, so on a fresh start OK on the first-run page did nothing, twice.
**Do:** request focus for the WebView when it is created
(`MainActivity.onWebViewCreate`).

### Tauri's folder picker does not exist on Android

`open({ directory: true })` from the dialog plugin rejects with "Folder
picker is not implemented on mobile". Android TV 11 and later often has no
system folder picker either, and where there is one it answers with a
document address, not a path the scanner can walk. **Do:** ask
`chooseFolder` (`library/folders.ts`), which opens Skrin's own browser
wherever the capabilities say `folder_picker: false`.

### Android shows an app only the kind of file it asked for

From Android 13, reading a USB drive by path needs READ_MEDIA_VIDEO, and
with only that a folder lists its videos and subfolders — the `.srt`,
`.nfo` and `.skiptro.json` files beside a film are simply not there, with
no error. Up to Android 12 READ_EXTERNAL_STORAGE shows every file. **Do:**
treat a missing sidecar on Android as possibly hidden; "All files access"
(MANAGE_EXTERNAL_STORAGE) brings them back, and is granted in the system's
settings, not in a dialog. On Android TV that screen is a list of every
app, whichever of the two intents opens it; the person has to find Skrin
in it (`StoragePlugin.kt`).

### `run-as` does not see what the app sees on a drive

`adb shell run-as com.kinema.app ls /storage/…` answers "Permission
denied" even when Skrin has been allowed to read the drive: the
permission belongs to the app's process, not to its user id in a shell.
**Do:** check what Skrin can read through Skrin — the folder browser,
a scan, a self-test plan that plays a file from the drive.

### Android says the HDMI output takes a format it then refuses

A box with its own surround setting at "never" still reported DTS through
HDMI, Media3 passed a film's DTS through, and Android refused the output
(`ERROR_CODE_AUDIO_TRACK_INIT_FAILED`): the whole film failed. **Do:** treat
any failure of the sound renderer as a reason to step down, not to stop
(`Media3Plugin.kt` `fallBack`).

### Media3 leaves out sound it cannot play, without an error

A track neither decoded on the device nor offered by the HDMI output for
sending on untouched (TrueHD on most devices, even with a receiver that
takes it) is marked `NO_UNSUPPORTED_SUBTYPE` and simply not chosen. No
error comes, so a fallback that waits for one never runs, and a film whose
only sound is that track plays silent with no word. **Do:** once the
tracks are known, if none of the sound tracks is chosen, choose one that
can play, or say the film plays without sound (`Media3Plugin.kt`
`soundLeftOut`).

### Android's surround setting is not what a box does

`Settings.Global` `encoded_surround_output` read 1 ("never") one night
and 2 ("always") the next on an operator's box, while the box's own menu
was what decided whether surround reached the receiver. Repeating it in
Settings told the user something false. **Do:** report what the player
did — Media3's `onAudioTrackInitialized` gives the encoding that reached
the output (compressed and not offloaded = passed through) — and say
the device's own settings can overrule what Android reports.

### Media3 cannot tell Atmos in a Matroska file

A film whose track is Dolby Digital Plus with Atmos (E-AC-3 JOC) comes out
of Media3's Matroska reader as plain `audio/eac3`, and its output encoding
as E-AC-3: the receiver still showed Atmos, because the stream went through
untouched. **Do:** never claim Atmos from Media3's format on an `.mkv`; name
what it reports ("Dolby Digital Plus 5.1").

### Media3 gives no frame rate for a Matroska file

`Format.frameRate` is unset for every `.mkv` tried, though Media3's
Matroska reader reads the file's frame duration (`DefaultDuration`) — it
never turns it into a rate. Matching the screen's refresh rate to the film
then had nothing to match. Waiting for frames to be shown does not help
either: the film is held paused while the screen switches. **Do:** work it
out from the video samples' times as Media3 reads the file ahead, which it
does while paused (`FrameTiming.kt`, wrapping the extractors). Matroska's
times are rounded to a millisecond, so it takes about 4.5 s of film to tell
23.976 from 24; the rate is snapped to the standard one it is, and a file
whose frames are not evenly timed gets none rather than a guess.

### Android's MediaExtractor leaves tracks out of a Matroska file

Reading a file's facts for the badges with Android's own `MediaExtractor`
looked complete and was not: on Android TV 14 a Matroska file with E-AC-3,
AC-3 and SubRip tracks came back as its picture alone, another kept its AAC
and lost its AC-3, no file had its mastering or light levels, and an .mp4 at
23.976 frames a second said `frame-rate` 24 (an integer). No error for any of
it. **Do:** read with Media3's own extractors, the ones the player uses
(`FactsPlugin.kt`), which listed every track. Even those need checking per
fact: Media3's `lumaBitdepth` said 8 for a 10-bit VP9 .mkv whose container
states none, so it is trusted only where Media3 reads it from the picture's
setup (HEVC, H.264, AV1); and x265 writes HDR10's mastering and light levels
only into the picture's SEI, which no extractor reports, so the first
picture's SEI is read (`probe_android.rs`).

### "Never past the device's capabilities" turns off the picture too

After a sound fallback the player was built with
`setExceedRendererCapabilitiesIfNecessary(false)`, so that a sound track
the device cannot play is not chosen again. The setting is for every kind
of track: a box's decoder listed a 4K HEVC film's level as beyond it
(`NO_EXCEEDS_CAPABILITIES`), though it had just shown that film's first
frame, and the reopened film played as sound alone over a blank screen.
**Do:** apply it to the sound only — `DefaultTrackSelector.selectAudioTrack`
overridden (`Media3Plugin.kt` `soundOnlySelector`) — and leave the
picture Media3's own leeway.

### A choice can land on the player a fallback is replacing

A sound fallback builds a new player, which reads the film's tracks
afresh. The page reads the tracks and chooses the remembered subtitles a
moment after the film opens; when the fallback falls in between, the
choice reached a player with no tracks yet, was refused, and the
subtitles never came on. Whether it happens is a matter of milliseconds
(a subtitle file beside the film was enough to shift it). **Do:** a choice
that finds no tracks yet waits for them (`selectTrack` → `choose`); the
film is the same, so its tracks are numbered the same.

### Media3 1.11 ignores `setAudioCapabilities`

Building the sink with `DefaultAudioSink.Builder.setAudioCapabilities(
DEFAULT_AUDIO_CAPABILITIES)` to stop passthrough did nothing: Media3 1.11
works the HDMI output's capabilities out again in its own output provider,
and passed DTS through anyway. **Do:** wrap the sink
(`ForwardingAudioSink`) and answer unsupported for anything that is not
decoded PCM; then Media3 decodes, or picks a track it can decode.

### Media3 does not open `.m2ts`

A Blu-ray stream file (`.m2ts`, 192-byte packets) fails with "None of the
available extractors": Media3's transport-stream reader reads 188-byte
packets, and the 192-byte ones of `.m2ts` are not recognised. Skrin reads
them with its own extractor (`M2tsExtractor.kt`), which hides the 4 extra
bytes of each packet from Media3's reader and turns the places it gives out
back into the file's own. It is added ahead of Media3's list in
`FrameTimingExtractors`. A disc's streams differ from a broadcast's too, in
ways that give no error:

- Media3's factory reads stream type 0x80 (a disc's uncompressed sound) as
  video and 0x86 (DTS-HD) as an ad marker. `BdTsPayloadReaderFactory.kt`
  decides these first. Dropping 0x80 made an LPCM disc play silent with no
  track listed and no word: `BdLpcmReader` gives it as PCM, the disc's
  big-endian samples and channel order turned into the WAV order.
- ffmpeg, making a `.m2ts`, writes AAC and MPEG sound as stream type 0x06
  ("private data") with no descriptor; Media3 reads that as nothing, so the
  sound was silently missing. The start of the file is looked at for what
  those streams' bytes are (`BdCoreScan.soundByBytes`).
- Dolby TrueHD (0x83) is one stream holding the TrueHD access units and, now
  and then, a Dolby Digital frame. Media3 has no reader for it. It is given
  as two tracks, TrueHD and the Dolby Digital "core".
- **A track Media3 is told of must get a format**, or preparing the film
  waits for it until the end of the file. A TrueHD stream without a core
  would hang if its core track were made regardless, so the start of the
  file is scanned for one first (`BdCoreScan`). A track made after
  Media3 has the tracks is dropped without a word.
- A disc's Dolby Digital Plus (0x84, 0xA1) is an AC-3 frame followed by
  E-AC-3 dependent frames. Media3's reader makes a sample of each frame and
  flips the track between `ac3` and `eac3`: the sound output reopened five
  times a second and stalled. `BdEac3Reader` joins them into one sample with
  one format (channels of all the frames together, each place counted once,
  at most 8: a first count read the dependent frame's channel map in the
  wrong order and gave 11, which the decoder refuses).
- Bytes the extractor looks at ahead (`peek`) are moved down in the input's
  buffer on every read after, so a long look ahead costs more than its
  length; and a loop over every byte of it is seconds on a weak box. The
  look for a Dolby Digital core is 1 MB and reads headers, not bytes.
- Picture subtitles (0x90) come one segment to a packet; Media3's reader
  wants a whole display set in a sample.

Tried on streams put together to this layout and played through Media3's
own reader on a computer; not yet on a file from a disc.

### A 1080p TV gives the page 960×540

Android TV's WebView draws at twice the density, so on a 1920×1080 screen
the page is 960 by 540 CSS pixels, not 1920 by 1080: the TV layout is laid
out for a much shorter screen than the photo suggests. A browser check at
1920×1080 passed while the first run's buttons sat half off the real TV.
**Do:** check layouts for Android at 960×540.

### Tauri never tells an Android plugin that the app left the screen

`Plugin.onStop` and `onResume` exist, and Tauri 2.11 generates the observer
that calls them (`TauriLifecycleObserver` in the generated
`TauriActivity.kt`), but never registers it. Nothing fails: the calls just
never come. A film went on playing behind the home screen, holding the
box's only video decoder, until the operator's own TV app took it away.
**Do:** register it in `MainActivity.onCreate`
(`ProcessLifecycleOwner.get().lifecycle.addObserver(TauriLifecycleObserver)`);
registering it twice is harmless if a later Tauri does it too.

### A change the manifest does not name throws the window away

Android makes a new window for any change of screen, input or text that
`android:configChanges` leaves out, and Tauri then loads the page afresh in the
same process. The Media3 player belongs to the old window: back on Home, the
film went on as sound with nothing to stop it. `density` (a phone unfolded,
another resolution), `navigation` (a remote joining), `fontScale` and
`colorMode` were missing from Tauri's own template. No error, no new process;
only `devlog started` twice in the log. **Do:** name every change in
`AndroidManifest.xml`, and let go of the player in `onDestroy` for the reasons
that cannot be named (`Media3Plugin.kt`). `android-bench.sh check reconfig`
changes the density under a film.

### Media3 gives a source up after three tries

Its default is three retries, about 3 s, and an error found while there is still
film in the buffer is kept and thrown when the buffer runs out, though the drive
has been back for half a minute. More tries (`LoadErrorHandlingPolicy`) look like
the answer and are not: when *opening* fails just after a skip, Media3 1.11 tries
again from where the last load had got to, not from the skip, so the film came
back as minutes of silent decoding (seen as a `stream:` line from the wrong
byte). **Do:** wait inside the source's `open` (`ShareSource.kt`), so that Media3
never sees the failure. `android-bench.sh check netdrop`.

### An app behind the home screen goes on working, and Android lets it

Nothing stops a page or its native side when Skrin leaves the screen: the
WebView only slows the page's timers, and a worker and Rust's threads are not
slowed at all. A scan left behind on a 2-core box read file names at one full
core, and the box got slower with Skrin nowhere in sight, so people force
closed it. There is no error, and an idle Skrin or a film left paused cost
next to nothing, so only a scan shows it. **Do:** work a person is not waiting for calls
`yieldToPlayback` (page) or `jobs::wait_for_turn` (Rust) between its units, and
gives a worker small parts rather than one long batch, which cannot be stopped.
`presence.ts` turns Skrin's being in front or not into those two flags; any key
proves it is in front, because a scan waiting by mistake looks like one that
never ends. A desktop never sets them.

### A TV box's screen going off stops a scan, and says nothing until someone is back

When a box goes to sleep at its screen timeout, Skrin has left the screen, so
the rule above holds the scan there. A film stays awake on its own. Seen on a box
whose timeout is 60 minutes: the scan stopped at the moment the screen went off
and went on at wake with nothing lost, and the "Picked up after a pause" line
only shows once someone is there to read it. **Do:** a library's first scan keeps
the screen on (`screenHold.ts`, Android's `FLAG_KEEP_SCREEN_ON`), on a lease it
renews as the work moves on, so a step that hangs cannot hold a TV awake for
good; a film lets go, since a paused one could otherwise do just that. Later
scans still wait. The flag stays set when Skrin is behind, and Android ignores
it there: `dumpsys window` showing it proves nothing about the screen, read
`mWakefulness`. An emulator has `stay_on_while_plugged_in` at 15 and never sleeps
until that is 0, which looks exactly like a hold that is never let go.

### Seek parameters do not reach the position Media3 opens at

`setMediaItem(item, start)` with `SeekParameters.PREVIOUS_SYNC` changes nothing:
they are used only for a seek on a prepared file. Opened at a resume point,
Media3 decodes from the keyframe before it and shows nothing until it gets
there, 2.8 s against 0.5 s on a box with keyframes ten seconds apart. **Do:**
seek to the same place with those parameters at the first `onTracksChanged`
that has tracks, before any frame is shown, and put them back straight after
(`Media3Plugin.kt` `resumeMs`).

### A WebView older than the build target is a black screen, and no message

The interface's JavaScript is built for Vite's default target. WebView 66
(Android TV 9's own, on a device that never updates it) stops at the first `?`
with "Unexpected token ?": no page, no log file, a black screen for good. **Do:**
when something looks dead on an old system, read the page's exceptions over
the debugging socket before anything else; the app's own log starts too late.
The small script at the top of `index.html` now says so in plain words. It keeps
to the oldest syntax, has no timer so a slow start cannot trip it, and acts only
on an error before anything is drawn: a `SyntaxError` before `ran.ts` has run, or
any error when something the interface uses is missing. `new Function` cannot
test the syntax: the page's CSP refuses it on a healthy engine too. The same goes
the other way: `Runtime.evaluate` is let through the CSP, so `new Function` working
over the debugging socket proves nothing about the page's rules; a stray inline
script does. An inline script of our own passes because Tauri hashes it at build.

### Ten seconds of a busy main thread at start was the end of the app

The first thing Tauri does on Android is ask the main thread for the WebView's
version. wry 0.55.1 waits 10 s for it, and Tauri takes a late answer for "no
WebView installed": no page is made, Skrin's own thread panics before the log is
open, and the late answer, sent to nobody, then aborts the process. On screen:
black, then the launcher; in the log: nothing (#86's search). **Do:** keep the
patched `src-tauri/vendor/wry`, which waits as long as it takes, and never put a
time limit on an answer from Android's main thread at start. To hold that thread
and nothing else, sleep on it from inside: `HeldStart.kt` (debug builds only) does,
for `scripts/android-bench.sh check slowstart`. Not with Java's debugger: one that
quits, or stays, can leave the whole app suspended, which looks just like a hang in
Skrin. Stopping the whole process holds the clocks' owners too and shows other
things. **And:** a drive that does not answer is a different matter: with Android's
media provider frozen (`am freeze`, Android 14 and later), so that every read of
`/storage` waits for good, Skrin still draws Home (`check deaddrive`).

### "The latest read wins" can mean that no read ever does

Home drops an answer once a newer read has begun, so that an older list never
covers a newer one. While a scan names titles a new read begins every second or
so; where one read takes longer than that, every answer is dropped, and the
library stays away until the scan ends (0.27.0: 14 reads in 55 s, none shown).
Nothing is logged. **Do:** drop an older answer only once something is shown
(`listed` in `Browse.tsx`).

### A long answer on Android can be lost without an error

Tauri sends an answer of 8 KB or more in two steps there: Rust keeps it, and the
page fetches it. Taking it removes it, so when that fetch fails, Tauri's second
try finds "data not found", writes that to the console, and the `invoke` neither
answers nor fails. A fetch that never ends leaves no line at all. Only a real
library is long enough. **Do:** what a page cannot do without is asked for again
after a while (`ASK_AGAIN_MS`), and never rely on `catch` alone.

### One lost answer can stop every film, or the start itself

A short answer can be lost too: Tauri drops, without a word, a message that comes
before it has put the page on its list, and an answer to a page it no longer finds.
What is asked once and kept (`x ??= invoke(…)`) then waits for good, and so does
everything behind it. With only the first `capabilities` lost on the emulator, Home
looked right and every film was a black player: nothing said, nothing in Media3's log.
A question asked anew for each film (`get_progress`, `subtitle_files`, `open` itself,
`set_paused`) lost once cost that film only, and Media3's listener lost once left the
clock at --:--; since round 24 they are asked again too (`media3.ts`). Everything the first view waits for is the same: the video to open,
whether the last page ended, the self-test's plan, the profiles, a child's folders and
country. One of them lost was "Skrin is starting…" until the app was closed.
**Do:** a kept promise, and whatever a start waits for, goes through `askUntilAnswered`
(`src/askAgain.ts`). Only for what may be asked twice: a listener asked for twice is
heard twice, so only the first one that hears anything counts; `open` carries a name
for the asking, and the same name again is not a second start; what the person wants
(pause, volume) is asked again with the newest wish, never the old one. A command that hands something over once and forgets it loses it with
the answer. Such a command remembers which page it told (`Told` in `page_life.rs`): the
same page hears it again, a reloaded one does not. A refusal is an answer, except about
profiles: what cannot be read must not become "no child here". What is only put away
waits a few seconds at most (`atMost`). **To see it:** `kinemaMockLose` in the mock
(`e2e/lost-answers.e2e.ts`), `android-bench.sh check loststart` and `check lostfilm` on Android (a listener is named
with its event, `CMD#EVENT`: losing the first `register_listener` hits another one);
`check resume` names the step a stuck film waits for (`startStep.ts`). Hidden controls
do not redraw the clock: press a key before reading it.

### On Android a long answer waits behind a page of new pictures

With 60 posters of a size never made before, a library read of 1 MB that takes 40 ms
alone took 3.5 s (240 px) to 13 s (960 px) on the emulator. `wry` holds a lock during each answer
(`vendor/wry/src/android/binding.rs`), but **letting the lock go is not the cure**: it
gave a tenth. The WebView itself answers only about five requests at a time, in the
order asked, so up to five pictures delay nothing and sixty delay everything behind them.
**Do:** a page full of new small copies asks for four at a time there (`pictureTurns.ts`),
those on the screen first. On the Movies page of the built app a read beside 55 new posters
went from 4.8 s to under 0.7 s, the 13 on the screen were there after 1.7 s and not
4.3, and all 55 took 5.1 s and not 4.9. Page files do not wait. **And:** a turn must always
come back. A `loading="lazy"` picture given one while far away is not asked for, and holds
it for good, so nearness is decided there and not by the browser; and a browser that is
asked again for an address it still waits for joins the old question, stuck or not, so
one never answered loses its turn after ten seconds.

### "Skrin is starting…" is a picture too

`OpeningPage.kt` offers Restart Skrin when a start hangs. It used to take anything that
was not one colour for the first view, so a start that hung with its words up was never
offered it. **Do:** ask the page whether its start screen is gone (`#starting`), and tell
slow from hung by whether answers still come (`data-heard`), not by the clock alone.
`check hungstart` does it.

### An Android log that stops after `look:` says nothing about a black start

Up to 0.27.0 that was the last line of a healthy start: seven lines, then silence
while Home is up, also while a scan looks up titles. From then on `start: drawn` and
`page: on the screen: a picture` (Android's own copy of the window, `StartNote.picture`)
come after it. A page can have drawn and the window be one colour, and only the second
line can tell. **And:** two test scripts on one emulator stop each other's Skrin,
and it looks just like a start that hangs.
An emulator worked hard for an hour (a screenshot a second) grew to 14 GB and took all
of WSL with it. `android-bench.sh` restarts one that has grown too large at the next
`start` or `check`, but not while something uses it, and not in the middle of a check:
heed its "holds … MB" line before believing a timing.

### The emulator can die in a film without a word

On GitHub's computers the Android emulator was gone seconds into a film, five runs out
of five: nothing in its log, no crash report, 12 GB free. The kernel's trace of signals
showed a segmentation fault in its `RenderThread`, under SwiftShader's OpenGL ES. Another
version of the emulator and decoding inside the TV died the same. **Do:** `BENCH_GPU=swangle`
(OpenGL ES through ANGLE), as nightly.yml has. And give every call to a TV a time limit:
one that never answers held the first run for an hour, and a job that GitHub cancels
skips the steps that keep the logs.

### Work in `setup` is black screen

Nothing is drawn until `setup` has returned, on any system. The weekly safety
copy was made there, and from 0.26.0 the newest copy was read whole there too,
at every start. Nobody saw it on a fast computer with a small library. **Do:**
what the first picture does not need goes on a thread of its own, after it
(`startup::weekly_copy_soon`), with a database connection of its own (and as Skrin
closes, `copy_at_close`, for who always has a film on by then); and call
`startup::step` before anything in `setup` that can wait, so the log names it.

### A TV box may have one video decoder, and the app in front is owed it

A box's decoder list can say `concurrent-instances max="1"`. An app that
keeps playing in the background keeps it, and the next app gets "no video
decoders available" (`ERROR_CODE_DECODER_INIT_FAILED`, `0xfffffff4`); if
the next app is in front, Android takes it back from the one behind
(`ERROR_CODE_DECODING_RESOURCES_RECLAIMED`). **Do:** pause and `stop()` the
player when Skrin leaves the screen, `prepare()` it again, paused, when it
returns (`Media3Plugin.kt`, `suspended`).

### A software decoder that takes the type may not take the profile

Seek previews on Android (`PreviewPlugin.kt`) pick a software decoder by
type and size. Android TV 16's own `c2.android.hevc.decoder` takes HEVC at
1080p and 4K but not Main10: `configure` and `start` succeed, the first
picture fails with "work failed to complete: 14", and the codec is then
released — the next call says "flush() is valid only at Executing states".
And a file states its HDR profile ("VP9 Profile 2 HDR", 4096; "HEVC Main10
HDR10"), which no decoder lists, though the plain profile decodes it.
**Do:** match `KEY_PROFILE` against the decoder's `profileLevels`, with an
HDR profile counted as its plain one (`base`). Also: one Kotlin session
shared by successive Rust handles needs an id, or the old file's handle,
dropped after the next file opened, closes the new session.

### smb-rs, the SMB library, needed two fixes to stream at all

Without `TCP_NODELAY` every request waited ~40 ms for a delayed
acknowledgement (22 MB/s reading a file on one machine instead of 368).
And its blocking receiver polls with a 100 ms read timeout and used
`read_exact`, which loses what it had read when the timeout falls inside a
message: on any slow link the next read starts mid-message ("bad magic")
and the connection never recovers. **Do:** keep the patched copy in
`src-tauri/vendor/` (its README lists the changes) until a released
version has them; `netshare::tests::a_slow_link_loses_nothing` fails
without the second.

### smb-rs's share list is NDR64 only, and Samba refuses NDR64

`Client::list_shares` binds `srvsvc` with the 64-bit encoding alone, and
Samba — inside most home NAS boxes — answers
`ProposedTransferSyntaxesNotSupported`. **Do:** `srvsvc.rs` sends
`NetrShareEnum` in classic NDR over the library's pipe. The library panicked
when two sign-ins ran at once on one connection, so netshare signs in to
one server one share at a time.

### A slow NAS grants its credits in the answer nobody looks at

**Symptom:** a film from a NAS plays, the next one waits 20 seconds and fails
("Failed to acquire semaphore" in the log); after a restart one film plays
again. Never on a fast disk, so never on a test share. **Cause:** a server that
needs time answers STATUS_PENDING first and grants the next credits there, and
0 in the real answer. The SMB library counted the real answer only. **Do:** test
network reads against a share that is slow for each read (a small `LD_PRELOAD`
that waits in `pread` does it for Samba, without root and on a port of its own),
not only over a slow link. The accounts are in `src-tauri/vendor/README.md`.

### The same SMB status can mean the account or the share

`ACCESS_DENIED` answers a sign-in and also a share that an account may not
open. Skrin tried the sign-in on `IPC$`, so an account kept out of that one
share was told its password was wrong. **Do:** ask `netshare::refused_at` where
it was refused; never read a wrong password from `PermissionDenied` alone. And
the library prints a status it has a name for as `Logon Failure (0xc000006d)`,
any other as the bare number: `errors.ts` looked for the brackets, so its words
for a switched-off account never showed. Its test had made the brackets up.
A reply without a signature is no wrong password either: a server that signs
for nobody sends one to a right password too. Only the guest flag in its reply
means "not you" (`smb::Error::NotSigned`).
And a server may sign only for a client that says it *requires* signing: say in
the negotiation and the sign-in what Skrin insists on. An Android server left
one reply unsigned for "enabled" and signed them all for "required". To see it,
put a small relay between the two and compare with `smbclient --client-protection=sign`.

### Android network drives can fail at three different stages

- **Address check (#46).** smb-rs 0.12.1 expects a wildcard reply to its
  legacy negotiation request. Some routers immediately select SMB 2.0.2.
  Use direct SMB2 negotiation for both the check and the kept connection.
  This still offers SMB 3. The loopback test in `netshare.rs` checks both.
- **Sign-in (#44).** "Session setup succeeded before SSPI authentication
  completed" also happens with named accounts. MikroTik RouterOS ends NTLM
  with a signed success whose SPNEGO reply has no final integrity token
  (mechListMIC; see
  [sspi-rs #640](https://github.com/Devolutions/sspi-rs/issues/640)).
  The patched `smb` accepts exactly that case and nothing looser
  (src-tauri/vendor/README.md). If the error still appears, the reply
  differed: find out how before widening the check. Never retry a named
  account as a guest.
- **Reading a film.** smb-rs sends the requested buffer length as-is.
  Respect the server's maximum read size and the 64 KiB limit without
  multi-credit support. Test a read spanning several blocks and a seek
  near the end of the file. A successful folder listing proves neither.

### A cloned socket on Windows can say "not connected" just after the connect

Symptom: about one SMB address check in eight failed at once with os error
10057 ("socket is not connected"), with nothing sent; the server saw the
connection close. Only on Windows, only with the patched `smb` copy (#71),
and never with tracing on, which slowed it enough to hide. Cause:
`smb-transport` asked the *read half* for the peer's address, and that half
is a `try_clone` duplicate, which can report not-connected for a moment
while the original socket already answers. **Do:** ask the socket that
connected (the write half) first (`vendor/smb-transport/src/tcp/transport.rs`,
`remote_address`). To find a flake like this, loop the one test 60–200
times (`cargo test --lib -q <name>`) and compare against the stock crate.

### Media3 says nothing about a file's tracks until it has read them

`prepare()` returns at once, and the tracks come later, in
`onTracksChanged`. The plugin used to say `loaded` as it handed the file
over, and the page put the remembered languages on a file with no tracks
yet: nothing was chosen, and no error said so. **Do:** say `loaded` at the
first `onTracksChanged` that has tracks (Media3Plugin.kt), which is what
`loaded` means in engine.ts.

### Media3 renames the subtitle files it is given

A `SubtitleConfiguration` given the id `kinema-file:1` comes back in
`currentTracks` as `1:kinema-file:1`: Media3 puts the number of the file's
source in front. Comparing ids for equality found nothing, so the files
were not marked "separate file" and an added one "timed out" although it
had loaded (seen on the emulator, 2026-10-05). **Do:** match the end of
the id (`isFile`, `contains(EXTERNAL)`).

### Media3's subtitle layer needs Kotlin 2.2 to build

`media3-ui` 1.11 is built with Kotlin 2.2 and brings its standard library;
Tauri's Android project compiled with Kotlin 1.9, which cannot read it
("compiled with an incompatible version of Kotlin"), and every Kotlin file
failed. **Do:** keep the Kotlin Gradle plugin (`gen/android/build.gradle.kts`)
at the standard library's version or above.

### tauri-plugin-http's fetch error hides the cause and shows the keys

The error is reqwest's top-level text, "error sending request for url (...)".
The URL includes query keys, and the real cause (DNS, TLS, refused) is only in
the error's source chain, which the webview never sees. Every failure then
looked the same, and the log held the keys. **Do:** use `reach.rs`
(`check_reach`) to ask the host again from Rust, and never print the raw URL
without `applog`'s key hiding.

### mpv plays a text file named `.mkv` as a playlist and fetches what it names

mpv picks the demuxer by content, not by extension: an M3U, PLS, CUE or mpv
EDL saved as `.mkv` is opened as that playlist, and mpv then requests every
address in it, `http://` included. With yt-dlp installed, mpv's ytdl helper
visits the address again posing as a browser. **Do:** keep
`access-references=no` and `ytdl=no` in `BASE_MPV_OPTIONS` (`mpvOptions.ts`);
Skrin reads its own playlists. The same switch also turns off Matroska
ordered chapters (mpv `demux_mkv_timeline.c`), so such a file plays straight
through; `bd://` and `sub-add` are not references and still work.

### An area drawn a render later is skipped by Down; a panel that turns modal keeps no ring (2026-11-28)

Two traps in the wide stats panel, both with no error. **1.** The band of
checks rendered `null` until the first read, then appeared: Down from the
tab row went straight past it to the columns. An area whose element arrives
after its siblings is left out of the menu's order. **Do:** draw the area's
element from the first render, empty, with `focusable: false` until it has
something to land on (`Band` in StatsPanel.tsx). **2.** "Playback details"
while the panel was already open beside the film (`i`) changed `modal` on a
mounted menu; the ring never went in. **Do:** give a panel that can be
opened both ways a `key` per way, so the dialog is a new mount (Player.tsx).

### A button beside "close" in the stats panel cannot be reached by arrows

**Symptom:** a second button in the panel's head row got no ring: Left from
"close" did nothing, no error. **Cause:** the panel is a `menu` focus group;
its ring moves up and down only. **Do:** put new controls on their own row,
under the head (`.stats-copy`). Also: a test that finds a button by its name
loses it when the label changes ("copy facts" → "copied"); find it by class.

### ffprobe cannot see AV1 film grain, and `-color_trc` on the encoder is not enough

AV1 film grain lives in the frame headers; `ffprobe -show_frames` shows no
side data for it, so a badge for grain would be a guess. Say nothing. Also,
making HDR test clips: `-color_trc smpte2084` on libsvtav1 / libvpx-vp9 left
the file `unknown` (SDR to Skrin); set it in the filter instead
(`setparams=color_primaries=bt2020:color_trc=smpte2084:colorspace=bt2020nc`,
`scripts/make-format-clips.sh`). The Linux test PC has libmpv but no `mpv`
binary: read its `decoder-list` through python ctypes on `libmpv.so.2`.

### A TMDB id from a name or NFO is not proof it exists

`resolveIds` used to hand a TMDB id straight to the match; an id TMDB does not
hold (typo, deleted entry, a show's id on a film folder) then failed later at
the details fetch and the title stayed unmatched with a fetch error, or took
another title's metadata when the id existed for the other kind. Now
`tmdbExists` asks `/movie/{id}` or `/tv/{id}` first; 404 = unknown → next id →
normal matching. Only a 404 means "unknown"; other failures throw.

**And an id that exists may be the other kind's.** TMDB (and TheTVDB) number
films and shows separately, so film 77 and show 77 are two titles; Wikidata
keeps them in two properties, P4947 (film) and P4983 (show). A file with no
episode number is grouped as a film, so the id on its show's folder linked it
to an unrelated film, with a key and without (INBOX 41). An IMDb id is one
title's, but OMDb and Wikidata hand back a show for it as readily as a film.
**Do:** never pass an id on without its kind. `idKind.ts` compares the names
the entry has in every language with the names on the files; a `<movie>`, a
`<tvshow>` or a `/movie/` or `/tv/` link says the kind itself. Known to be the
other kind, or unclear: Needs attention, never on to the name search, which
would look for a film with the show's name.

The database had the same mix-up: `titles` was unique by provider and number,
so film 77 and show 77 shared one row and the second took the first one's
files. Schema 46 adds the kind to the key. Any SQL that finds a title by its
number needs `kind` too. **And** a migration that remakes `titles` must run
with foreign keys off, set outside the transaction: `DROP TABLE` deletes the
rows first, and every episode, cast list and choice goes with them.

### An installer hook that runs the app cannot read the library

`hooks.nsh` runs `skrin.exe --offer-player` (and `--uninstall-cleanup`)
before any window or database exists, from `main()` ahead of Tauri. Anything
such a call must know — here "the user switched the offer off" — has to be
somewhere plain: a marker file in `%APPDATA%\com.kinema.app\offer-off`, not a
settings row. The same call also runs for an update (`/UPDATE`), so it must
read the marker or an update would silently turn the offer back on. Windows:
`APPDATA` is the only path it can build without an `AppHandle`.

### A reading that saw frames always answers a Dolby Vision record (round 19)

`dynamic_hdr::Reading::dolby_vision()` returns `Some` (rpus 0) for any reading with frames, HDR10+-only files included, while the probe's `Video.dolby_vision` is `None` for them. The `probe_cost` test compared the two and failed on HDR10+ files, with any ffmpeg. The interface is safe because `add_dynamic` stores the record only when ffprobe found Dolby Vision. **Do:** compare the two only where the file has Dolby Vision. Also, a file may carry HDR10+ only in its first seconds: sampling ten points mid-film then finds none.

### A self-test plan's `openAfter` is in seconds, not milliseconds

`"openAfter": 2000` waited 2000 seconds: the app stayed on Home, no
`start-file`, every `probe` answered null, and the plan "passed" (round 19 P,
Windows and Linux). On a slow PC an Enter from the plan then landed on Home's
hero and opened some other film, which looked like the plan working. **Do:**
`"openAfter": 2` (or the `play` action), set `ao=null` as early as the file is
open, and check the report for `mpv:start-file` before trusting any probe. With
a `fileId` in the plan, leaving by Escape and `play` again resumes where it was
left (proven on the Linux test PC).

### `PATH=/usr/local/bin:/usr/sbin:/sbin` still has ffmpeg on Fedora and Debian

On merged-usr systems `/usr/sbin` and `/sbin` are `/usr/bin`, so a "PATH without
ffmpeg" built from them finds the system ffmpeg, and a test of the bundled one
passes by accident. With only `/usr/local/bin` Skrin aborts. **Do:** to prove
the bundled ffmpeg, move `/usr/bin/ffmpeg` and `ffprobe` aside for the run
(restore after) and keep a negative control: move `/usr/lib/skrin/ffmpeg` too
and the detection must say "ffmpeg not found".

### Copy a library with its `-wal` and `-shm` when the app has just closed

A copy of `library.db` alone from a self-test folder is missing everything the
run wrote (a scan's 4 new files were not there), and putting an edited
`library.db` back beside the old `-wal` can corrupt it. **Do:** copy all three,
edit locally, `pragma wal_checkpoint(truncate)`, and delete the remote `-wal` and
`-shm` before putting the one file back.

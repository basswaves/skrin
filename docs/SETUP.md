# Setting Skrin up

Back to the [README](../README.md). The first run, the optional extras, and how Skrin reads file names.

## First run

The app opens on a welcome panel that asks two things, each answered in a
press:

- **Where you will watch** — a TV from the sofa gives big text and the whole
  screen, made for a remote; a desk gives a window.
- **Where your videos are.** Point it at where you keep your movies, and
  another at your TV shows if they live somewhere else. Local drives and
  network shares both work. Nothing is moved, renamed or written to — the
  files are only read. The one exception is an optional export of .nfo files
  that you have to press yourself.

On Android there is no system folder picker on a TV, so Skrin shows its own:
the device's storage, a USB drive, or a network drive (a NAS or a computer's
shared folder, which it signs in to itself). The first time, Android asks to
let Skrin read the files.

Then press **Scan my library**. The first scan takes a few minutes on a large
library, and while it runs Skrin asks the rest on a few short pages, each
one skippable, with **Finish later** to go straight to the library:

- **Picture and sound:** sound straight to a receiver, the screen matched to
  the film, HDR switched on for HDR films — each with what it gives and what
  it costs, for every device that can, only the ones connected now, or off.
  Skipped, everything stays off.
- **Skipping intros:** skip them, or show a Skip button; and whether to
  ask TheIntroDB and IntroDB, which know them from other viewers.
- **Keep track of what you watch:** SIMKL or Trakt, to keep a record of what
  you finish (and, with Trakt, where you stopped).
- **Subtitles online:** an OpenSubtitles account, for more a day.
- **Details and ratings:** an OMDb key for Rotten Tomatoes scores. (ffmpeg,
  which Skrin uses for intros, credits and a title's picture and sound
  details, comes with Skrin on Windows and Linux: nothing to set up.)

Everything on them is in Settings too — grouped the same way, by what you
want rather than by service, with a search box at the top of the list — and
Settings → Library → **Run setup again** brings the pages back. After the first scan, Skrin scans once at
every start and only looks at what changed.

<img src="images/settings.png" width="240" alt="The Settings list: a search box above nine sections named by what you want, from Library and Playback to Privacy and Advanced">

Posters, descriptions and artwork come from [TMDB](https://www.themoviedb.org),
through a key Skrin carries — there is nothing to sign up for. If you would
rather use a free TMDB key of your own, paste it in Settings → Posters & ratings. Should
TMDB ever be out of reach, movies are still identified through Wikidata, just
without pictures.

Press **?** at any time — or the **?** button in the top bar — for the full list
of keys and remote buttons.

## Optional extras

None of these are bundled, downloaded or required. Each one adds a feature, and
without it that feature is skipped and everything else carries on.

| | What it adds | Without it |
|---|---|---|
| **[Skiptro](https://github.com/MikeSiLVO/skiptro-releases)** | A second, well-tuned intro detector that Skrin can run and read | The built-in detector handles it |
| **An [OMDb key](https://www.omdbapi.com/apikey.aspx)** (free) | Rotten Tomatoes scores on a title's page, in Settings → Posters & ratings. Skrin spends at most half of a free key's daily lookups | IMDb's and TMDB's scores only |

Skiptro is for Windows and Linux; Android has no way to run it, and its
intro skips come from the two community databases below.

**ffmpeg comes with Skrin** on Windows and Linux (since 0.26.0): a small
build of [ffmpeg](https://ffmpeg.org) with only what Skrin uses, for its own
intro and credits detection (fingerprinting a season's audio) and the
picture and sound badges on a title's page — resolution, Dolby Vision, HDR,
Atmos, the measured aspect ratio. There is nothing to install or switch on, and
it goes when Skrin is uninstalled. It is not put on your `PATH`, so it never
stands in for an ffmpeg of your own. To use another copy instead, type its
path in Settings → Intros & credits → **Where ffmpeg is**; Settings says which
ffmpeg is in use, and what a copy without HEVC or E-AC-3 (Fedora's own
`ffmpeg-free`) would cost. An ffmpeg installed for an earlier Skrin (through
winget) stays installed; Skrin no longer uses it unless you point Settings at
it, and `winget uninstall Gyan.FFmpeg.Essentials` removes it.

Skiptro is configured the same way as a copy of ffmpeg you have, at whatever
path you installed it to — point Skrin at `skiptro.exe`,
the command-line one, not `Skiptro-Desktop.exe`.

**TheIntroDB** and **IntroDB** are on by default and need nothing installed.
They are two separate collections of intro, recap and credits times that viewers
have shared, looked up one episode or film at a time, when you play it. IntroDB
also knows where some films have a scene after the credits, so Skip can take
you straight to it. Only which film or episode it is gets sent — no account, no
key, nothing about you. Turn either off in Settings if you would rather it did
not.

**SIMKL** is off until you connect it, in Settings → Keep track of what I watch. Skrin then adds
each film and episode you finish to your SIMKL account — and, once, everything
you had already watched in Skrin. It only ever adds: nothing comes back, and
marking something unwatched in Skrin leaves SIMKL alone. You approve Skrin on
SIMKL's own page, so Skrin never sees your password.

**OpenSubtitles** needs nothing to start: "Find subtitles online" in the
player's Audio & subtitles panel allows 5 downloads a day, or 20 with a free
OpenSubtitles account, signed in under Settings → Language & subtitles. What is found is
kept in Skrin's own folder, never beside your videos. The same section can
also have Skrin fetch forced subtitles by itself for files without them.

**Trakt** works the same way, beside SIMKL in Settings → Keep track of what I watch, with one
difference: Trakt keeps every play it is sent, so when you connect Skrin first
asks what your Trakt account already has and sends only the rest. A free Trakt
account can be connected to only one app besides Trakt's own. When you leave a
film or episode part-way, Skrin also tells Trakt where you stopped, and reads
back where you stopped elsewhere, so it continues on your other devices; the
newer position wins. "Continue where you stopped on another device", on Trakt's
card there, turns both off. SIMKL is only ever sent what you finish.

**Your sign-ins and keys** (SIMKL, Trakt, OpenSubtitles, and any TMDB or OMDb key you typed in) are kept sealed on Windows and Android, so the library file alone does not give them away, and the safety copies leave them out (only the file of a damaged library is kept as it was). On Linux the Skrin folder is readable only by you. Restoring a safety copy means connecting SIMKL and Trakt and typing the keys again.

## How Skrin reads file names

Skrin works out what a file is from its folder and file name. Two layouts
always work:

- Films: `Title (Year)/Title (Year).mkv`
- Episodes: `Show/Season 01/Show S01E01.mkv`

Release-style names with dots and tags (`Title.2019.1080p.BluRay-GRP.mkv`)
are fine too, and a folder with the title can carry a file with only tags.
An NFO file beside the video, holding a TMDB or IMDb number, settles the match.

Skrin only accepts a match it is sure of. A file it would be guessing at goes
to Settings → Library → Needs attention, where you search and link the right
title, keep it under its own name, or ignore it. The full guide is at
<https://skrin.org/file-names.html>.

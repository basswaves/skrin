# Roadmap

Where Skrin is going, what is deliberately not planned, and where help would
make the most difference. For what has already been built, see the
[changelog](../CHANGELOG.md); for why things are the way they are, see
[HISTORY.md](HISTORY.md) and [DESIGN.md](DESIGN.md).

Ideas and reports are welcome as [issues](https://github.com/basswaves/skrin/issues/new/choose).

---

## Next

The order, roughly. Films and TV shows come first, because they are what
Skrin is used for every evening; playing every file as accurately as the
equipment allows is what Skrin is, so that work follows close behind.

**Right every evening.** First, what is wrong today: a film that plays without
its times and its seek bar, a skip that lands in the wrong place, a half-copied
film that counts as watched, a line in the playback details that says more than
Skrin knows. What is already repaired is in the [changelog](../CHANGELOG.md)
under *Unreleased*. After that, a film will pause by itself when the computer is
locked or goes to sleep, instead of playing on with nobody watching.

**Your own subtitle files.** Subtitles in a `Subs` folder beside the film will be
found, as Kodi and VLC find them, and a film will no longer be able to take the
subtitles of another film in the same folder with a similar name. And for the
file no rule can place: open a subtitle file yourself, or drop it on the player,
on Windows and Linux.

**Ready for newcomers.** Today Windows asks whether to run Skrin, because the
download is not code-signed. **The Microsoft Store** should have a copy that
installs without that question and is kept up to date by the Store; a trial of it
comes first, to see what works there. The free signing service for open-source projects has been asked
as well, for the direct download, which stays.

**New films appear by themselves.** Today Skrin looks through your folders when
it starts and when you press Scan now. A film copied to the computer while Skrin
is open should be there almost at once. On a network drive that can depend on the
drive: at the latest it is there when you come back to Skrin. A sleeping drive is
left asleep, and a film that plays is never disturbed. A folder dropped on the window will be offered to the library.

**Your languages, in your order.** Today you choose one language for the sound and
one for the subtitles. You will be able to name several, in the order you want
them: Spanish, else Portuguese, else English. What you pick for one film or show
still comes first.

**Translations.** The interface's text gathered in one place, then translated by
people who speak the language.

**No spoilers.** A choice, for each profile, to hide the pictures and
descriptions of episodes you have not seen yet, and their names too if you
like. The next episode to watch keeps its name.

**The living room.** Small things for the sofa: wake a sleeping network drive when
you press Play, a sleep timer, a quiet screen of your own films when nobody is
choosing, starting with the PC straight into the TV view, long lists that speed
up while a button is held, a row of your shows' coming episodes, and old Windows
Media Center recordings.

**Proven, not only built.** Skrin gained features faster than they could be
tried on real equipment, so every round of work has three parts: building,
proving and reaching people. Before each release, a review that looks only for what happens
when things fail halfway or happen at once. [Tested setups](https://skrin.org/results.html)
shows what has been tried on which equipment, and
[a short test](https://skrin.org/test.html) is there for anyone who wants to add
theirs. Next comes a sheet of difficult files with dates and results, beside
other players. Until something has been tried on real equipment, the release
notes say so.

**Plays anything, accurately.** Dolby Vision checked end to end by testers
with Dolby Vision screens; 3D films recognised better, with a choice while you
watch (below); and **Check my setup**, which plays short
reference clips (downloaded when you ask, from their official source) and
tells what reached the screen and the receiver as far as that can be known, keeping
what was measured, what the equipment reported and what you saw apart. The projector
work below.

**Evenings and ownership.** A health page for your collection — drives that
are gone, uncertain matches, unreadable files, a share that keeps dropping
out, films on one disk only, and how recent your safety copy is.

**Further ahead, no date.** Channels made from your own library; a cinema evening,
with a trailer from your own shelf before the feature; a watching diary; a shelf
for the physical side of a collection: editions, and discs not yet ripped; your
phone as a keyboard and remote, with no app to install; Home Assistant, so the
lights follow the film.

**Later, once the above is dependable.** Not before the middle of 2027, and
only when newcomers manage on their own, recovery keeps everyone's history and
choices, Skrin stays as quick from release to release, and the tested-equipment
page has real results: two-way Trakt and SIMKL sync (today Skrin sends what you
finish, and shares with Trakt where you stopped, but reads no watched marks back;
how often, and which side wins, is designed first); music — a good player first
(a library, bit-perfect and gapless playback, a window showing the signal
path), the specialist parts later; syncing watch state between devices
through a folder of your own; a Jellyfin server as a source beside your
folders, played directly, never transcoded (Plex after a check of its terms);
and themes and layouts for the interface — never for the film's picture.

**Being looked into, nothing promised:** handing a film over to Skrin on
another TV in the house; watching together with a friend, each from their own
copy; and searching in plain words ("the heist film with the twist").

(Done since 0.12.0, among much else — see the [changelog](../CHANGELOG.md):
**profiles** for each person, with a child's profile limited by age rating,
folders and daily time, and copying a library to another device (0.24.0);
graphs of bitrate and brightness in the playback details, Android's badges
(0.23.0); **Copy facts** and correcting a fact about your equipment (0.22.0);
**keep everything on this computer**, matching titles against a catalogue kept on
your computer and fetched anew about once a month, and seek previews on Android (0.21.0); seek previews on
Windows and Linux, fixing subtitle timing automatically, *More like this* and
*Extras* on title pages (0.20.0); volume levelling and a dialogue lift on the
desktop (0.15.0). Earlier: Trakt resume points, Videos folders, Folders,
playlists, a Windows installer, Blu-ray folders and disc images, Skrin as a
video player.)

**Android**, an early version (beta) since 0.10.0. A round of repairs comes with the
next release: network drives that drop out, damaged files, a slow start, and films
that went on as sound alone. A black screen at the start on some devices is still
being looked into. Its open items: intro detection from the audio, volume levelling and the
dialogue lift, Blu-ray folders, disc images and 4K UHD `.m2ts` files. See
[Other platforms](#other-platforms).

---

## Being considered

### Projectors: tone mapping, screen shape and calibration

To a TV with HDR switched on, Skrin sends HDR10 as it was mastered and lets the TV
fit it to its panel, as a disc player does. Projectors (often 100–200 nits, with weak tone
mapping of their own) and TVs set to HGIG expect the source to do it. Planned,
as settings that describe the equipment rather than taste:

- **Brightness and contrast** — how bright the projector really is and how
  deep its black goes — so Skrin's frame-by-frame tone mapping fits it.
  Windows' own brightness figure is often a round number rather than a
  measurement, so it is entered rather than read.
- **Screen shape** — 16:9, or a wide 2.35/2.40 screen filled by zooming or
  an anamorphic lens. Films fill the height, and subtitles and Skrin's
  controls move inside the picture so nothing lands on the masked area;
  shape changes inside a film (IMAX scenes) are followed.
- **Calibration** — a 3D LUT or ICC profile made with DisplayCAL, Calman or
  ColourSpace, loaded per display.

Sharpening, "detail enhancement", vivid colour modes and motion smoothing are
not planned: they are taste or invented detail.

### winget, and other package managers

The Windows installer came with 0.11.0: it leaves nothing behind when
removed — the program, its shortcuts, the "Open with" entries, and the library
and settings too, after asking. The winget package is `Basswaves.Kinema`, the
id it keeps from the old name; each new version is submitted as an update for
winget's volunteer moderators. Since 0.26.0 Skrin
carries its own small ffmpeg, so the package brings nothing else along.
Chocolatey, Scoop and the Arch User Repository are planned. The
release workflow writes and checks the package's description on every build, so
a new version needs little hand work there. Automatic updates of the direct
download stay out.

### Smooth motion

Blending the one refresh where a 24 fps film changes frame on a 60 Hz screen
(what madVR calls smooth motion) trades the regular judder for a slight smear.
It changes frames, which goes against one of Skrin's principles — nothing is
added to the picture that was not in the source — so it is a decision to be made
deliberately, not an improvement to switch on. Matching the refresh rate, which
Skrin already does, avoids the problem where the screen allows it.

### 3D films

**Done.** On Windows and Linux a side-by-side or top-and-bottom 3D film in your
library plays correctly in 2D, with a "3D" badge, when the file is marked as 3D
or its name says so in one of the usual short forms, such as HSBS; a 3D Blu-ray
file plays in 2D and says so (0.23.0). On Windows it can also go out in 3D,
full screen (0.24.0): full HD for each eye when the screen has the 1920×2205
frame-packing mode (made once in the graphics card's own settings; Skrin
recognises it), or side by side or top and bottom if you choose that in
Settings, for screens, headsets and glasses that take it. **Nobody has
confirmed the 3D output on a 3D TV, projector or glasses yet**; a report is
welcome.

**Next.** Knowing a 3D film better: today many ways of naming one are missed, and
it then shows as two squeezed pictures. Skrin will also compare the two halves of
the picture, so that the name matters less and an ordinary film is not taken for
3D. For the file that still comes out wrong, a 3D choice while you watch: in 2D,
side by side, top and bottom, or as the file is stored, remembered for that film.
And the same for a file opened from outside the library. On Windows first; on
Linux 3D films stay in 2D for now.

**Still to come.** 3D output on Linux, 3D files shown correctly on Android, and
3D Blu-ray in real 3D. That last one needs a decoder for the disc's second eye
(MVC), which ffmpeg does not have yet. Two projects are working on one,
[edge264](https://github.com/tvlabs/edge264) and a proposed addition to ffmpeg; Skrin
will build on whichever is ready and stable first.

Switching a screen into 3D through the graphics driver is not planned: that
support is optional, differs between NVIDIA, AMD and Intel, and has partly been
removed.

### Machine-learning upscaling

Some streaming boxes are bought for their AI upscaling alone, and Skrin is
meant as much for people who want that as for purists. The well-known ones
cannot be used here: they belong to one chip or one graphics maker, and
Skrin behaves the same on AMD, Intel and NVIDIA. What could fit is a shader
that runs on any graphics card through mpv, of the kind that redraws edges
cleanly rather than adding texture the film never had, used only where the
graphics card has room for it, chosen by Skrin rather than by a slider, and
named in the details panel (`i`) whenever it is on. The good ones are heavy
for integrated graphics at 4K, and every one of them draws some detail of its
own, which goes against one of Skrin's principles — so, as with smooth
motion, it is a decision to be made deliberately. Until then Skrin upscales
with classical filters, which add nothing.

---

## Not planned

These have been considered and turned down; [HISTORY.md](HISTORY.md) has the
reasons in full.

- **Frame interpolation**, and **sharpening as a matter of taste** — a slider
  or a "detail" setting. Skrin shows what is in the file. (Machine-learning
  upscaling chosen by Skrin itself is under [Being considered](#machine-learning-upscaling).)
- **A picture-quality preset menu.** The right settings depend on the file and
  the display, which Skrin can see; settings describe equipment, not taste.
- **Anything that stops working by itself if left alone** — for example YouTube
  trailers in the app through a downloader or with ads blocked. (YouTube's own
  player, with its ads, plays them in the app on Windows and Linux and in the
  YouTube app on Android; whenever YouTube refuses, they open in the browser.)
  Trailers on your disk play in Skrin first.
- **Bundled third-party programs** beyond libmpv and Skrin's own small ffmpeg
  build. Skiptro can be used if you have installed it; Skrin never ships or
  downloads it.
- **Looking up a whole library in TheIntroDB at once.** It is asked about one
  episode at a time, when that episode is played, on its terms.
- **Automatic updates** of the direct download. Skrin says when a new version is out, and you
  download it when you choose. On Linux the `.deb` and `.rpm` are the system's
  own package format, which is how Linux users expect to install a program and
  what fetches mpv for them, and a folder is there too.

---

## Other platforms

**Linux** shipped in 0.8.0: packages that use the system's mpv, Skrin's
own controls over the video, the equipment check, sound straight to the
receiver and screen switching on GNOME, KDE Plasma, Sway and Hyprland — each
checked on a real TV and receiver, with an NVIDIA and an AMD card. HDR
reaches the TV on GNOME and Plasma with a driver that offers it (AMD on Mesa,
NVIDIA 595+), and on Hyprland, which switches it by itself (at 8 bits unless
set to 10); Sway's HDR (1.12) is used where Sway reports it, and has not yet
been tried on a real TV. Since 0.9.1 the screen is switched on Cinnamon
too (refresh rate and resolution; Cinnamon has no HDR), and the mouse works
in the Linux player as it does on Windows. One open fault: on GNOME, out of full
screen, a second set of controls can show behind the film.

**Android** is an early version (beta) since 0.10.0, with its own player
engine (Media3) for Dolby Vision and passthrough on TV boxes: the interface,
the library, network shares, subtitles and playing a film work, tried here on
one TV box and the emulator, and reported by users on others
([Tested setups](https://skrin.org/results.html)). What is missing and untested is listed in the
[Platform support](PLATFORMS.md#android-tv-early-version).

**macOS** is planned for later, once the Windows, Linux and Android work in
hand is done; a port is welcome sooner. What is known so far: the interface
and library carry over; whether the video can sit beneath Skrin's page as on
Windows needs a trial first (Linux's own-window mode is the fallback); macOS
cannot pass TrueHD or DTS-HD to a receiver, so those would be decoded and
said so; the first builds would be unsigned, which macOS only lets open after one
step the first time (to be explained with the build). See
[Platform support](PLATFORMS.md).

---

## Help wanted: untested on real equipment

Everything below is built and works where it has been tried, but has only been
tried on a small number of setups. Reports are the most useful contribution there
is. The logs help: Settings → Advanced → Developer tools → **Send a report** on a
computer, **Share the log** on Android.

- **Android on more devices.** An early version since 0.10.0, tried here on one
  TV box and the emulator, with user reports from a few more
  ([Tested setups](https://skrin.org/results.html)): other boxes, sticks and TVs, held keys and the on-screen
  keyboard on a real device, a very large library, and a TV that reports HDR
  differently are all untested. A short "I tried it on my device" report, even
  if everything worked, is the most useful thing there is.

- **Moving around with a remote, keyboard and mouse** since 0.15.0's new
  system, on more TVs, remotes and screen sizes: a place where the highlight
  goes somewhere odd, hides or makes the page jump is worth a report, with
  the screen and the keys pressed.

- **Linux on more desktops, distributions and graphics cards.** Skrin is
  built to work the same everywhere and fall back safely rather than tested
  on each; a setup where it still misbehaves is exactly what the bug report
  form is for.

- **HDR, bitstreaming and display switching on more setups.** Confirmed on one
  4K HDR TV with an AV receiver. Other TVs, receivers, graphics cards (AMD,
  Intel and NVIDIA should behave identically), and projectors are unknown.
- **Dolby Vision files.** Profiles 5, 7 and 8 are handled in code and named in
  the playback details (`i`), but no Dolby Vision file has been checked end to
  end on a Dolby Vision screen. On a PC no Dolby Vision signal is sent at all:
  the picture is made into HDR10 or SDR, with a profile 7 enhancement layer
  merged where the player can, and the details say which.
  The detail page's badge — the profile, and FEL or MEL for profile 7 — has
  been checked against dovi_tool's sample data and one real Blu-ray folder.
- **The picture and sound badges on more files.** DTS:X, DD+ Atmos, HDR10+,
  HLG and Auro-3D names have been checked only against sample output; the
  aspect-ratio measurement has not yet met a film with IMAX scenes or a remux
  with black bars. The logs (see above) and a note of what the badge said against what the disc box says
  make a useful report.
- **Intro and credits detection on more shows.** The thresholds were tuned
  against one programme. Shows with a quiet intro, a spoken cold open, no
  closing theme, or credits over live picture rather than black are the
  interesting cases. For developers: `calibrate_against_a_real_season` in
  `analyse.rs` runs against any season (`KINEMA_SEASON_DIR`, `--ignored`).
- **Credits times from TheIntroDB** during real playback, and **chapters named
  for the credits** in a real file. Both paths are built; neither has met a
  file that has them.
- **Subtitles from OpenSubtitles on more files**, and forced subtitles found
  online. Search, ranking and download have been run against the real service
  on one episode; whether the ranking picks subtitles in step with a file,
  across many releases, is the question a report answers.
- **Trakt with a real account.** Connecting, comparing the history with what
  the account has, and later finishes are built and tested against a stand-in
  and Trakt's documented answers. Resume points were checked once against a real
  account (the list read, one pause sent and removed). SIMKL has been used for
  real.
- **Recaps, and a film's scene after the credits**, from TheIntroDB and
  IntroDB during real playback. Both are built and tested against recorded
  answers; neither has been watched on a real file. A note of where Skip
  landed against where the scene really starts is a useful report.
- **.nfo files from other programs** (Kodi, MediaElch, tinyMediaManager). Only
  Skrin's own exported files have been read back.
- **TV overscan and the TV layout's size** from a sofa, on different TVs.
- **Large libraries** of real films, with pictures and on a network drive, over
  weeks. Thousands of made-up files have been scanned; that is not the same.
- **Movies identified through Wikidata**, the fallback when no TMDB key works.
  It has matched the films it has been tried on; how it does with a large,
  messily named movie collection is unknown. To try it, build from source
  without a key.
- **Files whose container reports the wrong length.** One such file is known;
  if they turn out to be common, Skrin could compare with ffprobe's length.

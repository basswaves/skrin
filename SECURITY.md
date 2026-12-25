# Security policy

## What Skrin's attack surface actually is

Worth stating up front, because it is unusually small:

- **No server and no daemon.** Nothing accepts a connection from another
  device, with one exception you open yourself: while Settings → Advanced →
  Receive a library is on screen, Skrin listens on your home network for
  another Skrin that has the code it shows (`src-tauri/src/copying.rs`). The
  player and the trailer page also use a port on this device that only this
  device can reach (`stream.rs`, `trailer_relay.rs`).
- **No accounts, no telemetry, no analytics.** Nothing is sent anywhere about
  what you watch — unless you connect SIMKL or Trakt yourself, in Settings →
  Keep track of what I watch. Then the films and episodes you finish, and when, are sent to that
  account (`src-tauri/src/simkl.rs`, `src-tauri/src/trakt.rs`), and once, at
  connect, what you had already watched. For Trakt, Skrin first reads which
  films and episodes the account has already watched, so as not to send them
  twice; it also sends where you stopped something part-way and reads back
  where you stopped elsewhere (`trakt_resume.rs`, with its own switch).
  Disconnecting ends it and asks the service to end the sign-in. Discord is
  shown what you are watching only if you switch that on.
- **Every service Skrin can contact is on one list**, with what it sends, when,
  and what stops it: `src/trust/whatLeaves.json`, shown in Settings → Privacy
  and on [skrin.org](https://skrin.org/privacy.html). A test fails when the code
  names a host the list lacks. By itself Skrin asks TMDB, TVmaze, Wikidata (with
  Wikipedia), TheIntroDB and IntroDB about your titles, downloads IMDb's public
  ratings file, and asks GitHub for the latest version number once per launch
  (Settings → Advanced turns that off). The others are asked only when you use
  them or switch them on: OMDb, SIMKL, Trakt, OpenSubtitles, YouTube trailers,
  Discord, your own media server and Copy a library.
- **A program is downloaded only when you press Update to Skrin**: the new
  release's installer from GitHub, checked against the published checksum
  first (`src-tauri/src/updates.rs`). The other files fetched are pictures,
  subtitles, and IMDb's public files: the ratings, read as they arrive and not
  kept (`src-tauri/src/imdb.rs`), and with Keep everything on this computer its
  list of titles, which is kept. The
  frontend's list is enforced in `src-tauri/capabilities/default.json` for the
  HTTP plugin; the ones made from Rust are TheIntroDB, IntroDB, IMDb, GitHub,
  SIMKL, Trakt and OpenSubtitles.
- **One password is kept, if you give it: OpenSubtitles'** (on
  Android also a network share's, below). OpenSubtitles
  has no way to approve an app from a phone, and its sign-in lasts a day, so
  to sign in again Skrin keeps the password, stored the same way as your keys
  (next point). It is sent only to OpenSubtitles
  (`src-tauri/src/opensubtitles.rs`). Without an account, nothing is kept.
  On Android, the sign-in to a network share is kept too, if the key store
  can seal it (`src-tauri/src/share_logins.rs`).
- **Your API keys stay local, and sealed where the system can do it.** TMDB
  and OMDb keys you enter are stored in the SQLite database in your app data
  folder, and sent only to the service they belong to. On Windows they are
  encrypted with DPAPI to your Windows user, on Android with a key in Android's
  key store (`src-tauri/src/secrets.rs`). On Linux they are kept as they are,
  in a folder only your account can read. If the system cannot seal them, they
  are also kept as they are, and `app.log` says so. Skrin's safety copies of the
  library leave them out, but for the file of a library so damaged that it can
  only be kept as it was (`library-damaged-*.db`). The same goes for SIMKL's and Trakt's sign-ins, when
  you connect them: the service's own tokens, never your password, which you
  type only on the service's page. Released builds carry keys of Skrin's own —
  for TMDB, and the SIMKL and Trakt app IDs with Trakt's client secret — added
  at build time from repository secrets; none is committed. They are not secret from anyone
  holding the app — any key a program sends can be read out of it — and none
  gives access to anyone's account: that needs the person's own approval.
- **Media files are read, never modified** — with one explicit exception you
  have to press: NFO export writes `.nfo` sidecars beside your videos.
- **On Linux, Skrin also talks to the desktop it runs on** — over D-Bus and
  Wayland, on the same machine only — to read and switch the screen's mode
  (GNOME, Cinnamon, KDE Plasma's `kscreen-doctor`, the wlroots protocol), to
  borrow the receiver's sound device for a film, and to ask logind for sleep
  or shut down (`src-tauri/src/desktop.rs`, `audio_reserve.rs`, `power.rs`).

The parts most worth scrutiny are the ones that cross a trust boundary: the
external process invocation in `src-tauri/src/detect.rs` (Skiptro and ffmpeg,
launched with user-editable argument templates), the XML parsing in
`src-tauri/src/nfo.rs`, and the HTTP clients in `src/metadata/providers.ts`,
`src-tauri/src/introdb.rs`, `src-tauri/src/introdb_app.rs` and
`src-tauri/src/simkl.rs` and `src-tauri/src/trakt.rs` (which hold a user's
tokens), and `src-tauri/src/opensubtitles.rs` (which keeps a password and
reads the first and last 64 KiB of a video to match subtitles to it).

## Reporting a vulnerability

Please **do not open a public issue** for anything exploitable.

Use GitHub's [private vulnerability
reporting](https://github.com/basswaves/skrin/security/advisories/new) on this
repository. That opens a channel visible only to the maintainer.

Include what you would put in a bug report — what you did, what happened, and
the relevant part of `app.log` — plus what an attacker would gain.

### What to expect

This is a single-maintainer hobby project, not a funded one. There is no
guaranteed response time and no bug bounty. Reports will be read and taken
seriously, and you will be credited in the fix unless you would rather not be.

## Supported versions

The latest release, and `master`. There are no backports.

## Android

The Android version (since 0.10.0, an early version) is a file you install by
hand, not from an app store, so Android asks once to allow installs from where
you got it. It is signed with Skrin's own key; the certificate's SHA-256 is in
the README, and a different one is not from this project. It asks for the
network, and for read access to video files; on Android 11 and later it also
asks for "All files access", which only lets it read subtitle files that sit
beside a film (films play without it). It never writes to your media, does not
run in the background, and accepts connections only as on the desktop (see
above). Keys, sign-ins and the
database live in the app's private storage, readable by Skrin alone unless the
device is rooted. The same limits as on the desktop apply to what it sends and
where (see above). Report a problem in it the same way.

## Things that are not vulnerabilities

- **SmartScreen warns on the downloaded executable** (Windows). It is not code-signed.
  This is expected and documented in the README; verify the SHA-256 published
  with the release instead.
- **Android asks to allow installs from an unknown source.** The `.apk` is not
  from an app store. Verify the checksum and the signing certificate in the
  README instead.
- **A program running as you can read your API keys.** On Windows the database
  holds them sealed to your Windows user, which stops someone who only has the
  file, not a program you run yourself. On Linux they are in plain text in a
  folder only your account can read, so treat the database there as being as
  sensitive as the keys in it.
- **The app reads a Skiptro database and runs a Skiptro binary you configured.**
  Pointing it at a hostile executable is not an escalation; you supplied the
  path.

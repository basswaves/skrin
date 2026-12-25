# When something goes wrong

Back to the [README](../README.md). Where the logs are, how to report a problem, and how to give feedback.

Skrin writes two logs to `%APPDATA%\com.kinema.app\logs\` on Windows and
`~/.local/share/com.kinema.app/logs/` on Linux. The quickest way there is
**Settings → Advanced → Developer tools → Open log folder**. On Android there
is no folder to open: the same place has **Share the log**, which sends the log
to an app of your choice, such as mail or a cloud drive.

- **`app.log`** — the app's own messages. The window's own console is
  invisible from outside the app, so this is where its errors go.
- **`mpv.log`** — the player's. This is the authority on anything about video:
  it records what actually happened in the render pipeline, not what was asked
  for.

Attach both to a [bug report](https://github.com/basswaves/skrin/issues/new?template=bug_report.yml).
On Windows and Linux, **Settings → Advanced → Developer tools → Send a report**
does it for you: both logs and the equipment check in one zip in your
Downloads folder, with your home folder's name replaced by `~`, and the form
opened in your browser. Skrin sends nothing itself; you attach the file.
They are the most useful thing you can send, and most problems here produce no
visible error at all — only a log line. Say which system, which device or
graphics card, and where the media is (a local disk, a USB drive or a NAS).

On Linux, Skrin is built to work the same everywhere rather than tested on
every desktop, version and driver — there are too many for one person. It
uses the shared standards first and falls back safely: where it cannot ask a
desktop to switch the screen, or a driver offers no HDR, the film still
plays. If your setup still misbehaves, a bug report with the logs, your
distribution, desktop and graphics card is how it gets fixed.

## Testing it and giving feedback

Skrin is tested on a small number of setups, and it is built to fall back
safely where it cannot test, so reports from other equipment are what shapes
what comes next. A question, or a story about how it went, is welcome in
[Discussions](https://github.com/basswaves/skrin/discussions). Three kinds of
report are welcome through
[Issues](https://github.com/basswaves/skrin/issues/new/choose):

- **A bug**, with the logs — [bug report](https://github.com/basswaves/skrin/issues/new?template=bug_report.yml).
- **"I tried it on this device"**, whether it worked or not — especially an
  Android TV box, a different TV or receiver, another Linux desktop,
  or a very large library —
  [device report](https://github.com/basswaves/skrin/issues/new?template=device_report.yml).
  A report that says "works" is as useful as one that says "broken".
- **An idea**, as a [feature request](https://github.com/basswaves/skrin/issues/new?template=feature_request.yml).
  Read the settled decisions in [CONTRIBUTING.md](../CONTRIBUTING.md) first: some
  things are deliberately not done, and the reasons are written down.

Code and documentation changes are welcome too; [CONTRIBUTING.md](../CONTRIBUTING.md)
says how to build, check and submit one. Anything exploitable goes to
[SECURITY.md](../SECURITY.md), not a public issue.

## If your library is damaged or an upgrade went wrong

Skrin keeps **safety copies** of your library: what you have watched, where
you stopped, profiles and the matches you corrected by hand. Your films are
never part of it, and never touched.

- **When:** once a week (the last four are kept) and before every upgrade
  (the last three). A copy is only kept once it is complete and checked, so a
  copy cut short by a crash or a full disk is never offered.
- **Putting one back:** Settings → Advanced → Safety copies → **Restore**.
  Skrin closes; start it again and the library is as the copy was. The library
  it replaced is kept among the copies as "Before a restore" (the last three
  are), so a restore can be undone. If Skrin cannot keep it, because the disk is
  full for example, it does not restore, and says so.
- **If Skrin cannot open the library at all** (after a crash, or after going
  back to an older version), it says why when it starts and offers the newest
  good copy, or the one made before the upgrade.
- **Not in a copy:** the sign-ins to Trakt, SIMKL and OpenSubtitles, and your
  own TMDB or OMDb key. Sign in again after a restore, and after undoing one.
  Copies that Skrin 0.27.1 and older made could still hold them; 0.28.0 takes
  them out, half a minute after it starts.
- **"Damaged library, as it was":** if the library a restore replaces is too
  damaged to be copied properly, Skrin keeps the file itself, for a rescue. It
  cannot be restored, and it is the one kind of copy that may still hold your
  sign-ins, so do not pass it on.
- **Where they are:** the `backups` folder next to the logs
  (`%APPDATA%\com.kinema.app\backups\` on Windows,
  `~/.local/share/com.kinema.app/backups/` on Linux). They are on the same disk
  as Skrin: to survive a broken disk, copy that folder somewhere else now and
  then. To move everything to another device, Settings → Advanced →
  **Receive a library** is the easier way.

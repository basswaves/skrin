# Changelog

Notable changes, newest first. Follows [Keep a
Changelog](https://keepachangelog.com/en/1.1.0/); versions follow [semantic
versioning](https://semver.org/), with the usual caveat that a `0.x` release
makes no stability promises.

## [Unreleased]

### Fixed

- **What you watched through "Open with" shows everywhere once the film is in your library.** Before, only the film's own page and Play knew where you had stopped. Now the place is also in Continue Watching, on the episode's row and in a Videos folder, and what you finished that way is marked as watched. It counts for the same file and the same person only, the later of two places wins, and nothing is sent to SIMKL or Trakt for it. On Windows and Linux.
- **A film is only marked as watched when its end has really played.** With a film that was copied only in part, or on a drive that had stopped answering, a jump to the last minutes could mark it as watched for good while nothing had been shown.
- **Skrin asks who is watching when it cannot tell who was here last.** If the library could not be read for a moment as Skrin started, it went on in the first profile, perhaps a grown-up's. Now it reads again, and if that fails too it asks, also for a video opened with "Open with".
- **Trakt gets the right day for a watch you import.** When you had stopped halfway through a film in Skrin and then imported an older watch of it from another player, Trakt was told that you watched it just after you stopped. It now gets the day the other player says, as SIMKL did. The same holds for a film you have watched and begun again.
- **An episode you watched stays watched when its show is matched again.** When a show went over from one database to another, and you had later opened an episode again without finishing it, the history forgot that you had seen it. It now keeps that, and the day.
- **The weekly safety copy is made for everyone.** Skrin makes it half a minute after the start, and waits while a film plays. If you always started a film sooner and closed Skrin from the player, or only used "Open with", there never was one. It is now made as Skrin closes, when a week has passed without: the window goes away at once, and Skrin ends a moment later. On Windows and Linux.
- **An episode whose file name leaves out the show is no longer taken for something called what the episode is.** "Show/Season 1/S01E04 - Episode Name", and the same with "1x04", "E04", "Episode 4" or just "04", was looked up under the episode's name instead of the show's, also in a TV folder. It then waited in Needs attention, or ended up as an unrelated series. Skrin now takes the show from the folder, as the file-name guide always said. Names with the show in them were read right all along.
- **What you watched under a wrong title counts for the right one.** When you put an episode or a film right, its tick came along on that one file only. Now it is also written down for the right title, so another copy, or a new download of it, is marked as watched too, unless several different files were linked to that one title, as it is then not known which you saw. Nothing is sent to SIMKL or Trakt for it.
- **An episode in a Movies folder is no longer taken for a film of the same name.** With files called "02 - Episode Name", Skrin looked for a film called that, and often found one. Now a season folder, or numbers at the start of the names, says that it is a show, and the show is called what its folder is. Where only the numbers say so, the names must also be the show's own episodes, since a numbered film collection looks the same; otherwise the files wait in Needs attention.
- **A file in a TV folder with only the episode's name is no longer taken for a film or another show.** "Show/Episode Name" is now that show's episode when exactly one of its episodes is called that, and otherwise waits in Needs attention. A film among your shows is still found when its name has the year, or when it is in a folder of its own.
- **One set of controls on Linux when a film leaves full screen.** On GNOME the film's window landed in the corner with its top under the top bar, so Back could not be reached, and Skrin's own window showed the controls a second time round it. On other desktops the window took the film's size, and the controls could end up under the panel. The film now fills the screen under the bar whenever Skrin does, and always on a desktop that gives windows no frame.
- **Restart after an update on Linux closes Skrin properly first.** It used to stop at once, without shutting the player down or giving the screen its own settings back, and the log looked as if Skrin had crashed.
- **A game controller works while a film plays on Linux.** It did in the menus, but the player heard nothing of it. A held button acts as a held key does, and the controller does nothing in Skrin while another program is in front. It needs an mpv with controller support, as Fedora's and Ubuntu's have.
- **HDR stops being sent when the screen stops showing it.** If Skrin had switched HDR on for a film and you left full screen while it played, the screen went back to normal but the film was still sent as HDR, and Windows converted it instead of Skrin. The same happened after moving the window to another screen, or switching HDR in Windows. Skrin now looks again half a second after such a change, and the film goes on without a break. On Linux this holds for leaving full screen.
- **Skip intro goes to the end of the opening.** Where Skrin finds the intro from the episodes' own sound, some shows were cut short: Skip landed in the middle of the opening, up to 75 seconds too early, in nearly every episode of a season. Skrin listens to the openings of the seasons it already knows once more after the update, in the background after a scan; until then the old times are used, and the end credits it found stay as they are. With automatic detection off, press Detect in Settings → Intros & credits. On Windows and Linux.
- **An intro named by a chapter counts.** When a file has a chapter called "Intro", "Opening", "Main Titles" or the like, Skip intro uses it if nothing has been measured on the file itself. In a film it only shows the button, also when Skrin is set to skip intros by itself. The feature list said so all along, but only the end credits were read from chapters. On Windows and Linux.
- **Playback details no longer lies over another panel.** With the details open (`i`), Audio & subtitles opened behind them and the remote moved among choices you could not see. Opening it, the chapters or the episodes now closes the details, and the details close an open panel.
- **The line about a folder or a removed file can be closed with a remote** on every screen. Away from Home it closed for a mouse only. It does not take the ring by itself.
- **A failed search in Needs attention has a "Try again" button.** The message said to try again, with nothing to press, and the file was not looked up again until you left and came back.
- **A studio logo that turned into a blank shape shows the studio's name instead.** A shield in many colours, or a disc with the name inside it, became a plain white shield or disc in the badges, with nothing to read.
- **No Skip or Up next button flashes up for a file that is cut off.** Resumed beyond the place where a half-copied .mp4 stops, the buttons for that place showed for half a second before Skrin said what was wrong.
- **A subtitle file you open yourself may say its language with `da`, `de` or `el`** although the file is named quite unlike the film, as in `words.da.srt`. It was listed with no language, because each is a word too.
- **The file browser is seen by both eyes in 3D.** Opened from a 3D film, the list for a subtitle file was drawn once across the whole screen, half in each eye.
- **A TV hands out its report on one network only.** While the QR code is up, Skrin listens at the address in the code and on no other network the TV is on.
- **Android: one lost message as a film starts no longer spoils that film.** Android can lose a message between Skrin's screens and its player. One lost as a film started left it black, or playing with the time at --:--, until you left the film and opened it again. Skrin now asks again after a few seconds, and never starts the film twice.
- **Android: DTS-HD sent untouched to a receiver waits for less sound before it starts.** Android plays nothing until the sound's buffer is full, and for DTS-HD that buffer was four times larger than for other sound, almost five seconds of an ordinary film. It now has the usual size. Not yet heard on a receiver.
- **Android: the PIN pad no longer tells you to delete a file you cannot reach.** That way back from a forgotten PIN works on a computer only. Android has none yet.
- **Searching Settings for SIMKL lands on SIMKL.** When Trakt's part of the page was drawn a moment later, the ring jumped on to Trakt's button.
- **Android: Skrin answers while a page of new posters is being filled.** The first time a page is shown, a small copy of each poster is made, and everything else Skrin asked for in the meantime waited for all of them, several seconds on a page of films. The posters now come four at a time, those on the screen first.
- **Saved posters and backgrounds show with "Keep everything on this computer" on, or with a proxy.** On Windows and Android, Skrin took its own saved pictures for pictures from the internet and left them out. Linux was not affected.
- After the update, files Skrin had refused are read once more, and an episode that was already linked to something else is listed under "Worth a look" in Needs attention. The files of one show are one row there, whatever each was linked to, so a whole season is put right with one search and one link. Nothing already linked is changed for you.

## [0.28.0] — 2026-12-27

### New

- **Up next can be turned off** (GitHub #84): Settings → Playback → Up next. Off, the end credits play with nothing over them and are never skipped, and when the episode ends the player closes. The next episode button and key still work, and a playlist still goes on to its next item.
- **Open a subtitle file yourself.** On the computer, Audio & subtitles → Subtitles → Open a subtitle file starts in the film's folder and goes anywhere on your drives, with the remote, the keyboard or the mouse; or drop the file on the film. Skrin remembers it for that film, for everybody in the house, until you pick another track or Off, which holds for you alone. Your file is only read, where it is; if it is gone, the film plays without it.
- **Subtitles in a `Subs` folder are found.** Skrin now also looks in a folder called Subs, Sub, Subtitles, Subtitle, VobSub or VobSubs beside the film: for files named after the film, a folder with the film's name in it, files for the same episode, and, where the folder holds one film only, files called just "English" or "2_English". Two in the same language say how many lines each has. "Find subtitles" for a season counts them too, so it no longer spends a download on an episode that has its own.
- **Send a report can be sent afterwards, and without reading it through first.** It now holds this session and up to 20 before it (it was two), so a fault is still in it when Skrin has been restarted since. The names of films, folders, servers and accounts, and network addresses, are replaced by stand-ins such as "name3", the same one all through; how a name is built is kept, as that is often the bug. The logs on your own disk are unchanged. A summary comes first: which session ended without closing, what Skrin told you had gone wrong, and the last errors.
- **Android has Send a report too**, in place of Share the log, which sent only the log of the current start with every name in it. It is also on the page that shows when a screen could not be drawn.
- **On a TV, your phone fetches the report.** Few TVs have an app that can take a file, so Send a report shows a QR code there. Scan it with a phone on the same network, or type the address on a computer, and save the report from the page that opens. It goes straight from the TV to that device, only while the code is on the screen. The TV's own apps are still there under Other ways.

### Fixed

- **Trakt: a resume point no longer lands in another person's profile.** When two people in the house have a Trakt account each and the profile was changed within two minutes, the places from the first account could be put in the second person's profile, over their own.
- **A film you imported as watched is marked so also when a newer place for it had come from Trakt.** The place is kept as well.
- **A film from a slow network drive no longer uses up the connection for the next one.** When a NAS needed a moment to read, Skrin lost count of how much it may ask for. After a while the picture stopped, or the next film stayed black for 20 seconds and failed. This concerns the drives Skrin opens itself, as on Android.
- **A right password for a network drive is no longer called wrong.** Some drives let a user read their folders but not see the list of them, and Skrin said "did not accept that user name and password". It now signs in, says that the list is refused, and lets you type the folder's name. A wrong password, a user that is switched off and one that is locked are told apart too. Skrin now also asks for signed replies, which some servers, such as an app on an Android phone, only send when asked; their list of folders is read too. It still does not connect to a server that never signs its replies, but says so instead of blaming the password.
- **A film no longer starts by itself after Back.** On a slow drive, Play pressed twice opened the film twice, and leaving the one started the other. Play and then Back, or another page, could also start the film some seconds later. Now it opens once, and not at all if you have left by then. The same goes for an episode, a collection and a shuffled playlist. And a skip that had not landed when the next film began no longer moves that one.
- **What the player told you is in the log.** "Could not play this file" stood on the screen and nowhere in the log, on every system.
- **Android: what the player says is in Skrin's log.** "Could not play", a decoder in use, a sound that was refused, or a fault that closed Skrin went only to Android's own log, which nobody can get at, so reports arrived with nothing in them.
- **On Android, Skrin calls the machine it runs on "this device", not "this computer".** It said "the computer may be short of memory" on a TV, and the setting to keep everything local, first start and "What leaves your computer" spoke of a computer too. The setting is now "Keep everything on this device" there; Settings' search finds it by either word. Windows and Linux say what they said.
- **A film no longer gets another film's subtitles.** With both in one folder, "Show 1" could be given "Show 10.en.srt", and "Film" the subtitles of "Film II". The file's name must now begin with the film's, and not go on to a sequel's number. A file with something in front of the film's name (`en_Film.srt`) is no longer taken.
- **A subtitle file's name is read better.** "Film.English.srt" counts as English everywhere, "forced" and "SDH" also on Linux with an older mpv, and a word that only looks like a language no longer passes for one.
- **Android: a subtitle file with no language in its name shows by itself**, as on a computer, when there are no subtitles in your language and the sound is in another.
- **Playback details no longer says "Playing smoothly." while the film judders.** It said so whenever no frame had been dropped. Now it says it only when the film's motion fits the screen, and otherwise "No frames dropped.", with what differs.
- **Playback details no longer cuts off what it says about the picture's size.** A film shrunk or scaled up put a whole sentence in a box made for a word or two, and its end was lost. The box now says "Shrunk ×0.50" or "Scaled up ×2.00"; the line under it gives both sizes, as before.
- **An ordinary film is no longer taken for 3D because of a word in its name.** "SBS", "HOU" or "FOU" alone (a channel, a team, "Pierrot le Fou") made Skrin show only half the picture. Those, and "OU", "TAB", "Half-OU" and their like, now count only with "3D" in the name of the file or its folder; HSBS, H-SBS, FSBS, H-OU, HTAB and the other unmistakable marks count as before, and so does what the file itself says.
- **A film that stops early is no longer marked as watched.** A half-copied file, or a drive that went away in the middle, ended just like a finished film: ticked as watched, on to the next episode or back to the library, without a word. Skrin now keeps your place, marks nothing, and says where the file stopped and whether it can still be read, with Try again, Mark as watched, the next episode and the way back. A half-copied recording (.ts, .m2ts) that gives its own cut length as the whole is found by the length the film should have, when it is under half of it.
- **"Resumed from" is said only when it is true.** Skrin said it as soon as the film opened, from the place it had asked for. On Android an .mkv whose end is missing cannot be opened at a place and starts from the beginning, with "Resumed from 42:10" over it. The notice now comes when the film is found to play from there. Your place was kept, and still is.
- **A half-copied .mp4 resumed beyond where it stops no longer flashes Skip or Up next** before Skrin says that the file stops there.
- **A Blu-ray disc no longer starts behind Home** when the player is closed in the instant it opens.
- **A title's page drops the old "Resume from" at once when you choose another version.** It could stand on the button for a moment, with a place that belonged to the other file.
- **One lost message at start no longer stops Skrin or its films.** As it starts, Skrin asks a few things once: what the device can do, whose profile it is, whether it was opened for a video. On Android an answer can get lost. Then either Skrin stood still at "Skrin is starting…", or Home looked as usual and every film stayed black, until Skrin was started again. It now asks again after two seconds, and shows no library until it knows whose profile it is. (A possible cause of GitHub #86, not shown to be that report's.)
- **A 10-second skip is about 10 seconds.** Many films have few places a player can jump to quickly, often one every ten seconds. There a skip could move 2 seconds, 19, or, when paused, not at all. Skips by arrow key, on-screen button and remote now land within about five seconds of where they should in such films, and are still quick. The seek bar goes exactly where you put it, as before.
- **A video file that lists a second picture track with nothing in it is no longer read from end to end.** On a network drive, reading such a file's details could take half a minute and pull hundreds of megabytes before giving up.
- **Windows: the sound comes back within seconds after a change of sound track in a Dolby Vision film from a disc.** In films with two Dolby Vision layers (profile 7, as on 4K Blu-ray), choosing another sound track gave silence, up to minutes, until everything read ahead had played. Skrin now notices after two seconds and reads the sound again from where the film is; the picture stands still for a moment.
- **Linux: a film no longer stands still for good after a change of sound track.** With an older mpv (0.37, as Ubuntu 24.04 has it), choosing another language, or Skrin trying another way to open a sound output that failed, could stop the picture until you skipped. Skrin now notices and goes on from the same place.
- **Reading a file's details gives up on time when the drive has dropped out.** Skrin stops waiting for ffprobe after a while, but where ffprobe was installed as a small starter program, as some package managers do, it went on waiting for as long as the real one ran.
- **Episodes with a number but no season in their name are no longer lost.** Files like "Show - 12.mkv", common for anime, were linked to their show but appeared on no screen, not even in Needs attention. They now go to season 1 when the show has one season, and are otherwise counted through the seasons: number 30 of a show with 24 + 24 episodes is season 2, episode 6. When Skrin cannot be sure (a number past the end of the list, a folder that points to a later season, a special), the file waits in Needs attention, where you choose its season and episode. Files already in your library are put right by the next scan, with nothing to rename.
- **"Show - 400.mkv" no longer becomes season 4, episode 0.** A bare number of three digits is read as season and episode, so 105 is season 1, episode 5. When the show has no such episode, Skrin now counts the whole number through the seasons, and when that gives no episode either, the file waits in Needs attention. Files already in your library are put right by the next scan; a place you chose yourself is left alone.
- **Episodes with a season but no number in their name are no longer lost either.** Files like "Season 2/Show - The Wall.mkv" were also linked to their show and shown nowhere. When the rest of the name is exactly the name of one episode in that season, the file goes there. Anything less waits in Needs attention, where you choose its episode; so does a file with neither a season nor a number. Files already in your library are put right by the next scan.
- **An id in a show's folder name no longer links a file to an unrelated film.** TMDB numbers films and shows separately, so one number can be a film and a different show. A file with no episode number in a folder like "Show [tmdbid-123]" was taken for film number 123. Skrin now checks that the id is a film's or a show's before using it, in file and folder names and in NFO files, for TMDB, IMDb and TheTVDB ids. When it cannot tell, the file waits in Needs attention. A film and a show that share a number can now also both be in your library: one used to take the other's place. A file already linked to the wrong film stays there until you correct it: Identify / Edit metadata on the film's page.
- **A show and a film that had become one title are two again.** Where a film and a show in your library had the same TMDB number, the show was listed as a film under one of the two names, with its episodes as copies, and the other name was nowhere. The first start after this update makes them two again. The show has its episodes back at once; a film whose file was listed under the show is a title again after the next scan, which also brings the texts and pictures. A film's file you matched to the show by hand is not matched to anything else; if its name has no episode, it waits in Needs attention until you give it one. A place on My list, a chosen picture and remembered languages stay with the one that had the old title. No file is renamed, and watched marks stay as they were: on such a title, watching one file had marked the others too, and Skrin cannot tell which you meant.
- **A new episode that the show's list did not have yet is placed by itself later.** A file whose number was past the end of the list waited in Needs attention for good. It now goes to its place at the first scan after the list has grown; if you chose the show yourself, Skrin leaves the episode to you as well.
- **A 3D film with two 1080p pictures side by side is no longer called 4K.** Its frame is 3840 wide, but the film is 1080p: the badge, the version's name and the 4K collection now go by one eye's picture, and the 3D badge says full rather than half where each picture is whole, whatever the file's name says.
- **A full side-by-side 3D film that marks its pixels as half as wide shows at the film's own shape.** Where the name said full, or a half one was marked with its true shape, the left eye was drawn too narrow or too wide.
- **The remote and the keyboard work while Skrin reads your library for the first time.** Until the first film or show was found, nothing on the screen was highlighted and no key did anything, which on a large network drive could last for minutes.
- **A playlist gets the version you chose.** Of a film or episode in more than one file, Add to a playlist took the first file, not the one the page says Play uses.
- **Home: the highlighted film stays in sight while a scan names more.** New titles come in at the front of a row; they pushed the highlighted one out past the right edge until the next key press.
- **Android: a device that is busy when Skrin starts no longer ends in a black screen.** If Android took more than ten seconds to answer at the very start, Skrin gave up for good: black, then back to the launcher. It now waits, and goes on as soon as the device does. (Found while looking into GitHub #86; whether it is that report's cause is not known yet.)
- **Android: a film no longer turns into sound with no way to stop it.** When Android changed something about the screen or the remote (a phone unfolded, a remote or keyboard joining, another resolution or text size, a TV that says something new about HDR), it took Skrin's window away and made a new one: Skrin was back on Home, and the film's sound went on behind it. Skrin now stays as it is and the film plays on.
- **Android: a network drive that drops out for a moment no longer ends the film.** A router starting again or Wi-Fi lost for a few seconds was the end of the film once what was read ahead ran out. Skrin now keeps asking for a minute, says that it is waiting for the network share, and plays on when the drive is back.
- **Android: a film that is not whole plays what is there.** An .mkv whose end is missing (a copy that broke off) did not start at all, and one damaged place in the middle ended the film. The first now plays up to where it stops, and the second goes on a few seconds after the damage. In a film with no index, a skip no longer throws you back to the start.
- **Linux: Audio & subtitles and the other panels beside a film no longer stay invisible.** With Movement on, a panel fades in, and where the desktop gives Skrin's own window nothing to draw while the film's window covers it, the fade never got past its first, empty picture. The keys worked, but there was nothing to see. Beside a film on Linux the panels are now simply there.
- **Linux: two quick presses of Right or Left skip 20 seconds.** The second one counted as the key held down, so it was 13.
- **Android: OK held down presses a button once.** It pressed again about twenty times a second until you let go, so My list or a switch ended up on or off by chance.
- **Android: the language you chose stays when the device refuses the sound at first.** Skrin then opens the film's sound again with a smaller buffer, and went back to the first sound track without a word.
- **The safety copy no longer holds up a start.** Skrin read through its newest safety copy before showing anything, at every start since 0.26.0, and made the weekly one then too. Both now wait until Home is up and nothing is playing.
- **A start that takes long says so.** After a few seconds of nothing, the screen says that Skrin is starting and what it is waiting for, and the log in Send a report names each step with its time, also those of an earlier start that never finished. This now goes on until Home has something to show: it used to end while Home was still waiting for its lists, which left a dark page with only the menu on it and nothing in the log. On Android the log also says whether the screen showed a picture. (For GitHub #86, whose cause is still not known.)
- **Android: a start that hangs can be started again with the remote.** If Skrin is in front and its screen stays blank, or its page stops answering, for about half a minute, Android shows "Skrin is taking longer than usual" with Restart Skrin and Keep waiting. The same comes after about two minutes when "Skrin is starting…" is up and nothing more happens. Nothing restarts by itself, and library and places are kept. The next log says what was wrong, with the device's model, its web engine's version and its free memory. (For GitHub #86, whose cause is still not known.)
- **Your library shows while a scan names new titles, also where reading it is slow.** Every title the scan named made Home read the library again and drop the reading before it, so where that took longer than the pause between two titles, the films you already had stayed away until the scan was over.
- **Android: Home asks again when the answer with your films is lost.** It waited for good, and only a finished scan or a new start brought the films.
- **Bringing in what you watched elsewhere no longer loses your place.** A film or episode finished in another player and half watched again in Skrin is ticked as watched and keeps where you were, unless the other player's watch is the later one.
- **Merging a library folder into the one around it always keeps your places and matches.** A folder added at first start could be stored with one separator too many (`D:\/Movies`, or `//mnt/films` on Linux). After merging such a folder, resume points, watched marks and matches made by hand could be lost if Skrin was closed during the next scan, or for two copies of a film with the same name and size.
- **No safety copy holds your sign-ins or keys any more.** The copy made of your library before a restore had all of them in it, and in the other copies they were deleted but could still be read from the file with the right tools (on Windows and Android they were sealed there too). New copies are clean, and half a minute after its start Skrin takes them out of the copies you already have. So after undoing a restore you sign in to SIMKL, Trakt and OpenSubtitles again, as after any restore; Settings says so.
- **A restore always leaves a way back.** If the library it replaces could not be copied properly, Skrin kept a bare file without the newest changes and said nothing. Now it does not restore, and says why. Only a damaged library is kept as the file it is, and Settings calls it that. The last three copies from before a restore are kept; they used to pile up.
- **A playlist file (.m3u) finds your library's films also in a folder stored with one separator too many** (`D:\/Movies`, `//mnt/films`). They came in as files from outside the library, without title or history.
- **Linux: a child's folders come along when you move a library from an older install.** A folder stored as `//mnt/films` was not recognised as `/mnt/films`, so the child was given none. And two folders whose names differ only in capitals are never taken for one another there.
- **Windows: a busy computer no longer makes ffmpeg look missing or a file unreadable.** Skrin gave its short questions to ffmpeg and ffprobe so low a priority that, with the processor full, they got no time to answer before Skrin gave up on them. A file that was given up on (also because a network drive stalled) is now read again at a later scan, three times at most; before, it stayed without details until the file changed. Reading for intros and credits still gives way to everything else.
- **What you bring in from Kodi, Emby, Jellyfin, Plex or Trakt no longer gets a made-up date.** A film marked as watched there with no date counted here as watched at the moment you brought it in. Its old place could then replace a newer one of yours, and SIMKL and Trakt could be told that you had watched it all that day. Such a film is now ticked as watched and nothing more: your own place and dates stay, and SIMKL and Trakt are told that nobody knows when (SIMKL shows "Very long time ago"). When you watch it again, that gets its date as always. Emby is now asked for its dates, which it leaves out otherwise. What was brought in before stays as it is: Skrin cannot tell it from what you really watched.
- **A damaged Dolby Vision film no longer closes Skrin or stops the library being read.** A single broken frame, as in a half-copied file, could end the reading of every file after it, close Skrin, or leave the live figures in Playback details empty until the next start. A damaged frame is now passed over, and a file Skrin cannot make sense of is noted as that while the reading goes on with the next.

## [0.27.1] — 2026-12-23

A small release for one fault, with nothing else new in it.

### Fixed

- **Windows: films from a folder chosen at first start have their times and seek bar again** (GitHub #85, #88). This hit you if you set Skrin up with 0.26.0 or 0.27.0 and chose a folder on a drive, such as `D:\Movies`, on the welcome pages. The film played, but both times read `--:--`, you could not move in it, and it was never resumed or marked as watched. The same film was fine through "Open with". Skrin had written the folder's path down with a character too many and then did not recognise its own film. They work again after updating, with no new scan and no folder to add again. Folders added in Settings were not affected.
- **If you added that folder a second time in Settings, one of the two should go.** On 0.26.0 and 0.27.0 that put every file in it in the library twice, on Windows and Linux, and updating leaves both. Settings → Library shows the two folders: remove the one written with the extra character, `D:\/Movies` on Windows or `//mnt/films` on Linux, and keep `D:\Movies` or `/mnt/films`. Your files are not touched. What you watched stays for films Skrin has recognised. For the others, and for your own videos, watched marks, places and matches made by hand under the folder you remove go with it; on Linux that includes where you stopped in them.
- **A film you half watched through "Open with" goes on from there when you play it from the library.** That was the way round this fault, and its place was kept apart from the library's. It counts for any library film with no progress of its own, on Windows and Linux.
- **The same for two rarer cases on Windows:** a film whose folder and file names come to 260 characters or more together, and a drive typed as `D:` without the backslash.
- **Library → Folders knows such a folder is in your library.** It offered to add it once more.
- **Linux: a folder chosen under "This computer" at first start is stored as it should be.** Films in it played as normal, but adding the same folder again put every file in the library twice, and "Open with" did not know the film as one from your library. A folder already stored that way now works too.
- **The next film you choose is the one that plays, also from a slow drive.** If you chose another film, or left the player, while a sleeping drive was still answering for the first one, the first one could start after all.

## [0.27.0] — 2026-12-20

### New

- **A little movement** (GitHub #39). A title's page fades in and out, a panel beside the film (Audio & subtitles, Episodes, Chapters, Stats for nerds) fades and slides in from the right, and the picture lifts a touch quicker as you move along a row. Nothing ever waits for it: the page and the highlight are there the moment you press. It is off with your system's reduced-motion setting, in the Light look, and with the new **Movement** switch in Settings → Playback.

### Fixed

- **Dolby Vision found on discs that carry it in a second video stream.** Some UHD Blu-ray copies (Dolby Vision profile 7, with the enhancement layer as its own stream) have no Dolby Vision record, only the data inside the frames, and Skrin showed them as HDR10. Skrin now reads the first frames of that stream, and the badge and Playback details say Dolby Vision 7 with FEL or MEL. Files already in your library are checked again once. Windows and Linux; Android plays these as HDR10, as before.
- **Home shows new titles as the scan names them, not when it ends.** After a scan has found new films or shows, Home waited for the whole scan to finish before showing them: about 40 seconds with a handful of new files, minutes on a big library or a network drive. A folder scanned from Settings → Scan now was never shown on Home until you came back to it. Home, the grids and the Library pages now read the library again about once a second while the scan names titles, on the first start, on every start and for a folder added later, and a card or the focus ring you are on stays where it is. Measured on a test library: a new title is on Home about 5 seconds after the scan starts instead of about 40, and the first title of a first start about 2 seconds sooner.
- **Home: every row's name opens its full list** (except Continue watching), short rows and Playlists included, with the same look everywhere. The names are also a stop for the keyboard and remote: Up from the first card reaches the name, Enter opens the list, Back returns to it.
- **A wrong user name on a network drive now says so** (GitHub #46). A router that does not know the user name answers with a guest session; Skrin showed the library's own sentence ("Message not signed or encrypted…") and said it could not reach the drive. It now says the drive did not accept that user name and password.
- **The focus ring no longer covers text or is cut off.** Settings' section tabs had their ring cut off on both sides, and the ring on network sign-in's Connect (and on fields, and on "Correct a fact") covered the line next to it. One spacing rule now keeps room for the ring everywhere, and an automated check walks every screen at three sizes (desktop, TV, Android TV) so a new screen cannot bring it back.
- **No focus ring is left covering text or cut off, on any screen the check walks.** The last leftovers: the sound-offset and clearer-speech rows' notes in the player's panel, a ring left under the top bar after moving to Privacy's proxy field on a TV, and Home's top bar showing the hero's year and genres through its tabs when the page is scrolled a little.
- **A damaged file can no longer hold up a scan.** Reading a file's details now gives up after a time limit instead of waiting for ever. On Android, some HEVC disc copies were checked again on every scan; they are now checked once.

## [0.26.0] — 2026-12-19

### New

- **Android: sign in to MikroTik RouterOS network drives** (GitHub #44), and older shares that only speak SMB 2.0.2 now connect (#48). Every network field (address, user name, password, share name) has a Keyboard button that opens Skrin's own on-screen keyboard, so the remote alone is enough.

### Changed

- **ffmpeg comes with Skrin.** Finding intros and credits by listening, and the picture and sound details on a title's page, now work out of the box on Windows and Linux, with nothing to install and no question. Skrin carries its own small build of ffmpeg (about 5 MB more in the installer), with only what it uses; uninstalling Skrin removes it. A path to another ffmpeg in Settings → Intros & credits still wins, and Settings says which one is in use. The **Install ffmpeg** button is gone, and the winget package no longer brings Gyan's ffmpeg (one installed before stays, unused unless Settings points at it). The Linux packages no longer recommend the system's ffmpeg; theirs is in `/usr/lib/skrin/ffmpeg`, not on `PATH`.
- **Black bars are measured again with the new method.** Films and shows measured by 0.25.0 are measured once more, a few at a time in the background as scans come to them, so every shape is found the same way. Until a film is measured again, its old shape stays.
- **If you pressed Install ffmpeg in 0.25.0**, Skrin no longer uses the ffmpeg it installed through winget, and its uninstaller does not remove it: it can be uninstalled with `winget uninstall Gyan.FFmpeg.Essentials`.
- **The picture's shape is measured the same every time.** Skrin now finds the black bars itself, in exactly one frame at each of eight points through the film; before, a point could see one frame or two, at random, so the same film could measure differently twice. The shapes found are the same as before.
- **Larger, calmer text everywhere, and one look for every button.** At a desk the text is about a fifth larger and nothing is smaller than 14 pixels; faint grey lines are brighter. Buttons, tabs and choices look and answer the same on every screen: what is chosen is white, and orange is kept for progress and for what needs attention.
- **New film and show pages.** The film's picture fills the upper right, with the text on a dark side that stays readable on any picture, and the film's own logo as the title. Beside Play are sound and subtitles, My list, Trailer and **More**, which holds the rest: play from the start, version, watched, playlists, and Identify / Edit metadata. Episodes stand in two columns where there is room, with the seasons straight above them.
- **One look for the windows on those pages.** More, sound and subtitles, versions, playlists, posters and Identify / Edit metadata share one frame whose title and buttons stay in view while a long list scrolls. Sound and subtitle languages stand three across.
- **What a file holds is drawn, not only written.** On film and show pages, the picture, sound and file facts are now marks you can read from a sofa: a frame with the film’s real shape, a room with the speakers the track is made for, and the resolution in large figures. The names are still written, every fact is still there, and a fact Skrin does not know has no mark. Studio and network logos are larger. File details also says in words what the bitrate, the channel figures and the brightness figure mean.
- **The live details over the film, easier to read.** The five answers (picture size, HDR, motion, colour depth, sound) come first and largest, each with what the film has and what you get. Every other fact stands on its own line under one plain heading, the everyday word first and the technical one after it (“Colours: Wide bt.2020”). The text is larger, the speaker drawing has a place of its own on the Sound tab, and nothing was removed: the tabs, the number keys and Copy facts are as before. **Skip** and **Up next** stay reachable while it is open.
- **The player, tidied.** The bar stands on its own dark strip, so the edge of a wide film’s picture no longer runs through it in a window. The times are larger, chapters are small gaps in the bar, and the title stays readable on a white scene. Audio & subtitles, Episodes and Chapters are wider, show long track and device names whole, and fit a small window. Leaving Skrin and a file that is missing use the same window as the rest.
- **A new look for every screen.** Home, Movies and TV shows, Library, Search, Needs attention, the film and show pages, the player and Settings are drawn in one look: round buttons, thin outlines for second buttons, one line for each notice, quieter chosen rows (grey with an orange tick), and one focus ring everywhere (white, 3 px, 4 on a TV).
- **Settings in one look.** One line for each setting with its choices in view and its words at the right, plain names (the old names still find it in search).
- **First start in three pages, and adding a folder asks where its videos go.** The way to the library shows under the question, the folder you stand on in the browser is a calm grey row, and a TMDB key row stands clear of its words. In Library, **Add a folder** is one button, followed by a window asking what the folder holds.
- **Needs attention is a page of its own,** with the covers it could be beside the list, plain advice and outlined buttons.
- **Audio & subtitles before Play** shows sound and subtitles in two columns: each sound with its channels and format in words and its speakers drawn, and a show's differences said. Dolby Atmos is named the same everywhere (“Dolby Atmos (TrueHD), 7.1”), and a track whose title already names its language says it once.
- **Episodes are written S02E03: Title everywhere,** and a title's marks are one row (the best HDR kind, five at most; the rest are under File details).
- **Original sound is the title's own language,** not a dub the file marks as default.

### Fixed

- **A child moved or copied to another computer is never given a folder that only looks like theirs.** Move a library used to give a child a folder with the same last name when their own folder was not on the new computer, and Copy a library treated two Linux folders whose names differ only in capital letters as one. Now a child gets a folder only when it is the very same folder; one that is not there is listed, and the child sees nothing from it until you choose a folder for them.
- **A child's folders follow them through every move.** Merges, resume and playback respect a child profile's folder choice (#54); moving or relinking library files keeps each profile's progress (#53); a folder move cannot start while a scan runs on it (#64); Linux folders that differ only in capital letters stay two folders in the library and player (#63); and moving folder preferences no longer rescans the whole library (#67).
- **Backups are checked before they are used (#50).** Skrin validates a safety copy before restoring, publishing or pruning it; a damaged weekly copy is removed once a good, newer one exists; and a restore that was cut short and cannot be undone yet is kept and tried again, never taken for finished. In that case Skrin does not open the library and tells you what to close.
- **Titles no longer vanish from a folder that goes quiet.** A network folder or a small nested mount that goes empty keeps its titles (#57, #62); before a missing title is removed Skrin checks the drive and the file again (#69), and Home refreshes after a partly successful removal (#61). A file a scan finds again while it is being removed stays.
- **A scan cannot put files under the wrong folder.** If a library folder is removed and another added while a scan runs, the scan leaves the old one instead of writing its files under the new folder's number.
- **Matching keeps going.** Metadata lookups continue past 2,000 failures (#55) and a full page of failed fallback lookups (#59), failed NFO id lookups are retried before the file name is trusted (#56), offline mode is respected during retries (#72), and Settings saves only the keys you edited (#73).
- **Move, Copy and Receive.** Delayed watched imports and resume points stay with the profile that started them (#74, #75); a failed library import can be retried without another transfer (#76); a transfer that completes after Receive was closed is refused (#77); a newer rewatch is kept on a repeat import (#80); and an existing Move or playlist export survives a failed write (#79).
- **A subtitle that worked stays if a download fails (#78),** and picture-measuring a share that falls asleep is tried again instead of being kept as “no shape”.
- **Playback and screens.** A late “finished” from an old playback cannot close or advance a newer one (#58); OK on a held Up next card works (#66); choosing audio for the first time keeps subtitles off (#65); Skrin puts the first monitor back before changing another (#68) and drops stale display matches (#60); and on Android the menu taps stay clear of system bars and cutouts (#70).
- **Network drives on Android recover** from a lost reply and release stale handles (#71); each file reads in blocks sized for the connection it was opened on.
- **Settings → ffmpeg tells the truth.** A slower check of an earlier path can no longer overwrite the answer for the path now shown; an ffmpeg older than 5.1 or without ffprobe is said so; and an ffmpeg that stalls cannot hold up the library.
- **A season's black bars follow the latest measurement,** not an older episode's row.
- **A child's “missing video” message can be put away with the remote** (OK), and goes when the screen changes.
- **Merging two rows of one file keeps its subtitles, intro markers and measurements,** not only its progress; file sizes of missing rows are matched in one pass (#81).
- **Uninstalling or updating Skrin removes ffmpeg's libraries of any earlier version.**

## [0.25.0] — 2026-12-13

### New

- **One frame forward or back.** While a film is paused, `.` steps one frame forward and `,` one frame back, and two small buttons beside Play do the same for a mouse or remote; a controller's RB and LB step while paused. A step from playing pauses first. The player says the frame's time to the millisecond, with the key: “Frame +1 · 0:41:12.375 · .”. Stepping back is slower (the frames before have to be worked out again), so holding the key steps as fast as frames arrive and stops when you let go. Windows and Linux.
- **Start videos in full screen** (Settings → Playback, off unless you switch it on). At a desk on Windows, a film, episode or video goes straight to full screen as it starts, so the refresh rate and HDR are matched at once instead of when you press F. Leaving the player puts the window back. Linux already opens films full screen, and TV mode always is. The refresh-rate and HDR settings and Playback details now say that matching waits for full screen while a video plays in a window.
- **Offered to Windows as a video player, by default.** An installed copy of Skrin now offers itself as a video player when installed, so it appears in “Open with” and in Default apps; uninstalling removes it. Settings → Playback has the switch (**Offered to Windows as a video player**, no longer opens Windows' settings) and a separate **Make Skrin the default…** button. On Linux that button sets Skrin as the default for video files for you. A copy run from a ZIP folder stays off until you switch it on, so a deleted folder leaves nothing behind. Windows never has its own choice of default changed by Skrin.
- **Play something: ask first or play at once** (Settings → Playback, ask first unless you change it; GitHub #43). “Play at once” starts the pick without the question.
- **Newer formats named from the file.** VVC (H.266), ProRes and APV now have their own names on the badges and the details page, and a picture's colour sampling (4:2:2, 4:4:4) is shown beside its bit depth. Where this computer cannot decode a format, Skrin says so instead of “may be damaged”. Files read by an older version are read again where their profile could be 4:2:2 or 4:4:4, in the background.
- **Ids in folder and file names, as Radarr, Sonarr, Jellyfin and Plex write them.** `{tmdb-603}`, `[tmdbid-603]`, `{imdb-tt0133093}`, and now `{tvdb-81189}` / `[tvdbid-81189]` for shows, match the exact title with no guessing. An id TMDB does not know is ignored and the normal match runs; an id in the name and a different one in the `.nfo` match nothing and the title goes to Needs attention, saying both.

### Changed

- **Copy facts in the details panel adds the readings behind it.** One line of plain data at the end of the copied text, from which Skrin rebuilds the panel exactly, so a problem you post can be turned into a test. Screen and sound-device names and ids are taken out as before, and file names and paths are never in it. Windows, Linux and Android.

### Fixed

- The Dolby Vision tab on a Blu-ray disc folder (it had nothing to read).
- A child's Home with nothing allowed was blank; it now says why and where to change it.
- “1 minutes”, “1 episodes” and “1 files” now read “1 minute”, “1 episode”, “1 file”.
- A tab that appears while the details panel is open (such as Sound objects) goes last, so the numbers you already know do not move.

## [0.24.0] — 2026-12-06

### New

- **Profiles.** Settings → Profiles adds one for each person at home. Each has its own watched marks, resume points, My list, playlists, ratings, personal settings and sign-ins (SIMKL, Trakt, Discord); the libraries are shared. With more than one, Skrin asks who is watching when it starts. What you had before belongs to the first profile, and with only one profile Skrin looks as before.
- **A profile for a child.** Choose the highest age rating and the folders it may see; set a daily watch time if you like (a note 10 minutes before the end, the film finishes, nothing new starts). Settings and leaving the child's profile ask for a household PIN. The PIN is a lock for the living room, not security: whoever can use the computer can reach its files.
- **Copy a library to another device.** Settings → Advanced: **Receive a library** on one device shows a code, **Copy this library to another device** on the other finds it on your home network. Watched marks, resume points, lists, matches and profiles are merged into what the other device has; passwords, sign-ins and the PIN are never sent. The copy goes directly over your home network and is not encrypted. Windows and Linux; not yet tried on Android.
- **3D in 3D.** On a 3D screen set to its frame-packing mode (1920×2205 or 1280×1470) a 3D film is sent frame packed; for screens, headsets or glasses that take side by side or top and bottom, choose that under Settings → Picture & sound → Screen → 3D. Subtitles and the controls are drawn for each eye. Full screen only; picture subtitles are drawn once. Anything else plays in 2D as before. Windows only for now: on Linux a 3D film plays in 2D (the left eye), and Settings and the details panel say so. Not yet tried on an HDMI 3D screen or glasses.
- **Change the sound output from the player.** The Audio tab of Audio & subtitles lists your sound devices; choosing one switches at once, is the same choice as in Settings, and uses that device's own settings. Windows and Linux.
- **Subtitles for a whole season in one press.** On a show's page, **Find subtitles for season N** says how many it needs and how many OpenSubtitles downloads are left today, fetches what fits and picks up the rest on a later press. Episodes with no good match are listed, never guessed, and nothing is written beside your videos.
- **Discord status.** Switch on “Show what I am watching on Discord” in Settings → Keep track of what I watch, and your Discord profile shows the film or show, the episode, the time left and the poster while it plays. Off unless you switch it on; never for your own videos or files that are not matched; needs the Discord program running. Windows and Linux.
- **Episodes list in the player.** While a show's episode plays, an **Episodes** button beside Chapters lists the season with a picture, number, name, length and watched mark for each episode you have. The other seasons are one step away, and choosing an episode plays it with the same version, sound and subtitles.
- **Choose sound and subtitles before Play.** A button beside Play on a title's page offers the languages the file actually holds (for a show, the episode Play will start), and the choice is kept like one made while watching.
- **Playback speed.** `[` and `]` step from 0.5× to 2×, `\` goes back to 1×, and the More tab of Audio & subtitles has Slower, Faster and 1× for a mouse, remote or controller. Voices keep their own pitch; the bar shows the speed while it is not 1×, and every film starts at 1×. Sound sent untouched to a receiver cannot be sped up, so while not at 1× it is decoded instead (Atmos plays as plain surround) and Playback details says so; at 1× it goes to the receiver untouched again.
- **The player says what a key just did.** A key that changes something shows one short line with the result and the key — “Sound off · M”, “Volume 80 · +”, “Subtitles 0.2 s later · X”, “Sound 10 ms earlier · Ctrl −” — taken from what the player actually did, replaced by the next press and gone after a moment. If a key did nothing (the receiver has the volume) the line says so. Pause and seeking are left to the bar.
- **Jump by letter.** Order Movies, TV shows or a See-all shelf A–Z (or open a long Videos folder with no subfolders) and a strip of letters appears on the right edge. Click a letter, or press Right from the last column and OK on one; Left goes back. Works with mouse, keyboard, remote and controller, and typing still narrows the page.
- **Subtitle colour, outline and shadow.** Settings → Language & subtitles now has white or yellow text, a normal or strong outline, and a shadow on or off, beside size and the dark box, kept per screen. They are for reading subtitles more easily, so there is no font choice: a font without your language's letters would show empty boxes. Text subtitles only; on computers.
- **Type to narrow a page.** On Movies, TV shows, a See-all shelf, the Library and a Videos folder, just start typing: the page shows only what matches, at once, with what you typed in a bar at the top and a ✕. Esc or Back clears it. With a remote, the **Filter** button at the top opens the same box with Skrin's letters. On Home, typing opens Search with your letters in it. Because every letter now types, **Play something is Ctrl+S and My list is Ctrl+L** (they were S and L).
- **NFO files for titles no database knows.** For a film or show you keep with **Add without a match**, Skrin now reads the description, and each episode’s name and description, from the `.nfo` files beside it (and offers their title and year). Titles with a match are not changed, and nothing is written to your files.
- **Arrange Home.** Settings → Home lists Home's rows (Continue watching, My list, Playlists, your collections, Recently added, TV shows and Movies, the picture and sound collections, genres). Move them up or down, or hide the ones you don't want. **Put back as it was** undoes it all. Works the same with a mouse, a keyboard or a remote.
- **Your own details for a title added without a match.** Its page's **Edit details** (was Rename) now takes a description as well as the name and year, and **Choose a poster…** / **Choose a background…** take any picture on your computer (JPEG, PNG or WebP). Kept in Skrin's library only: nothing is written beside your files, and a scan keeps the pictures you chose. Not on Android, which has no file picker for this.

### Changed

- **Audio & subtitles has three tabs:** Audio, Subtitles and More (speed, playback details, add to a playlist), so nothing is below the fold. It opens on the tab you used last; LB / RB switch tabs on a game controller.
- **My list and playlists say what each is for.** My list keeps films and shows to watch later; a playlist plays films, episodes and videos in your order. The card menu, the playlist picker and the empty Playlists page now say so.
- **The Skrin logo in the top bar goes Home** when clicked.
- **Settings shows Skrin's version at the bottom** of the section list, as other apps do, instead of right under the last section.
- **Grab and drag the rows with the mouse.** Home's rows and the rows on a title's page (cast, more like this, extras) scroll when you hold the button and drag sideways, and a quick flick carries on a little. A press that moved is not a click, so the card under it does not open. Touch screens scroll as before. Pages of cards (Movies, TV shows, Library) scroll with the wheel and scrollbar as before.

### Fixed

- **Sound objects on a Blu-ray disc folder** stayed empty. They now show.
- **The stats panel says when there is more below**, and every way of using Skrin can scroll down a tab: mouse, keyboard (the tab's number again), remote and controller.
- **The play bar holds still while the pointer is in the stats panel**, so the panel no longer jumps up and down as you read it.
- **The sound check called it the TV's fault when Windows blocked the sound.** It now says Windows does not let Skrin have the device to itself, and what to change; the stats panel's sound line gives the cause too.
- **Android phones: the status bar no longer stays over a playing film.** The system's bars hide while a film plays; a swipe from the edge brings them back for a moment. Nothing changes on a TV.
- **A Dolby Vision profile 5 episode was marked "SDR".** Profile 5 has no HDR10 picture inside, and in a season of other Dolby Vision episodes its row said "SDR", which it is not. It now says "Profile 5". It always played correctly.
- **Web links on Android TV** (a guide, a free key, a sign-in page) now show the address and a QR code to open on your phone, instead of trying a browser the TV has no use for. Android phones still open the browser.
- **"1 file could not be read" after a scan** now names the file, says what it means (it stays in your library and plays if it can; only its picture and sound details are missing; if it won't play either, it is probably damaged or not fully copied), and Home offers **Show the file**.
- **TV mode stays full screen after a trailer.** Leaving a YouTube trailer's own full screen could leave Skrin in a window in TV mode, and films then played in that window without switching the screen. In TV mode a trailer now has Skrin's own **Full screen** button (Back makes it smaller again) in place of YouTube's, so the window never leaves full screen; and a film's start puts full screen back if anything else took it.
- **Linux: the stats panel said surround reached the speakers when it did not.** Sound that goes through the sound server (PipeWire or PulseAudio) is folded to what the server's output takes, and a 7.1 film on a stereo screen was shown as "all 8 channels kept". The panel now asks the sound server and says what the speakers get, for example "2 ch · HDMI stereo", or that the server did not say.
- **The subtitle timing buttons are readable** in Audio & subtitles; they showed "−…" and "+…".
- **Linux: a tap on the player's controls works** (GitHub #40). A touchpad tap reached the player as a press and a release at the same moment, and the controls never heard it. If clicks on the controls still pause the film on your desktop, the log now says where the first click landed, which helps find out why.
- **Dolby Vision on Blu-ray style files** (M2TS, disc folders, ISO) with the enhancement layer as its own stream: the stats panel said plain HDR and the automatic step-down did not see profile 7. Both now do.
- **Dolby Vision profile 5: the details panel no longer says "converted to HDR10"** on an SDR screen. It says the picture is reshaped by its own metadata.

## [0.23.0] — 2026-11-30

### New

- **3D films play correctly in 2D.** A side-by-side or top-and-bottom 3D file used to show as two squashed pictures. Skrin now shows the left eye on its own, full size and at the film's own shape. The title's page gets a **3D** tile with the layout (side by side or top and bottom, half or full), and the stats panel says "3D film, shown in 2D (left eye)". A 3D Blu-ray (MVC) file is said to be one, "shown in 2D". Skrin reads this from the file itself. If the file says nothing, it goes by the file's name (HSBS, H-OU, FSBS…), and "3D" alone in a name is not enough. Your library is read once more after the update to find 3D files (in the background, like the first scan). Real 3D on a 3D screen or projector comes later.
- **Graphs in the stats panel (`i`).** At the bottom, under "Over time": the bitrate over the last five minutes, and for an HDR film how bright the picture is (its peak and average, as mpv measures them) against what your screen can show, plus the film's own Dolby Vision or HDR10+ scene levels where the file has them. An SDR film says it has no HDR brightness to show. The graphs only run while the panel is open, and start fresh each time you open it.
- **A new stats panel (`i`).** It now runs across the bottom of the picture, and reads at three depths:
  - **The top line** says in plain words whether the film plays smoothly and how many things differ from how it was made. The light beside it turns red for a few seconds when a frame is dropped.
  - **Five checks** (picture size, HDR, motion, colour depth, sound) each show a word and what came in and went out ("HDR → SDR", "8 → 2 channels"), with a drawing of your speakers showing which ones get sound.
  - **Tabs** group what you'd look at together: Overview, Smoothness, Picture & HDR, Sound, Network, and All. Switch with the number keys, LB/RB on a game controller, or a click.

  Pressing `i` again makes it compact (only the top line and the checks), and once more closes it. Point at a part, or move the remote's ring onto it, and the line underneath says why it is so. Subtitles stay where they are. On Android the panel is unchanged for now.
- **The stats panel (`i`) says more about smoothness and HDR.** A new **Frame drift** line says how often a frame will be repeated or dropped because the screen's refresh rate and the film's frame rate do not quite match: a 23.976 fps film on a 24 Hz screen repeats one frame every 42 s, and the line names the mode that would stop it. It is worked out from the rates, and says so. **Late frames** counts frames shown after their time. Where frames are timed to the screen, it also counts frames mpv had to time by hand and how steady the refresh is. An HDR film now shows the full range of the screen it was graded on and its MaxCLL and MaxFALL. The cache line shows how fast the file is being read, which helps with network shares. **Fixed:** the Refresh line said it was "measured by mpv". It is the rate your system reports, and the line now says so. mpv measures the real rate only when frames are timed to the screen, and then the line shows that too.
- **More in the stats panel.** A timing graph on Smoothness (sound and picture in step over time, with marks where frames dropped or came late) and an events line that says when it happened and what was seen around it (a seek, a display or sound change, a step-down, waiting for the file). Frame drift is measured from the screen's real refreshes after 30 seconds, in every sync mode. A **Cable** row says what goes down the cable to the screen (size, exact rate, bits, colour format, HDR10 or SDR), and what the system does not report. Render passes with their cost against the time between refreshes, the scene's own light levels, and CPU and GPU load from the system's own counters, read only while the panel is open. The panel's tabs fit on a 1080p screen without scrolling, also at 150 % and 200 % scaling, and it reads mpv in one batched call, so it costs less.
- **Sound objects (stats panel).** For a Dolby Atmos film (TrueHD or Dolby Digital+), the new tab draws where each sound object is in the room as it plays: moving ones solid, still ones as rings, with a short trail, and the fixed speakers lit. It reads MKV, MP4 and Blu-ray (M2TS) files, also on a network share Skrin opens itself. DTS:X and Auro-3D are read too. Auro-3D has not been tried on a real film yet: only the reading around it is tested.
- **Dolby Vision frame by frame (stats panel).** A Dolby Vision tab shows each frame's brightness, the grader's trims for other screens, the active picture area and the content type, read from the file while the tab is open (MKV, MP4 and Blu-ray). The trims are shown, not applied. HDR10+ films show their scene levels frame by frame the same way.
- **Picture and sound badges on Android.** A title's page on Android now shows what the file holds, as it does on a computer: 4K, HEVC 10-bit, HDR10 with its brightness, HLG, Dolby Vision profile, the sound tracks (Dolby Digital, Dolby Digital+, AAC, DTS…) with channels and languages, and the subtitles. Android reads this itself, with the same file readers the player uses, so nothing extra is needed. Atmos is read from the sound itself (the flag inside a TrueHD or Dolby Digital+ track), as ffprobe does on a computer. It reads a little less than a computer with ffmpeg, and where it cannot tell something there is simply no badge for it: no DTS-HD MA against HRA, no frame rate for a Matroska file, no track names it does not report. Files are read during a scan, one at a time, and never while a film plays.
- **Game controllers on Windows and Linux.** An Xbox, PlayStation or similar pad now drives Skrin like a remote: the D-pad or left stick moves (held, it keeps going), A chooses, B goes back, Y plays and pauses, and LB / RB switch between Home, Movies, TV shows and the other tabs. Any number of pads can be connected. A pad only works while Skrin's window is the one in front, and Skrin only reads pads while one is connected. On Linux this needs a WebKitGTK built with gamepad support, as Ubuntu's and Debian's are. On Android TV, pads already worked as a remote.
- **A mouse's forward button goes forward.** The side Back button (and Alt+Left) already stepped back; now the forward button (and Alt+Right) opens again the page Back just left, as a web browser does. It never starts a film again. On Linux the side buttons also work over the picture while a film plays, where Back leaves the player.
- **Mini-player (Windows).** Minimise Skrin while a film plays and it keeps playing in a small window in the corner of the screen, on top of your other windows, instead of going to the taskbar. Drag the picture or the title bar to move it, pull an edge to resize it. It has back and forward 10 seconds, play/pause, the volume and Restore, by mouse, keyboard, remote or game controller. Restore, Back or Esc puts the window back exactly as it was: full screen, maximised, or its own size and place. A screen Skrin switched for the film stays switched meanwhile. Turn it off in Settings → Playback → Mini-player, and minimising goes to the taskbar as before. Not in TV mode, which always fills the screen, and not on Linux, where the film has a window of its own that cannot follow.
- **Search ignores character width and kana.** Searching the library, Videos folders, actors and Settings already ignored accents ("amelie" finds "Amélie"). Now full-width and half-width letters count the same ("ＲＯＮＩＮ" is found by "ronin"), and so do hiragana and katakana ("がんだむ" finds "ガンダム").

### Changed

- **The player is sized from the screen, not from the system's scaling.** Its controls and panels take the same share of the screen at 100 %, 125 % or 200 % scaling, and stay the same when Skrin switches the screen to 4K for a film. The browsing screens still follow the system.

### Fixed

- **HDR on a Linux desktop that cannot be asked** about the screen: Skrin now reads the connected screens' own information (EDID). With no HDR screen it tone maps the film itself, instead of handing HDR10 to the desktop, and the HDR check says the screen is SDR or not known rather than claiming it tone maps.
- **The stats panel read the screen's size wrongly on Linux at 125 % scaling** (a 1920×1080 screen as 3072×1728). The size and scaling now come from mpv.
- **Subtitles move above the seek bar** (GitHub #32). While the controls show, the subtitles sit just above them, by the height the controls take, and go back down when the controls hide. Text and picture subtitles both move. Your subtitle size and box stay as you set them. On Android too.
- **Android TV keeps the screen on while a film plays** (GitHub #35). The screen saver no longer starts in the middle of a film. Paused, stopped or after you leave the film, the screen saver and the TV's own timer work as usual.
- **Films and episodes deleted from the disk can be taken out of the library** (GitHub #33). A title whose files are all gone is no longer left on the shelves with no Play button. On a show's page, "Remove from library" for an episode that is gone now takes it out, and Play moves on to an episode that is there.
- **The "folder is empty where it held N videos" notice has two new buttons** (GitHub #33). "Don't show again" stops it for that folder, until the folder changes again. "Remove these from the library" takes out the videos the library still had there, while the folder stays empty. If they ever come back, Skrin finds them again, with what you watched.

## [0.22.0] — 2026-11-25

### New

- **Chapter marks on the seek bar.** Where a file has chapters, a small mark shows where each one starts, and the chapter's name shows above the bar while you seek: by keys or remote, by dragging, or with the mouse over the bar. Files without chapters look as before.
- **A file that is not there any more: Skrin looks for it first.** Play on a library file that has gone looks in your library folders for the same file (same name and size). Found once: "It moved to … — use it?", and it plays from there with what you watched, the resume point, the match and your track choices kept. Not found: **Find it…**, **Remove from library** or Cancel. A drive or share that cannot be reached is said as such, with no Remove. Nothing is written to your media folders.
- **Identify / Edit metadata** is the new name for "Files and title" on a title's page, and choosing the poster is now inside it (**Choose the poster…**) instead of a separate Poster button.
- **Media info** on a title's page: the file's facts (picture, sound, subtitles) sit together under one heading, and a film's File details fold-out comes straight after them.
- **The Library page** keeps Playlists and Add a folder as a small row on top, and each Videos folder tile shows four pictures from inside the folder (GitHub #31).
- **A big Videos folder fills in the pictures on screen first**, then the ones just below, then the rest, which go on in the background after you leave (GitHub #28). Scrolling re-orders them; nothing is made while a film plays.
- **In TV mode, a double click on the picture (or F) says "Full screen in TV mode"** for a moment instead of doing nothing: TV mode is always full screen.

- **Dolby Vision's second layer is said plainly.** On films with a profile 7 enhancement layer the details panel says whether it was merged into the picture or only the base layer is shown, and why. It used to say "base layer only" even where the layer was merged.
- **The film's own light levels** for Dolby Vision and HDR10+ films, read from the file and shown in the stats panel: the grade, scene brightness, the light levels it was graded to, and whether that data fed the tone mapping. A file labelled Dolby Vision with no data in its frames says so. Scanning a library reads this once per file (about a second each).
- **Copy facts**, on the stats panel and in Settings → Your equipment: what your screens and receiver told Skrin, every mpv option Skrin set and the stats rows, as plain text for a post. Device names, ids, serial numbers, file paths and titles are left out.
- **Why lines** under the stats panel's rows: why this audio and subtitle track, why this tone mapping, what made Skrin step down.
- **Correct a fact** under each device in Settings → Your equipment: the receiver's PCM channels and which formats it takes, per device (an earlier global value moves to the device the sound goes to), and the screen's peak brightness as steps in words. Copy facts and the checks say "corrected by you".

### Changed

- **A file labelled Dolby Vision with no Dolby Vision data in its frames** no longer gets a Dolby Vision badge or a place in the Dolby Vision collection and filters; its badges say what its picture is (HDR10, or nothing for an SDR picture). Files not yet read keep their badge.
- **Newer video engine:** libmpv is now mpv 0.42.0 with libplacebo 7.387 (was 0.41 / 7.360). HDR10, HDR10+ and SDR pictures are unchanged. On Linux the packages use the system's libmpv.
- **When the graphics card cannot keep up on a Dolby Vision film with an enhancement layer, turning that layer off is the first thing Skrin steps down**, before anything else; the panel says so. Levels remembered from before count one step higher.

### Fixed

- **Up next can be stopped** (GitHub #29): Cancel stops the countdown, pausing holds it, going back takes it down, and OK plays the next one now.
- **Back to a big Videos folder keeps your place** (GitHub #30), also when the mouse moves while the folder is read again.
- **A trailer's full-screen button works**, and Back leaves full screen first.
- **With the mouse resting over a grid, arrow keys no longer leave two cards enlarged.** The card under the pointer stops being drawn as chosen once a key is pressed, until the mouse really moves.
- **A studio logo that showed as a blank white block** (a photo or shaded picture rather than lettering) now shows the studio's name.
- The Sound check could say a fold-down you had chosen was the device's limit.

## [0.21.1] — 2026-11-22

### New

- **The version is shown under the list in Settings**, on every page there (GitHub #27); it was only under Advanced → Updates. Searching Settings for "version" or "about" finds it.
- **Change a library folder between Movies and TV** (Settings → Library, GitHub #26). **Make it TV** / **Make it Movies** sits beside Remove. The folder's files are read again under the new type straight away; what you watched, resume points and anything you matched or placed by hand stay as they are. Mouse, keyboard and remote.

### Changed

- **Left and Right go on seeking while the film is paused** (GitHub #25). Pausing with Space, OK or a remote's pause key no longer moves onto the controls, so the arrows mean the same thing playing or paused, as in other players. Up or Down still brings the controls up with the ring on them, and OK plays again, even with Skip intro showing.
- **Resolution → Auto never goes past the screen's own resolution** (GitHub #21). On Windows, a graphics driver can offer larger "virtual" resolutions (NVIDIA DSR, AMD VSR) that it draws big and shrinks to fit; Auto could switch to one for a 4K film, blacking out the screen for a picture with nothing more in it. It now stops at the resolution Windows recommends for the screen. Where the system does not say, nothing changes.

### Fixed

- A renamed or moved file that had not been matched yet kept what was read from its old name; it is now read again from the new one, as matched files already were. (The rule for "a person decided this" left such files out by accident.)

## [0.21.0] — 2026-11-22

### New

- **Send Skrin's lookups through a proxy** (Settings → Privacy, off by default; asked for in Discussion #9). Give an HTTP(S) or SOCKS5 address and every lookup Skrin makes (TMDB, TVmaze, IMDb, OMDb, OpenSubtitles, SIMKL, Trakt, the update check, your own server) and every picture from the internet goes through it. If the proxy cannot be reached the lookup fails and says so; it never goes straight out instead. **Check** tries the address. Two things do not go through it, and the page says so: the YouTube trailer (it plays from YouTube itself) and winget's install of ffmpeg.
- **Keep everything on this computer** (asked for in Discussion #9). A quiet
  line on the first run, or a switch at the top of Settings → Privacy: Skrin
  then looks nothing up online. Names are matched on this computer against
  the list of films and shows IMDb publishes for everyone (about 240 MB to
  download, 76 MB kept, again once a month); nothing about your library is
  sent. Every other service stops, the check for new versions too; Trailer
  (from YouTube), Find subtitles online, Install ffmpeg and More like this are
  not shown, and pictures already on this device are shown, no new ones
  fetched. IMDb's list and IMDb's ratings each have their own switch; with
  both off nothing is downloaded at all and names come from the files.
  "Remove pictures and details fetched online" (asks first) clears what came
  from the internet before. SIMKL and Trakt are disconnected first. Switching
  it off moves every title to TMDB by its IMDb number in one run, with its
  pictures and details. Mouse, keyboard and remote; Settings search finds it.
- **Seek previews on Android.** The picture above the seek bar where a held
  or tapped Left/Right, a drag or the mouse points, as on a computer, filled
  in while watching (never while the film drops frames; a film on a network
  share gets the live picture only, so its bandwidth stays the film's). Made
  with a software decoder, never the one the film plays on, and HDR films get
  ordinary colours rather than washed-out ones. A box has little room, so they
  are kept in up to a tenth of its free space (256 MB at most): the pictures of
  the films watched longest ago go first. Settings → Advanced → Seek previews
  says the space and deletes them. A file no software decoder on the device
  takes gets no pictures, and plays as before.

### Fixed

- **Full screen no longer pauses the film when the screen already fits it.** Pressing F (or double clicking) used to pause the film for a moment every time, even when the screen did not need to change mode; it now pauses only when the screen is really about to be switched.
- **Double click for full screen no longer pauses the film for a moment** (GitHub #24). A click on the picture now waits a quarter of a second for a second click before pausing; a double click only switches full screen.

## [0.20.0] — 2026-11-21

### New

- **Fix subtitle timing automatically** (Windows and Linux). In the subtitle
  menu, beside Earlier / Later: Skrin reads a few short stretches of the film
  and compares when the subtitle shows its lines with when people speak (or
  with a subtitle built into the film), then moves the subtitle and says what
  it did — "Subtitles 2.5 s earlier — 7 of 8 checks agree", with **Undo**. A
  subtitle made for a 25 fps release that drifts further off towards the end
  is slowed to match too. When the checks do not agree, nothing moves and it
  says so. Remembered for that file, like Earlier / Later. After a subtitle is
  downloaded from OpenSubtitles (one not made for this exact file), the same
  check runs quietly and only *offers* a fix when they are clearly off. Works
  on subtitle files (SRT, ASS, VTT); the file itself is never changed, and
  nothing leaves the computer. Mouse, keyboard and remote.
- **Trailers play inside Skrin on Linux too.** YouTube's embedded player refused Skrin's own page there ("Error 153"), so the trailer always opened in the browser. Skrin now serves one small page on this computer only (`127.0.0.1`) that holds YouTube's official player, and the same trailer window shows it, with the same keys and mouse as on Windows. Any error from YouTube still opens the browser. Nothing new leaves the computer.
- **Film and show pages, the later items.** *More like this*: TMDB's
  recommendations that are in your library, in TMDB's order — and nothing at
  all when none are. *Extras*: what is kept beside the files, the way Plex,
  Jellyfin and Kodi keep them (`Extras`, `Featurettes`, `Behind The
  Scenes`, `Deleted Scenes`, `Interviews`, `Scenes`, `Shorts`, `Other`
  folders, or `name-featurette.mkv`, `-behindthescenes`, `-deleted`,
  `-interview` files), played like a trailer; Skrin only reads them. A show's
  page shows the poster of the season on screen. The **age rating** is now the
  one for your own country (Windows' region setting, Linux's locale
  territory, Android's language region), and none
  when TMDB has none for it, instead of always the US one. **Theme music**,
  off by default (Settings → Playback): a `theme.mp3` (or `theme-music/`,
  `backdrops/theme.mp3`) in a show's or film's folder plays softly while its
  page is open. Nothing is downloaded. Titles are fetched from TMDB once more
  to bring the new fields, one at a time as before.

- **Seek previews** on Windows and Linux: the seek bar shows a small picture
  of where it points — the mouse over the bar, a drag, or Left/Right held on
  a keyboard or a remote. Skrin makes the pictures while you watch, one for
  every ten seconds of the film, quietly in the background and never while
  the film drops frames; one you point at before it is made comes in a
  fraction of a second. HDR films get proper SDR pictures, not washed-out
  ones. They take about 10 KB each, stay on this computer (never beside your
  videos) and go when the file leaves the library; Settings → Advanced →
  Seek previews shows the space and deletes them. Android is to follow.

## [0.19.0] — 2026-11-20

### New

- **Make previews for the whole library** (Windows and Linux; Settings →
  Advanced → Seek previews, off by default). Skrin makes the seek-bar pictures
  of every film and episode in the background, one file at a time, so they are
  there before you watch. It stops for any film you play and carries on when it
  ends, rests between pictures so the computer is never busy with it (one
  decoding thread, longer rests, on a computer with two cores or fewer), picks
  up where it stopped after a restart, shows "n of N files" and the space used,
  and Off stops it. A share that does not answer is left for the next start.
  The pictures are the same as watching makes, kept the same way.
- **The volume goes to 200%**, as VLC's does, on Windows and Linux (#22, thanks
  to Rengoku30). Above 100% the sound is made louder and held just below full
  scale, so it never clips, with volume levelling on or off. Turning it up
  or down with keys, the mouse wheel or a remote stops at 100% for a moment
  before going on, and a click on the bar near 100% lands on 100%. Android
  stays at 100%; sound sent untouched to a receiver is the receiver's to
  turn up.

- **Film and show details in your language** (#18, #19, thanks to IanBesky
  and tomcik78): Settings → Language
  & subtitles → Film and show details. Titles, descriptions and episode names
  come from TMDB in the language you choose, and where TMDB has no
  translation the English is shown instead of nothing. Posters lettered in
  that language are preferred. Titles already in your library are fetched
  again in the background; search still finds them by their English names.
  English stays the default, and menus stay in English. On Android too.

### Changed

- **When Skrin switches the screen to the film's refresh rate or HDR**, the
  notice now says the screen may go black for a moment, which is the screen
  changing mode, not a fault (#21, thanks to SynapseScribe).

### Fixed

- **The volume bar could be covered by Skip intro**, so a click near 100%
  skipped the intro instead.

- **Resuming on Linux systems with an older mpv** (0.37, as on Linux Mint and
  Ubuntu 24.04): a film watched part-way failed with "loadfile: invalid
  parameter" and only played from the beginning. Skrin now uses the form of
  the command that the installed mpv takes (#23, thanks to gingitsune182).

## [0.18.0] — 2026-11-15

### New

- **Update with one press.** When a newer Skrin is out, Settings → Advanced
  offers "Update to Skrin X". It downloads the new version from the GitHub
  release, checks it against the release's checksum and opens the system's own
  installer, which asks before anything changes: the setup on Windows (Skrin
  closes so it can be replaced), the .deb or .rpm on Linux (asks for your
  password, then "Restart Skrin"), the APK on Android (allow Skrin to install
  apps the first time). Nothing is downloaded until you press it, and nothing
  updates by itself. A copy that cannot update itself this way (the Windows
  ZIP, the Linux folder download) keeps the download page.
- **The seek bar shows how much of the film is loaded** ahead of the play
  head, lighter than the part already played: mostly seen on a network share,
  where it shows how far a seek can go without waiting.

### Changed

- **Skrin's own colours**: the orange of the icon replaces Kinema's red
  throughout the app, and the icon and a white "Skrin" sit at the top left.

## [0.17.0] — 2026-11-14

**Kinema is now Skrin Media Player.** Only the name and the icon change. Your
library, settings, watch history and sign-ins stay as they are, and so does an
installed Android copy, which updates in place. Older entries below keep the
name the app had then.

### Changed

- **The name is Skrin** ("Skrin Media Player"), with a new icon: a sleeve with a
  disc half out of it. "Skrin" is Norwegian and Swedish for a small keepsake box.
- **Installing Skrin over Kinema** on Windows (installer or winget) removes
  Kinema's program files, Start-menu and desktop shortcuts and its Apps entry
  first, then installs Skrin in its own folder. The library and settings are
  kept, and "Open with" moves to Skrin by itself at its first start.
- **On Linux** the `skrin` package replaces `kinema`: `sudo apt install
  ./skrin-linux-amd64.deb` removes Kinema by itself; on Fedora use
  `sudo dnf swap kinema ./skrin-linux-x86_64.rpm` (a plain `dnf install` would
  put Skrin beside Kinema). The program is `/usr/bin/skrin`. A copy of the folder download added to the
  app menu is renamed in the menu at its first start.
- **Download names** are `skrin-…` (`skrin-windows-x64-setup.exe`,
  `skrin-linux-amd64.deb`, `skrin-android.apk` and so on), the program is
  `skrin.exe`, and the project lives at
  [github.com/basswaves/skrin](https://github.com/basswaves/skrin). Older
  copies still find updates there: GitHub forwards the old address.

## [0.16.0] — 2026-11-14

An outside review of the whole program led to most of this release: what
Kinema says when something goes wrong now says what is true, secrets are kept
safer, and the installers and the release itself are stricter.

### Security

- **Library safety copies no longer hold your sign-ins or keys.** SIMKL and
  Trakt sign-ins, your TMDB and OMDb keys and your OpenSubtitles password are
  left out of the copies Kinema makes of the library, and a copy that cannot be
  cleaned is deleted. Restoring a copy means signing in again.
- **Sign-ins and keys are sealed.** On Windows and Android the same nine
  settings are now stored sealed by the system, and old plain values are sealed
  the first time they are read. On Linux, which has no such store here, the
  Kinema folder and the library are readable only by you.
- **Android no longer lets the system back up Kinema's data.**
- **A file that only points to an address** (a playlist or script named
  `.mkv`) is no longer followed, so a downloaded file cannot make the player
  contact an address of its own choosing.
- **Page lookups give up after 30 seconds** and a service's "wait a long time"
  answer fails plainly, so one stuck answer no longer stops every later lookup
  until you restart. A damaged `.nfo` file with huge contents no longer slows
  a scan, and an `.nfo` over 1 MB is left unread.

### Added

- **TMDB's credit in its own words**, with its logo, in Settings, the README
  and the site.
- **Every package carries the licence and notice**: the ZIP, the installer, the
  `.deb` and the `.rpm`.
- **Android: a film whose sound this device cannot play says so** and plays on
  without it, instead of silence with no explanation. Sound in LPCM and some
  AAC/MPEG inside `.m2ts` files now plays.
- **Linux: when the system cannot decode a film's picture or sound** (for
  example HEVC on a Fedora without the full codecs), the player says so rather
  than showing nothing.

### Changed

- **Step down only counts what the graphics card caused.** A film faster than
  the screen, or dropped frames from the decoder or from software decoding, no
  longer lower later films for good. A step that did not help is put back, and
  one level comes back after three clean films.
- **A first scan with no internet blames the connection**, not your file
  names. An answer from a service that Kinema cannot read is said plainly, and
  never wipes a stored Rotten Tomatoes score.
- **Two files that differ only by a country** (`A Show (US)` and `A Show (UK)`)
  are kept as two rows in Needs attention.
- **A tie between near names** is no longer settled by popularity unless the
  winner's name is the file's name: a short film is no longer linked to a
  longer title that only looks like it.
- **Big libraries open faster.** A library of five thousand titles took ten seconds
  or more to show Home; now about a second, even on a slow PC.
- **Posters and backdrops are drawn from a screen-sized copy**, never the
  original, so a huge picture beside a film cannot fill a small computer's
  memory. Episode pictures are fetched only for episodes you have a file for.
- **Text on a TV is never smaller than 12 px**, and the Light look keeps the
  top bar readable over posters. On a very large window the text keeps growing.
  Home's big title stops at three lines, and buttons use Kinema's own font.
- **A mouse's side Back button and Alt+Left go back**, like Escape. After the
  mouse wheel has moved the page, the next arrow key starts from what is on
  screen.
- **Windows: running the setup again over an installed Kinema updates it in
  place**, keeping shortcuts and default-player choices. Uninstalling now also
  clears the built-in browser's cache. The folder dialog says whether it wants
  the movies or the TV folder.
- **Android: the folder browser notices a permission you gave** when you come
  back to the app, and says which films "All files access" adds.
- **Settings: the chosen section stays in view** in a small window.
- **Setup pages say what is true**: the intros page says Kinema's own finding
  needs ffmpeg when none is installed, and the sound question shows what the
  connected output takes untouched.
- **What leaves your computer** lists the host a subtitle is downloaded from.
- **Move to a new computer** carries the subtitle size and box for any screen.

### Fixed

- **When the screen cannot switch to a video's rate, the details panel says
  so**: what Kinema asked for, that it was refused or another rate kept, how
  many frames are left out, and what usually stands in the way (the TV input's
  deep colour setting, the receiver's 4K signal setting, the cable). It also
  says when the graphics driver lowered the link's colour format to fit a rate.
  Before, only app.log said it. When Windows' older call refuses a mode, Kinema
  now also asks as Windows' own display settings do.
- **When Windows blocks sending sound untouched**, the details panel says so
  instead of calling the decoded sound fine, and Settings gives the right way
  to the "exclusive control" setting in Windows 11.
- **A drive that stops answering no longer freezes the window.** Kinema says
  "The drive this film is on is not answering" after 20 seconds, keys keep
  working, and a second start no longer hangs behind it. Quitting no longer
  waits long on such a drive.
- **When progress cannot be saved, Kinema says so** (disk full, folder not
  writable), keeps trying, and says when it works again. A library that is
  read-only or cannot be opened gets one start-up message and nothing behind it.
- **A damaged, empty or unreadable file is called that**, not "may have been
  moved or deleted". The same on Android, where Media3's code names no longer
  show. A file Kinema is not allowed to read says so.
- **A file with no picture** starts at once instead of waiting 15 seconds.
- **Anything saved while the clock ran a year ahead is set back to now**, so it
  stops sitting first in Continue watching and the TMDB refresh comes on time.
- **A FAT drive's files are not read again** when the clock moves an hour for
  summer or winter.
- **Linux: a file whose name is not valid text** is listed under "could not
  read" with what to do, instead of being added and then not playing.
- **Needs attention: searching no longer moves the ring to Ignore these**, so a
  second OK cannot ignore files without asking.
- **Badges and panels say only what is known.** No "UHD" for a file below 4K,
  no Auro-3D from a name when the sound cannot hold it, "Dialogue lifted" only
  when it was, "mono" for mono, no "SDR" tick or "0 Hz" before mpv has
  answered, no "press f for full screen" where it is already, no faster-mode
  hint for a screen that lacks one. Home's "could not be identified" count
  leaves out matches that are only worth a second look.
- **Version choice:** a tiny sample is never taken over the real picture beside
  it.
- **Your equipment** no longer lists one sound device twice.
- **High contrast: the chosen season's name** is readable again.
- **Android: Frame timing** is no longer offered, as it does nothing there.
- **Installers and packages:** removing the rpm leaves no empty Kinema folders.
  The README now says the Windows setup needs the internet once (for WebView2),
  and its Fedora line skips optional extras.
- **How releases are built (for contributors):** a release stops if its
  version number does not match the program's, the tools it downloads while
  building are checked against known checksums, and the Linux `.rpm` package is
  installed and started on a clean Fedora test system before anything is
  published.

## [0.15.3] — 2026-11-12

### Added

- **Files and title** (#14). On a film's or show's page, choose which season
  and numbers its files belong to, make one folder its own title, or unlink one
  folder and decide later. Nothing on disk is renamed or moved.

### Changed

- **Skip intro shows up when the intro does.** For an intro that starts early it
  is there from the first second; for one that starts later (after a recap or a
  long cold open) it appears about eight seconds before. After ten seconds it
  shrinks to a small mark so it does not sit on the picture, and grows again on
  any key, touch or mouse move.
- **A renamed or moved file keeps what you decided.** Rename a file or a folder,
  or move it between library folders, and the next scan finds it again with its
  match, season and numbers, resume point and everything else you set by hand.
  Two files of exactly the same size and date are still not guessed apart.
- **A library folder that moved to another drive letter or share keeps its
  rows.** In Settings, a folder that cannot be found has an `It moved…` button;
  point it at the new place and it asks first.
- **A big library keeps only what is on screen.** Movies, See all and the
  other full grids draw the rows you see and a few around them, not every
  title at once, so a thousand films browse as lightly as a few hundred and
  hold far fewer pictures in memory. Nothing looks different, and a mouse
  wheel or the scroll bar moves the page as far as before.
- **Linux: the page is drawn by the graphics card**, and falls back by itself
  if pictures stop showing.

### Fixed

- **A full-screen window keeps its size when the screen changes mode.** After
  Kinema switched a TV up to 4K or another refresh rate, the window could stay
  at the old size.
- **Putting the screen back no longer fails for ever** when the TV no longer
  offers the mode that was saved.
- **Intro scanning waits for a file that is still being copied** instead of
  reading half of it.
- **Linux: arrow keys and the mouse wheel over a big page of posters are
  quick again.** Moving the ring or the pointer to another poster made the
  page redraw every poster on it; on a two-core PC with a thousand films a
  key press took about a quarter of a second. Now only what changed is drawn.
- **Linux: the mouse reaches the player's controls** in every film again.
- **A poster far larger than the screen** is no longer drawn at full size in a
  grid, which could take a small PC's memory.

## [0.15.2] — 2026-11-08

### Changed

- **When Kinema cannot tell two films or shows of one name apart, it asks.**
  With no year in the file (`Dune.mkv`, `Doctor Who`) they now go to Needs
  attention instead of to the better-known one, so a few more files may land
  there after this update. Files already in Needs attention are looked at again
  once; your own matches and ignores are never changed.
- **Worth a look.** Once after this update, Kinema reads the names of what it
  matched by itself again and lists the matches the new rules doubt in Needs
  attention, with the reason. Nothing changes until you choose.
- **Android: a scan waits while Kinema is off the screen** and goes on when you
  come back, saying so. Behind another app it used to keep a processor core busy.
- **Android: the first scan keeps the screen on** until it ends.
- **Android: a dark box behind subtitles**, as on a computer, and a resumed film
  shows a picture sooner.

### Fixed

- **Hyphenated titles** (`Spider-Man.2002.mkv`) were read as the part after the
  hyphen.
- **The search box no longer sits on a black band** the width of the window that
  hid the results scrolling under it. Only the box itself stays put.
- **Sequels kept in the first film's folder** were all linked to the first film.
- Titles in other alphabets, titles that are numbers (`1917`, `300`, `24`),
  season folders in other languages and `Specials`, two shows of one name with
  different years, and shows named by date are read right.
- `Shorts`, `Other` and `Extras` directly under a library folder are scanned.
- **A film swapped for a better copy keeps its watched tick.**
- **A library that will not open offers its safety copy** and puts it back. On
  Linux, messages before the window opens never appeared; they do now.
- **A restore that cannot finish leaves the library as it was.**
- **Part of a folder going away is said**, and a folder that cannot be read
  hides nothing.
- **Android: a plain message on a too old Android System WebView** instead of a
  black screen.

## [0.15.1] — 2026-11-07

### Fixed

- **Linux: hovering a button lost the page** (#17). The Linux window is now
  opaque, so the page stays, and the film still shows behind the player's
  controls.
- **Back to a title far down Home went to the top** (#16) when the rows arrived
  late. It now keeps your place.
- **The card under the mouse looked like all the others** (#15). It stands out
  now, in the Light look too. While you use the mouse the ring no longer sits on
  another control, and the next key brings it back from where the keys were.
- **Levelling's steps in the player panel were cut short** to "O…", "Al…". They
  are read whole.
- **Jellyfin import refused by newer servers.** The key now goes in both forms
  Jellyfin knows, and "not accepted" and "not allowed" are said apart. Tested
  against a stand-in server, not a real Jellyfin.
- **The search box scrolled away** with the results. It stays under the top bar.

### Changed

- **If the page's process ends, Kinema brings it back.** It used to look frozen.
  It says what happened, and a film mpv is playing goes on from the same place.
  On Android the film ends with the page.
- **After a film Kinema gives its memory back**: 30 seconds after you leave the
  player, mpv is ended and started again for the next film. A 4K film left about
  1 GB behind; now it does not. The next film can open about half a second later.
- **Grids show small copies of posters**, made the first time a card is near the
  screen and kept in Kinema's own artwork folder. Your pictures are not touched.
  Very large pictures beside your files no longer use up the memory.

## [0.15.0] — 2026-11-01

### Added

- **Moving works the same everywhere.** Kinema now has its own way of moving
  around: the remote's arrows, the keyboard and the mouse all take you to
  the same place on every screen — Home and its shelves, the grids, title,
  show and actor pages, Settings, first run, Needs attention, playlists,
  search, every dialog and the player's controls and panels. The ring never
  covers text, scrolling is one smooth glide that keeps the ring a third of
  the way down, a held key keeps up, a page you go back to is where you left
  it, and arrows inside a dialog no longer scroll the page behind it.
- **Matching finds more.** Names with IDs in them, other names for the same
  film, files in parts and near-ties are read better. A wrong match is still
  worse than none: what is not sure still goes to Needs attention. On a
  title's page, **Wrong title?** fixes a match right there. A picture named
  like the film beside it is its poster, and a title with no picture gets a
  drawn poster instead of a grey card.
- **Subtitles.** Tracks end on their format and a separate file says its
  language; timing can be moved earlier or later by hand and is kept for the
  file; a fetched subtitle is read before the panel describes it; picture
  subtitles say no box goes behind them.
- **Android: films keep their shape**, with bars around them instead of
  being stretched.

- **Trailers play in Kinema.** A title with no trailer file beside it plays
  its YouTube trailer in an overlay on Windows — YouTube's own player, ads
  and all — with OK to pause, the arrows to skip ten seconds and Back to
  close; the mouse has YouTube's controls, Open on YouTube and Close. On
  Android the trailer goes to the YouTube app. On Linux, and whenever YouTube
  will not play a trailer there, it opens in the browser as before. A trailer
  file still plays first. Settings → Privacy says what YouTube gets.
- **Move to a new computer** (Settings → Advanced): one file with what a
  scan cannot find again — watch history and resume points, matches and
  "not a film" decisions made by hand, playlists, My list, chosen versions
  and posters, and the settings that describe you. No sign-in, key or
  password goes in it, nor this computer's screens, sound devices or paths.
  Taking it in never un-watches and keeps a newer resume point; it sends
  nothing to SIMKL or Trakt — sign in again, and nothing goes twice. A match
  made by hand waits for its file until a scan finds it.
- **Bring in what you watched elsewhere** (Settings → Keep track of what I
  watch): Kodi's database (found by itself when Kodi is installed), your
  own Jellyfin, Emby or Plex server (read once; the key is not kept), or a
  Trakt export file. Watched films and episodes and resume points are
  matched by IMDb or TMDB number only — anything else is listed and left
  alone. Nothing here is un-watched, and an older resume point never
  replaces a newer one. What becomes watched goes to SIMKL or Trakt once, as
  your history did when you connected; Trakt is asked what it has first.
- **More on a title's page.** "Ends at 22:47" beside the runtime (from where
  Play would resume); who directed and wrote a film, or created a show;
  whether a show has ended or when its next season or episode airs; the
  other films of a collection you have, in order, with **Play the series**
  from the first one not watched; and **File details** — name, folder,
  size, container, bitrate, audio and subtitle languages, selectable to
  copy. All from TMDB's own answer and the file: a title matched elsewhere
  simply has fewer lines. A running show is looked up again once its next
  episode has aired, so new episodes appear.
- **Actor pages.** The cast on a title's page can be chosen now (mouse,
  keyboard or remote): their picture, a short biography and every film and
  show of yours they are in — by TMDB's id for that person, never by name —
  and on a desktop a link to their IMDb page. TMDB is asked about a person
  only when their page opens, and again a month later at most.
- **Choose a title's poster.** **Poster** on a title's page lists TMDB's
  posters for it and the picture beside its file; the one you pick is shown
  everywhere and kept when the title's details are fetched again, the
  six-month refresh included. Nothing is written beside your files.
- **Smart collections.** Home shows Dolby Vision, Dolby Atmos, DTS:X, HDR10+
  and 4K shelves when the library has titles for them — read from the files
  themselves, never their names, so a shelf never claims what a file lacks. A
  show counts only when every episode has it. Make your own from Movies or TV
  shows → **New collection**: picture and sound, films or shows, unwatched,
  rating, decade, genre; it becomes a shelf on Home that keeps itself up to
  date.
- **A menu on cards**: Play or Resume, Mark watched, My list, Add to playlist,
  Open page and (desktop, films) Show the file in its folder. Right-click a
  card or press its **⋯**; from the keyboard the Menu key (or Shift+F10); on a
  remote, hold OK.
- **Mark a whole show watched in one press** (or not watched again), beside
  My list on a show's page. SIMKL and Trakt are told as one batch.
- **A grid's order can be flipped.** Pressing the order already chosen
  reverses it, with an arrow beside the name (↓ / ↑); remembered per grid.
- **Back stays in view on a title's page** while the episodes scroll, and
  never covers the one the ring is on.

- **Volume levelling and a dialogue lift** (desktop). Levelling brings quiet
  scenes up and loud ones down, in three steps; the dialogue lift raises the
  centre channel of a surround track, where the speech is, and lowers the
  others by as much. A default in Settings → Picture & sound, changed per title
  in the player's Audio & subtitles panel, and shown in the details panel
  (`I`). Only on sound Kinema decodes: a track sent to the receiver untouched
  is never changed, and the panel says so.
- **Accessibility settings.** Audio description (Settings → Language &
  subtitles): where a file has a described track in the language you watch
  in — marked by the file or named so — it is chosen; off, it is left out
  even where a file opens with it. Subtitles for the deaf and hard of
  hearing first, where a file has both kinds. **High contrast** (Settings →
  Playback): quiet text at full strength, the player's panels on solid black,
  a thicker outline round what is highlighted. Audio tracks now say "Audio
  description" in the player's panel.
- **Still watching?** After three episodes in a row that played on by
  themselves, with no key, mouse or remote pressed, Kinema asks before
  starting the next one. The one that finished counts as watched; the next is
  left alone. Settings → Playback turns it off.
- **Start time in the details panel** (`I`): how long the file took from being
  opened to its first picture, as the player measured it — "not measured"
  where it could not, never a guess. Also in the log.
- **Waiting for data is said** (desktop): when a film stops because the
  share, stream or drive cannot keep up, a note says what it is waiting for
  and how far the refill is. A start or a seek never shows it.

### Fixed

- **First run no longer loops back to Welcome** when a folder's files go
  unnamed; the ring ends on Review them when the count arrives late, and
  **Bring it in** is always reachable.
- **A file kept unmatched** no longer stops pictures from being measured,
  and a background step that fails says so in plain words.
- **Posters in the light look** (Auto on a weaker device, or chosen in
  Settings). Since 0.14.0 the cards' posters, Continue Watching's pictures, a
  title page's poster and the Skip button shrank to a sliver there. Closing a
  card's menu opened by mouse no longer scrolls the page.
- **Updating Kinema on Windows by running the new setup keeps your taskbar
  pin, shortcuts and "offer as a video player" setting.** The setup used to
  offer "uninstall before installing" first, which removed them. A newer setup
  now updates in place; Uninstall still removes everything.
- **Moving a show from a fallback source to TMDB no longer leaves two watch
  history rows for one episode** (the newest stays).

### Changed

- Back from a title returns to the same place in the grid: the card and how
  far the page was scrolled.
- The developer tools' library table scrolls sideways in a narrow window
  instead of being cut off.
- A show's chosen version now carries to the next and previous episode
  (buttons, `n`/`p`, Up next); before, those took whichever file of the
  episode the library listed first.

- A few small grey labels (counts, notes in the player's panels and the
  details panel) are a little brighter, to meet the WCAG contrast minimum.

## [0.14.0] — 2026-10-25

Subtitles you can read and two languages at once, several files of one film
as versions you can choose, My list and Play something, pictures already in
your folders, a sound delay for each sound device, a chapter list, shuffle and
repeat for playlists, plain words in scanning and Needs attention, and clearer
help for network shares.

### Added

- **Pictures already in your library are used.** A poster.jpg, folder.jpg,
  cover.jpg, fanart.jpg, backdrop.jpg or background.jpg beside a film, or
  `<file name>-poster.jpg` / `-fanart.jpg` (also .png, .webp), and the same in
  a show's folder (above its season folders), as Kodi, Jellyfin and
  tinyMediaManager leave them. They win over TMDB's, which are fetched only
  for what is missing. They are found after each scan, so adding or removing
  one shows at the next scan. Read only, never written. Works on network
  shares too.
- **A title kept without a match** ("Add without a match") now gets a picture
  taken from its file when there is none beside it (desktop; Android shows its
  name as before).
- **Subtitle size, and a dark box behind them.** Four sizes (Small, Normal,
  Large, Larger) and an optional dark box, for people who sit far from the
  screen, see less well, or lose white text on a bright picture. Kept per
  screen, so a desk monitor and a TV can differ. In Settings → Language and
  subtitles and in the player's Audio & subtitles panel ("Reading them"), by
  mouse, keyboard and remote. Applied as each file starts, so forced
  subtitles and OpenSubtitles files follow too. Picture subtitles (Blu-ray,
  DVD) only scale; styled subtitles keep their look, scaled. Desktop only;
  Android says so in Settings, since Media3 draws its own captions.
- **A second subtitle language, at the top.** Choose it in the player's Audio
  & subtitles panel ("Second subtitles, at the top"). Text subtitles only,
  never the same track as the first. Remembered per title, and per Videos
  folder; None clears it. Desktop only (Media3 shows one text track).
- **A sound delay for each sound device.** In 10 ms steps, for receivers or
  TVs that put the sound out of step with the lips. In the player's Audio &
  subtitles panel (-10 / +10 / 0, works with a remote), with Ctrl + / Ctrl - /
  Ctrl 0 on a keyboard, and in Settings → Picture & sound beside the sound
  device. Kept per device, put on as each file starts, and shown in Playback
  details. Computers only for now.
- **A chapter list in the player.** A Chapters button appears when the file has
  chapters; it opens on the chapter playing, and OK jumps to another. Remote,
  keyboard and mouse.
- **Shuffle and repeat on a playlist's page**, kept for each playlist. Shuffle
  plays every item once before any plays again; Previous goes back the way it
  came; repeat starts again from the top (or with a new shuffled round).
- **My list.** One list for anything to keep handy, to watch later or loved.
  "+ My list" sits beside Play on a film's or a show's page; L on a
  highlighted card or page puts it on or takes it off (a small red ribbon on
  the card). Home has a "My list" rail, newest first, hidden while empty. Kept
  on this computer only and never sent to SIMKL or Trakt. It survives
  matching again (a key added, a folder moved).
- **Play something.** A button in Home's top row (and S) picks something to
  watch: a film you have not seen, or the next episode of a show you are in
  the middle of. On a genre, a collection or the Movies / TV shows shelf it
  picks from what that page shows. It shows the pick (poster, name, one line
  why) with Play, Another and Not now before anything plays. Never something
  in Needs attention or a Videos clip, and not the last few picks again. Only
  when nothing fits does it take anything not yet watched (a show not started
  begins at episode 1).
- **Fallback matches move up to TMDB, all of them.** Kinema uses Wikidata and
  OMDb (films) or TVmaze (shows) only when no TMDB key works. Once one does,
  each scan moves up to 40 of those titles to TMDB, by the TMDB id held; else
  by the IMDb id; else (shows) by the TheTVDB id TVmaze holds; else by a TMDB
  search under the usual rules. A title matched by hand or by an NFO's id moves
  only by an id, never by search. With no confident answer it stays as it is
  (never sent to Needs attention) and is asked again a month later. Files,
  resume points, playlists, track choices and local pictures stay; watch
  history and My list follow. The last scan line in Settings says "12 films
  and 2 shows got pictures from TMDB". Before, only Wikidata films that named
  their TMDB id moved.
- **Videos: badges for the focused video.** The video you highlight or hover
  shows its picture and sound badges at the foot of a Videos page, from the
  file's own facts, as on a film's page.
- **A Videos folder with only its own videos** (no sub-folders) now has the
  Play all and + Playlist row, so even a single video can be added to a
  playlist from the page, not only from the player.
- **Several files of one film or episode are one title with versions.** A
  "Version · 4K UHD · HDR10" button sits beside Play when the film (or the
  episode Play means) is in more than one file. It opens a list naming each
  file in plain words: resolution, HDR (Dolby Vision, HDR10+, HDR10, HLG),
  edition, then size, e.g. "4K UHD · HDR10 · Director's Cut · 58 GB". Where two
  would read the same, the video codec, then the source, then the file's own
  name are added. Works by mouse, keyboard and remote. Episode rows on a show
  page play the same way.
- **Play picks the version for you.** The one you chose last time for that
  title. The first time, the one that fits the screen the picture is on: one
  it can show whole, then HDR where the screen shows HDR, then the most
  pixels, then the bigger file. An edition is never preferred by itself. Where
  the screen is not known (Android, or the query fails) it is the biggest
  picture, as before.
- **Your choice is remembered per title**, by the provider's ids, so it
  survives matching again. A show's choice carries over to other episodes by
  its words: picking "720p" once means the 720p copy of the next episode,
  where there is one. Resume points and watched marks are shared between
  versions, as they already were.
- **Settings → Library: "Here more than once".** How many films and episodes
  are in more than one file, with a list of each version and the total size.
  Kinema never deletes a file.

### Changed

- **The library is upgraded on first start** (schema 27 to 33, for pictures
  found beside files, the second subtitle language, playlist shuffle and
  repeat, My list, fallback matches and versions). A safety copy is made
  first; an older Kinema cannot open the upgraded library.
- **The website's disc guide is rewritten** as "How to rip your DVDs, Blu-rays
  and 4K discs": DVD, Blu-ray and 4K in one page, step by step with drawings,
  picking the right title (including discs with many fake titles), which
  tracks to keep, series discs, naming, troubleshooting and questions. Same
  address as before.
- **Up next names the episode.** Up next and the playlist's Up next card say
  "S05E02 · its name". The episode's name also stays in the player's top line
  after Up next has moved on.
- **Audio & subtitles** tells apart tracks that would read the same: picture
  or text subtitles, then the track's number in the file. Audio tracks too.
- The player's Next and Previous episode buttons name the episode, not the
  show. Back has a name for screen readers and the test tools even while the
  controls are hidden.
- **Scan progress in plain words** everywhere: "Reading file names…" and
  "Finding the titles · 348 of 397", where it said "parsing…" and "matching:
  348/397".
- **Needs attention says why** in plain words ("The name is 52 % alike, the
  year is the same; another title looked just as likely", "Nothing came back
  for this name"), and counts titles, not "groups the matcher would not guess
  at".
- The Welcome page's folders each have a Remove button.
- **Network drives (Android) explain themselves.** The first steps say what a
  network drive is (your NAS, or a computer sharing a folder), that it needs
  that shared folder with its user name and password, and that guest sign-in
  is not possible yet. When a computer shares no folder yet, the share step
  says so and how to share one on Windows (right-click, Properties, Sharing,
  Share), with Try again. A path typed for a folder on that computer is
  explained instead of being opened.
- **Send a report** keeps each log's last 16 MB at most (mpv's own log can
  grow large), and the zip is never left half-written.
- **Settings search** finds a setting by the words shown for it on screen.

### Fixed

- A network drive's refusals ("Bad Network Name", wrong password, locked
  user, closed connection) are said in Kinema's words, never as a raw status
  code.
- Home: the dot for a new Kinema version shows beside the count of titles to
  review. It was hidden whenever titles waited for review, which is why
  Android TV seemed to have no update notice on Home.
- Home and the setup pages no longer log "Component added without a node
  reference", and Home's remote navigation keeps its place when titles first
  arrive in an empty library.
- Importing an .m3u named like an existing playlist names the new one "Name
  (2)" instead of making a second playlist with the same name.
- A Videos folder's typed name is kept when adding it merges library folders
  inside it.
- After a minute of not asking an unreachable TMDB, Kinema again takes three
  failed requests in a row before it stops asking, not one.
- Needs attention: "answers now" (TMDB dropped once but answers again) is no
  longer repeated for every later title of the same scan.
- The log hides key values in any letter case (API_KEY=, ApiKey=) and access
  tokens too.
- Leaving the player after it moved on to another episode of a show goes to
  that show's page, not Home.
- Finishing the setup pages while the first scan is still finding titles shows
  "Reading your library" with what it is doing, instead of the Welcome page
  again.
- Choosing second subtitles now closes their list, so a stray OK does not pick
  again.

### For contributors

- The Kinema MCP's `kinema_app` takes `env` for one run, e.g. a dead
  `HTTPS_PROXY` with `NO_PROXY` for `www.wikidata.org` to make TMDB
  unreachable.
- Versions: `versions.rs` (`title_versions`, `version_choice`,
  `choose_version`, `duplicate_titles`; 4 tests), `versions.ts` (the rule; 9
  tests), `VersionDialog.tsx`, `useVersions.ts`, `DuplicatesSection.tsx`, and
  `e2e/versions.e2e.ts` on the mock's `kinemaMockVersions` flag.

## [0.13.1] — 2026-10-24

Fixes for what the first outside tester met: when TMDB gives no answer, Kinema
tries again and on TMDB's second address, and says what really failed instead
of "could not identify" or "no internet". Send a report says which file to
attach before the form opens.

### Changed

- **Matching says what really failed.** When TMDB gives no answer, Kinema
  tries TMDB's second address (`api.tmdb.org`, the same service and terms) and
  keeps the one that answers. When neither does, it names the cause: the name
  could not be looked up, the connection was refused or cut off, it timed out,
  or the secure connection failed. It also says whether the internet itself
  works (checked against Wikidata), instead of "Couldn't reach the internet".
  Other services' failures name their host. Settings -> Privacy lists
  `api.tmdb.org`.
  The log records the full cause and whether a proxy is set (never its
  address), for Send a report.
- **Send a report** saves the zip and says its name and folder. "Open the
  report form" and "Show the file" are separate presses, so the browser no
  longer covers the note. The crash screen says the same, where a failed
  report used to say nothing.
- **Trakt's card** says that where you stopped is read back (Trakt resume); it
  said nothing comes back.
- ffmpeg found on the PATH is said so. The setup page says 5 subtitle
  downloads a day without an account and 20 with one.

### Fixed

- Keys no longer show: a failed request's address, with TMDB's or OMDb's key
  in it, is cut at its query on screen (Needs attention showed it) and in the
  log, which goes into Send a report's zip. A lookup that got no answer no
  longer says "could not identify this"; the next scan asks again.
- Re-watching a watched film or episode keeps it watched; a re-watch stopped
  before 80 % can be resumed. Where a play finished is no longer kept as a
  position (library schema 26 → 27, which clears it on the files already
  watched), so a finished film is never offered as a resume.
- A year written twice in a name ("Film 2017 (2017)") no longer stays in the
  title and stops it matching.
- Self-tests never run Skiptro, whose database is the real one.

### For contributors

- **The Kinema MCP** (`.mcp.json`, `scripts/mcp/`): Claude Code or another MCP
  client can drive the real release app on a copy of the library — state,
  keys, clicks, mpv properties, logs, read-only SQL. See CONTRIBUTING.

## [0.13.0] — 2026-10-23

Easier to start with and to trust: Settings is grouped by what you want and has
a search box, Settings → Privacy lists everything that leaves your computer,
Send a report packs the logs for a bug report, the website has direct
downloads and two guides, and text can be copied with the mouse. Release files
now have fixed names without the version.

### Added

- **Search in Settings**: a box at the top of the section list finds a
  setting by its name, what it does or one of its choices; OK on a match opens
  its section with the ring on that setting. The TV layout brings up
  Kinema's own letters on OK, as Search does.
- **What leaves your computer** (Settings → Privacy): every service Kinema
  can talk to, what it sends, when, and what stops it, with whether each
  switchable one is on now and a button to its setting. A test keeps the
  list in step with the code.
- **Send a report** (Settings → Advanced → Developer tools, and the crash
  screen; Windows and Linux): both logs and the equipment check in one zip
  in Downloads, shown in its folder, and the bug-report form opened. Your
  home folder's name is replaced by `~`. Kinema sends nothing itself.
- **Copy text with the mouse.** Titles, plots and cast on a title's page,
  Settings, the details panel and Needs attention's file names can be marked
  and copied (Ctrl+C, or right-click → Copy). Cards, buttons and the player
  stay unmarkable.
- **Language codes in the audio and subtitle menu** (`EN`, `NO`, `PT-BR` where
  the file names a region) at the start of each track's row.
- **A "+" on each episode row** adds just that episode to a playlist. The
  show page's button adds the whole season and now says so: "+ Playlist
  (season 1)".
- **Fixed names for release files**, without the version (for example
  `kinema-windows-x64-setup.exe`, `kinema-linux-amd64.deb`,
  `kinema-android.apk`), so a link to the latest release's file always works.
  The checksums and the install text follow.
- **Download buttons on the website**: a big one per system. On Windows it is
  the installer, with the portable ZIP beside it and a line on which to pick.
  The Download button at the top starts the download straight away on Windows
  and Android TV.
- **New guides on the website**: "How Kinema reads file names" (also a short
  section in the README), "Getting your Blu-rays into Kinema" (MakeMKV, names,
  4K discs; Kinema rips nothing itself) and "What leaves your computer" (the
  same text as Settings → Privacy).
- **Needs attention** (Settings → Library) has a button that opens the
  file-names guide.
- For contributors: the website is published only when the latest release has
  every file it links to; otherwise the old site stays up.

### Changed

- **Settings is grouped by what you want, not by service**: Language &
  subtitles, Skipping intros, Keep track of what I watch and Posters &
  ratings replace Accounts, and each service sits on the card that uses it
  (OpenSubtitles under subtitles, SIMKL and Trakt under keeping track, the
  OMDb key under ratings). The setup pages follow: Skipping intros, Keep
  track of what you watch, Subtitles online, Details and ratings. Messages
  that send you to a setting (the details panel's fixes, errors, the log)
  now name its section, as do the README and the website.
- **Right-click no longer shows the browser's menu** (Back, Reload, Save as,
  Print — Reload restarted the interface, even mid-film). Text fields keep
  Cut, Copy and Paste; elsewhere right-click does nothing.
- **At a desk, Library's Folders tile is "Add a folder"**: the system's
  folder window opens at once, then Kinema asks Movies, TV shows or Videos.
  The TV layout keeps the full Folders page, since a sofa has no Explorer.

### Fixed

- A playlist's name on Home's Playlists rail, and a video's name on its
  tile, now grow with the window and the TV layout as card titles do.

## [0.12.0] — 2026-10-18

For Windows and Linux: Videos folders and a Library tab, Folders (browse
drives and shares inside Kinema), Playlists with `.m3u` import and export,
Trakt resume across devices, previous and next file for a video opened from
outside the library, and Open With on Linux. Android gets the Library
screens, Folders, playlists and Trakt resume, but not `.m3u` import and
export, and its video tiles show a plain picture. The library is upgraded
(schema 26); a safety copy is made first.

### Added

- **Videos folders.** A third kind of library folder, for what is neither a
  film nor a show: home recordings, concerts, downloads. Settings → Library →
  Add Videos folder, then give it a name (it starts as the folder's own).
  Its files are never matched, so they never land in Needs attention, and
  re-parsing leaves them alone.
- **A Library tab.** The top bar is now Home, Movies, TV shows, Library,
  Search, Settings, ?. Library has tiles for Videos folders, Folders and
  Playlists, so the bar does not grow again.
- **A Videos folder's page.** Its own files first, then one group for each
  sub-folder with Play all, which starts at the first video you have not
  finished. Each video is a tile with a frame taken from the file, its name,
  its date (from a date in the name such as 2024-05-02, else the file's own)
  and a progress bar or a tick. On Android, and where no frame can be taken,
  the tile has a plain picture. Clearing the artwork cache removes the frames
  too; they are taken again.
- **Previous and next through a video's folder.** The buttons, `n`/`p` and
  Up next step through the videos beside it in file-manager order (clip 2
  before clip 10), as they do for episodes.
- **Videos are remembered like the rest.** Resume, watched, Continue Watching
  (one card for each folder, removable) and Search (a Videos row) all cover
  them. They never become Home's big picture, and a library of videos alone
  is not treated as a first run. Audio and subtitle choices are remembered
  for each folder instead of each title.
- **Services stay out of videos.** No intro or credits skipping, no
  OpenSubtitles, and nothing sent to SIMKL or Trakt, since a video has no
  title to send.
- **Previous and next file for a video outside the library.** A video opened
  from the file manager or dropped on the window now has previous/next
  buttons, `p`/`n` and a remote's track keys for the videos beside it in its
  folder, in the order the file manager lists them. The end of a video still
  ends playback, as before.
- **"Open with" on Linux.** The `.deb` and `.rpm` now list Kinema for video
  files, so a file manager offers it under Open With. The `.tar.gz` folder
  has Settings → Playback → Add Kinema to the app menu, which puts it in the
  app menu and in Open With for your account only, and can take it out again.
- **Folders, inside Kinema.** The Library page has a Folders tile that opens
  a page for browsing your drives and network shares and playing any video
  in them, on Windows, Linux and Android. It starts with places: your drives
  (named as the system names them), your library folders, and the network. On
  a desktop, type an address such as `\\server\share` (Windows) or any folder
  path (Linux); the system signs in, and addresses that opened are kept under
  "Opened before". Inside a folder, "Add this folder to the library" asks
  whether it holds movies, TV shows or videos and scans straight away. A
  video in a library folder plays as the library's own file (resume, languages,
  Skip intro); any other plays as a video of its own. Back goes up a level,
  and back from a film returns to its folder with the film selected.
- **Playlists.** The Library page has a Playlists tile beside Videos folders
  and Folders. It shows a tile for each playlist, the one touched last first,
  "+ New playlist" (you type the name) and, on desktops, "Import .m3u…". A
  playlist's page has ▶ Play, or "▶ Carry on: <item>", which goes on from the
  item last started, or the one after it if that was finished; Rename; Export
  .m3u… (desktops); and Delete, which asks first. Each item has play, ↑, ↓ and
  Remove. Items not found at the last scan are greyed and skipped when playing.
  Add with "+ Playlist" on a film's page, on a show's page (the season shown:
  its episodes on disk, in order), beside each Play all on a Videos folder's
  page, and "Add to a playlist ›" in the player's Audio & subtitles panel,
  which adds exactly what is playing — an episode, a video, or a file opened
  from outside the library. The same file is never added twice. In the player a
  new playlist is named "Playlist 2" and so on, since the player's keys leave
  no room for typing; rename it on its page. Previous and next, `n` and `p`,
  and Up next follow the playlist, not the show or the folder. A playlist plays
  once through; there is no shuffle or repeat yet. Home has a Playlists rail
  after Continue Watching whenever a playlist exists, and a tile opens the
  playlist. Importing `.m3u`: files the library holds play as themselves;
  other files that exist are kept as loose files and resume by path; files
  that are missing and web addresses are left out and counted in the message.
  Relative paths are read against the list's own folder, and `file://`
  addresses are read. Export writes `#EXTM3U` with a length, a name and the
  path for each item. Import and export are on Windows and Linux, not yet
  Android. The library upgrades to schema 26 with the usual safety copy.
- **Trakt resume across devices.** With Trakt connected, Kinema continues on
  one device where a film or episode was stopped on another. It is on while
  Trakt is connected; Settings → Accounts → Trakt, "Continue where you stopped
  on another device", turns it off. The newer position wins, never the older,
  and something finished here after the pause stays finished. Trakt is asked
  when a title's page opens and when Home's Continue Watching loads, once for
  the whole list, and the answer is kept two minutes. Leaving a film or
  episode part-way sends the position; at 80 % or more nothing is sent, since
  Trakt would count that as a play, and finished items go through the history
  as before. Finishing something here removes Trakt's resume point for it.
  There is still no "Watching now". Where this copy's length is not known (it
  was never played on this device), the share Trakt keeps is used and the title
  page says "Resume at 40 %". Videos, titles kept without a match and files
  holding two episodes are never sent or matched. SIMKL stays one way. Android
  has it too.

### Fixed

- A video whose file name starts with `-`, opened with Kinema, was passed over.
- The stats panel (`i`) said "Render passes: not reported by this VO" on
  Windows and Linux although mpv measures them. It now lists the passes that
  ran on the last frame, with their times.

### Library

The library is upgraded (schema 26); a safety copy is made first.

## [0.11.0] — 2026-10-17

For Windows and Linux: Blu-ray folders and disc images, Kinema as the video
player Windows opens files with, a Windows installer, ffmpeg in one press,
and titles kept without a match. Android is unchanged apart from the shared
fixes. The library is upgraded (schema 23); a safety copy is made first.

### Added

- **Add without a match.** In Needs attention, a film or show no database
  lists (a home video, a fan edit) can be kept under its own name and year,
  in Movies or TV shows; a later episode of a kept show joins it. Its page
  has Rename, and Find a match sends it back to the queue.
- **ffmpeg in one press on Windows.** Without ffmpeg, a film's page has no
  picture and sound badges and Kinema cannot find intros and credits from
  the sound itself. The first run's Extras page, Home's notice and Settings →
  Intro & credits now offer to install it through winget, Windows' own
  package manager (Gyan's build, about 110 MB, for your account only; it
  stays if Kinema is removed). Kinema finds it without a restart. Without
  winget, the download page opens instead. On Linux, the `.rpm` now
  recommends ffmpeg (or Fedora's ffmpeg-free), and Settings says what an
  ffmpeg that cannot decode some formats costs.

- **A Windows installer**, `kinema-<version>-windows-x64-setup.exe`, beside
  the ZIP (the ZIP stays). It installs for your own Windows account without an
  administrator, adds a Start menu entry and a desktop shortcut, and is listed
  in Settings → Apps. If Windows has no WebView2, it fetches it from Microsoft.
  Uninstalling removes the program, the shortcuts, Kinema's entries in
  Windows' "Open with" and Default apps lists; it asks first, with a box left unticked, before
  deleting your library and settings. Installing a newer version over it keeps
  everything. Every release publishes a checksum for it.
- **Kinema opens videos from File Explorer.** Open a video with Kinema, or
  drop one on its window, and it plays — whether or not it is in your
  library. One in the library plays as itself, with its resume point and
  languages; any other is remembered where you stopped. Started for a video,
  Kinema goes straight to the player and closes when the video ends or you
  press Back; already open, it plays the video and then goes back to where
  you were. On Windows, Settings → Playback → **Offer Kinema as a video
  player** adds it to Open with and to Default apps, where you choose what it
  opens; **Remove** takes it out again. The library is upgraded (schema 23)
  to remember videos that are not in it; a safety copy is made first.
- **Blu-ray disc folders and disc images play.** A folder holding a disc's
  `BDMV` is now one film in the library, and an `.iso` of a Blu-ray plays as
  the disc — the main film, with its chapters and the languages of its sound
  and subtitle tracks. Menus are not shown. An encrypted disc is not played;
  Kinema says so, in mpv's own words, instead of a vague failure.
- **Blu-ray `.m2ts` files know their languages** when the disc's `BDMV`
  folder is still beside them, so remembered sound and subtitle choices find
  the right tracks.
- **The film pauses when the sound has nowhere to go** (Windows and Linux).
  If the sound device a film plays through disappears, or the player's sound
  output closes, mid-film — a USB headset unplugged, an AV receiver that
  takes its input away when switched off — the film pauses and says so until you
  press Play, which opens the sound again. Not every receiver tells the PC it went off;
  where nothing changes, the film plays on as before.

### Fixed

- **A long shelf of posters keeps up when scrolled** on Windows and Linux.
  Posters were kept at their full 2000 × 3000 size for cards about 150
  pixels wide; they are now 780 wide, about a fifth of the work to draw.
  Posters already saved are fetched again once, in the background.
- **Needs attention counts only what is really waiting for you.** Adding a
  big folder put every new file there at once and the number then fell file
  by file; now only what the matcher refused or cannot match is counted, and
  the number holds until matching ends. The top bar, Home and Settings show
  the same number. A scan now matches all of a big folder, where it stopped
  after the first 2,000 files until the next start.
- **TV mode is the same size on every screen.** On a 4K TV with Windows
  scaling at 300 %, TV mode came out half as big again as it was drawn, so
  less fitted — the detail page's picture, sound and file badges ran off the
  bottom. TV mode is now the 1080p layout scaled to the screen, as on
  Android.
- **Two more studio logos keep their lettering.** The Warner Bros. shield was
  a white shape with nothing in it; it now shows the shield's outline and
  "WB". A logo with dark lettering on a white plate whose edges fade
  (Weed Road Pictures) was a white rectangle; its lettering now shows.
- **Lighter player controls on Linux.** With the controls up, only the parts
  of the page that show anything are handed to the player — about a fifth of
  what was copied ten times a second before, at 4K.
- **The player starts on a Windows without Microsoft's Visual C++ runtime.**
  On a fresh Windows the player could fail to load at all ("Failed to load
  libmpv-wrapper"). The small file that connects Kinema to the player now
  carries what it needs. This affected the ZIP too.
- **Down in the player's details panel stays in the panel.** With a remote or
  the arrow keys, going down through the panel's facts could now and then jump
  to Pause instead of the next group.
- **The Windows download's checksum file checks on Linux too.** Its line ended
  in a Windows line break, so `sha256sum -c` looked for a file of the wrong name.

## [0.10.0] — 2026-10-11

The first release with an Android TV version (an early version, below), and
for Windows and Linux a lot of work on how the interface moves, how much the
player keeps ready and how the library behaves while a film plays. The library
is not upgraded (schema 22, as in 0.9.0).

### Added

- **Kinema says which version it is.** Settings → Advanced → Updates now
  begins with "This is Kinema 0.10.0".
- **A folder that holds folders you already added can be merged.** Adding a
  parent folder used to be refused with a note to remove the others first, which
  would have forgotten what was watched in them. Kinema now offers to merge them
  into it, on the first run and in Settings: their films and shows, matches
  and watch history stay exactly as they are.
- **Android, as an early version (beta).** Kinema now runs on Android TV
  boxes, installed by hand from the release's `.apk` (sideloaded); the same
  file installs on a phone, which has not been tried yet.
  It has its own player engine (Media3) for Dolby Vision and sound passed
  straight through, the same library, matching, accounts and subtitles as
  the desktop, network shares and USB drives, and the same interface with a
  remote or a keyboard. In the player: volume and mute, the film's audio and
  subtitle tracks to choose from (the choice is remembered for the title),
  subtitles drawn the way mpv draws them on the desktop, subtitle files beside
  the film found before it opens, and a details panel that says what Android
  is doing. Blu-ray `.m2ts` files (1080p) play, with DTS-HD, TrueHD, E-AC-3 and
  picture subtitles. It has been tried on one TV box and on the Android TV
  emulator only, and a few things are not there yet: the badges on a film's
  page, intro detection from the audio, and Blu-ray folders, disc images and
  4K UHD `.m2ts` files (a file that cannot be opened here is said so before
  Play). Held keys and the on-screen keyboard have not yet been checked on a
  real box. Reports from other devices are welcome; the README says what is
  known.
- **Android: a line under Play when a film is far heavier than the device's
  video chip is made for.** When a file's average bitrate is more than twice
  the highest Android reports for the device's hardware decoder, the page says
  so ("Android says this device's video chip is made for up to 35 Mbit/s; this
  film averages about 88 Mbit/s. It may stutter or show no picture."). It is
  text only: nothing is blocked, and nothing like it shows on the desktop.
- **Playback details without a keyboard.** The details panel ("Stats for
  nerds") opens from the end of Audio & subtitles, and on a remote's Info
  key where it has one, as well as on `i`. A remote moves through it group
  by group, so the parts below the edge of a TV can be read.
- **A light look for weak devices, and a Look setting.** On a device with
  two processor cores or fewer, 2 GB of memory or less, or whose screen
  draws slower than its own pace, Kinema now drops the blur, the large
  shadows and the zoom on a focused card, so menus keep up. It decides by
  itself; Settings → Playback → Look says what it chose and why, and can be
  set to Full or Light instead. The focus ring, the layout and the text do
  not change, and nothing about the film's picture does.
- **Desktop: a graphics card that cannot keep up loses the least visible
  processing first.** If frames are being dropped early in a film, the
  player gives up HDR peak measuring, then the chroma scaler, then correct
  downscaling, then perceptual gamut mapping — one step at a time, only
  while it is needed — and remembers it for that card. The details panel
  names each step and why. A card that keeps up never sees any of it.

### Changed

- **The arrow keys go where you expect on every screen.** Each screen was
  checked arrow by arrow, for a remote, a keyboard and the mouse, on Windows,
  Linux and Android, and every move was agreed. A checker now holds every move
  in place, so a later change cannot quietly move one. In particular:
  - A group's heading stays clear of the top bar when you move into it, and a
    text box rises above an on-screen or hardware keyboard so what you type
    stays in sight.
  - Audio & subtitles keeps the focus inside it and goes round: Up from the top
    option goes to the bottom one.
  - A series' page opens on Play; Down from Back goes to Play; Up from an
    episode and Down from Play land on the season that is being watched, and
    "Mark season watched" is reached by Right from the last season.
  - Opening a "needs attention" item scrolls down to what it opened, and the
    Review button on Settings is in sight when Home sends you there.
  - Home's notice after a scan can be dismissed with the remote's OK.
  - Holding an arrow no longer queues up scrolling: the screen keeps up while
    the key is held.
- **Android: a bigger read-ahead and quicker skips on big films.** Kinema
  now reads ahead from the device's memory (a 4K remux from a USB drive was
  kept ready only about two seconds ahead, and is now about ten), and a skip
  lands on the nearest keyframe, so the picture comes back in about half a
  second instead of up to three. Resuming, the seek bar, chapters and intro
  markers stay exact.
- **A network share reads faster.** Kinema now asks the share for several
  pieces at once, where it waited for each in turn: on a 100 Mbit link it
  reads at the speed of the wire, and the buffer fills much further ahead.
  The first picture after a skip is quicker as well.
- **Desktop: the player keeps more of the film ready.** Every file,
  including one on a USB drive or a mounted share, gets a read-ahead from
  the computer's memory and a skip back is served from it; compiled shaders
  are kept between films; Windows falls back to hardware decoding with a
  copy rather than to software decoding.
- **The library works in the background without getting in the way.**
  Pictures, reading files, the IMDb import, scanning a share and matching
  titles wait while a film plays and run below it when nothing is playing;
  file names are read off the interface's own thread, and titles are
  matched a few at a time.
- **Menus are lighter.** A press in a grid or the search results costs the
  same with 50 titles as with 1,000, a held key no longer queues up
  scrolling, and Home does not redraw everything when you come back to it
  unchanged. The player page does less while a film plays.
- **Android: TMDB pictures are downloaded at TV size** (posters 500 pixels
  wide, backdrops 1280, episode stills 780, and title logos) rather than the
  original, for pictures downloaded from now on; a 4K backdrop took about 33 MB of
  memory. What is already downloaded is not touched, and Windows and Linux
  still fetch the originals.

- **Behind the scenes.** The library database keeps its temporary tables in
  memory and sizes its cache to the device's memory (about 2 MB on a device
  with 2 GB or less, 8 MB above). The developer tools' library view loads only
  when the panel is opened, and Kinema's own measuring tools gained playback
  costs on Android, memory and leak samples. Nothing here shows on screen.

### Fixed

- **Studio logos that lost their name.** Every studio logo is drawn in white,
  which turned a logo that is a coloured plate with light lettering into one
  white block. Light lettering on a clean two-colour plate (Marvel Studios') is
  now cut out of the white, and a logo that is a solid dark plate with its name
  on it (one film's studio badge was a plain white rectangle) has the plate
  taken away so the name and artwork show. Logos with a see-through background
  are untouched. Known to still look wrong: the gold Warner Bros. shield, which
  shows as a plain white shape, and any plate logo that is not a clean
  two-colour design.
- **The "Skip to the scene after the credits" card came up long before the
  credits.** On one big recent film it appeared thirteen minutes early, over
  the ending: two community databases disagreed about where the credits start,
  and Kinema took the earlier time from one and the scene from the other. A
  scene now brings the credits start of the service that timed it, so the card
  shows when those credits begin. Credits measured on your own file still win.
- **Android: a Blu-ray remux with many subtitle tracks stalled.** A film
  with 18 or more picture-subtitle tracks from a network share stopped five
  to seven times in under two minutes, because reading the film waited on
  turning every subtitle track into text. Only the chosen track is decoded,
  and when it is shown; the same films play without a stall.
- **Android: Dolby Vision profile 7 films had sound and no picture** on a
  device with no decoder for that profile, which is most of the Dolby Vision
  Blu-ray remuxes. They now play as their HDR10 picture, and the details
  panel says "Dolby Vision layer not applied".
- **Android: a DTS-HD track that fell back to ordinary sound** because its
  buffer was refused is now tried once at the plain size and, if the device
  takes it, reaches the receiver untouched.
- **Android: every film left a little of itself behind.** Each film played
  kept the closed player's state in memory until Kinema was restarted. Now
  it is let go, and the position stops being reported while Kinema is in the
  background.
- **Browsing a network share's folders no longer freezes the window** for up
  to twenty seconds when the server is slow to answer.
- **Subtitle files named a little differently from the film.** A
  subtitle file beside a film was only offered when its name held the
  film's exactly; one that wrote `7. 1` where the film wrote `7.1` was
  never offered. Spaces, dots, other marks and capitals no longer count,
  on Windows, Linux and Android alike.
- **Android: no picture after the sound fell back.** When a film's sound
  could not go to the receiver as it was — a TV box ran out of room for a
  DTS-HD track — Kinema opens the film again with sound the device can
  play. It then also refused a picture the device's decoder lists as
  beyond it, even one it had just shown, and the film played as sound
  alone. The picture is now left as it was.
- **Android: the remembered subtitles came on only sometimes** when the
  sound fell back while the film was opening: the choice could arrive
  just as the player was being built again, and was lost. It now waits
  for the film's tracks.
- **Android: the frame rate of `.mkv` films.** Media3 gives none for a
  Matroska file, so "Match the screen to the film" could not match the
  refresh rate and the details panel said "not read". Kinema now works it
  out from the frames' times while the film opens (23.976, 25 and 59.94
  checked), says so in the panel, and gives none for a film whose frames
  are not evenly timed rather than guess.
- **Android: the details panel says what Android says of HDR.** It said
  the TV was switched to HDR whenever the film was HDR. A TV box can tell
  Android its screen takes no HDR — one that restarted while the TV was off
  did, and turned HDR films into washed-out ordinary colour until it was
  restarted again. The panel now shows which HDR kinds Android says the
  screen takes, and warns when the film's kind is not among them; Settings
  → Picture & sound says the same, as Android's word, and how to make the
  device check the TV again. Where a device gives Android only one screen
  mode, the panel says the device itself decides what the TV gets — the
  box tested sent 4K while Android was told 1080p.
- **Holding Left or Right on a remote seeks at the right speed.** Where a
  remote's held button arrives as a run of separate presses — as it does
  through Android, and from remotes that re-send the button while it is
  held — every press counted as a tap and the seek ran away: two seconds
  held went to the end of the film. A press while the button is still down,
  or faster than anyone taps, now counts as holding it.
- **Wikipedia was often "busy".** Kinema asked Wikidata not to answer when its
  separate query service lagged, which it did for long stretches, so nearly
  every lookup was refused while the same request without the request was
  answered at once. Kinema only reads, one request at a time and with its name
  sent, and still waits when Wikimedia's servers say too many.
- **Home kept saying films waited for Wikipedia** after they were matched by
  hand, or after a TMDB key was added. The line now follows what still needs
  review and is gone when nothing does.
- **The focus ring could vanish on Home.** With the scan's notice showing, Up
  from Play went to a hidden, empty shelf and the ring disappeared. Empty
  shelves and notices can no longer be moved to.
- **A series' page could land on the first episode instead of Play** on a slow
  device, because Play appears only once the next episode is known. The page
  now waits for it.
- **Android: "No sound" flashed at every start** while the sound was playing
  fine. The check that asks mpv whether the sound opened ran where mpv does not
  exist, and counted the missing answer as a failure.
- **The remote works straight after Scan on a slow device.** Reading the
  names of a first scan's files kept the whole interface busy in one go:
  on an old TV box, the setup pages ignored the remote for 15 to 20
  seconds. The names are now read a few at a time, with the remote let
  through between them.

## [0.9.2] — 2026-10-05

For Windows and Linux: Kinema's own icon, reading on with Down, and fixes
to the first run and the interface. The library is not upgraded (schema 22,
as in 0.9.0).

### Added

- **Kinema's own icon:** a K whose upright is a strip of film, in the
  interface's red and white on its near-black — on the window, the taskbar,
  the desktop shortcut and Linux's app menu, where Tauri's placeholder was.
- **Down at the end of a page reads on, and Up reads back.** Text below a
  page's last control — the notes under the last setting, a film's picture
  and sound badges in a short window — could only be seen with a remote
  when it fitted on screen together with that control. Down with nowhere
  further to go now scrolls the page on, as a TV app does with text, and Up
  brings the control back before it moves anywhere. The focus ring is never
  left half under the top bar on the way.
- **A link that nothing can open is shown instead.** Kinema's links (a free
  TMDB key, a trailer, a sign-in page) go to the system's browser; where the
  system cannot open one, a card now shows the address in words and as a QR
  code to open on a phone, where the button used to do nothing.

### Changed

- **Quick skips are one seek.** Tapping Left or Right several times in a
  row, or a remote that sends a press for every step while the button is
  held, now seeks once, half a second after the last press, to where all of
  them lead — where it used to seek at every press, each one restarting the
  picture. A key held down and let go still seeks at once.
- **The setup pages always say Next.** The way on said Skip until something
  was chosen; Next now accepts what is shown, as it is.
- **Behind the scenes: the groundwork for Android TV.** The Android version
  is not part of this release, but the parts it shares with Windows and
  Linux are, and the points in this list are the only ones that show there.

### Fixed

- **A share or disk that is not mounted no longer empties the library.** On
  Linux the folder a share is mounted on stays behind, empty, when the share
  is not there, and one scan hid every film under it with no notice. A
  library folder that shows no video at all, where there used to be some, is
  now left alone and named on Home, exactly like a drive that is unplugged.
  To retire a folder you have really emptied, remove it in Settings.
- **Home's notice after a scan says what is true.** It ended every problem
  with "Anything from that folder is hidden until it is back" — wrong for a
  folder that is away, whose films stay on the shelves and only cannot be
  played, and for problems that have nothing to do with a folder. A folder
  that could not be reached is now named first, with what that means.
- **A setup page never loses the focus ring.** In a copy of Kinema built
  from source, the Accounts page has nothing to press, and a moment after
  arriving the ring went nowhere, leaving a remote with nothing to do. It
  now stays on Next, and Down reads the page to its end. A page whose first
  question arrives late, as Extras' can on a busy PC, gets the ring when it
  does; and on a computer busy enough, the ring that could go missing on
  arriving at a page until a key was pressed is now given again until it
  shows.
- **Settings: Up and Down stay in the open section.** Going up, the ring
  sometimes jumped to the list of sections beside it; only Left goes there
  now, and Right comes back to where you were.
- **Wikipedia being busy is waited out.** Matching without a TMDB key
  showed Wikidata's own "seconds lagged" message and no results when its
  servers were busy. Kinema now waits as long as they ask, a few times, and
  if they are still busy says so in plain words; the next scan tries again.
- **The player's messages no longer push the controls down.** An error, a
  sound notice or the offer to resume took the top of the screen while it
  showed, and Back and the title moved to the middle. They now sit
  together under the top bar.
- **"Matching the screen to the video…" only when it is.** With screen
  switching on, the notice showed at the start of every film, also when
  the screen was already in the film's mode and nothing changed.
- **An empty Movies or TV shows page says "Nothing here yet."** It said
  everything had been watched and to switch off "Unwatched only" — which
  was already off.

## [0.9.1] — 2026-10-03

For Linux: the mouse in the player, screen switching on Cinnamon, and a
player that no longer freezes after leaving a paused film. Windows is
unchanged. The library is not upgraded (schema 22, as in 0.9.0).

### Added

- **Screen switching on Cinnamon** (Linux Mint's desktop). Cinnamon's window
  manager is a fork of GNOME's and answers the same questions under its own
  name, which Kinema did not ask, so switching was never offered there. It
  now is: the refresh rate and resolution for a film, in Cinnamon's X11
  session (Mint's default) and on Wayland, and the equipment check shows the
  screen's modes. Cinnamon has no HDR, so HDR films are converted to SDR
  there. Checked against Cinnamon's own window manager on a test screen,
  not yet on a real TV.

### Fixed

- **Linux: leaving a paused film no longer freezes the player for a
  minute.** With screen switching on, pausing and then pressing Back
  (button or key) could leave Kinema waiting 50–60 seconds on mpv — the
  film would not close, and the next one would not start, until it was
  over. The screen is now put back before the film's window leaves full
  screen, so the desktop never squeezes the paused picture to a single
  pixel. Found and checked in a nested GNOME desktop.
- **The mouse works in the player on Linux.** Until now only the keyboard
  and a remote did: the film plays in mpv's own window there, and the mouse
  on it never reached the controls. Now moving it brings the controls up,
  clicking the film pauses and plays, a double click switches full screen,
  the buttons click, the seek bar and the volume drag, the wheel turns the
  volume, and the pointer hides with the controls — as on Windows. Checked
  on GNOME, KDE Plasma and Sway, and in an X11 session with Cinnamon's
  window manager (Linux Mint's default).
- **An HDR TV is no longer called an "SDR screen"** on a Linux desktop that
  offers no HDR (Cinnamon, or GNOME with an older driver). Settings → Your
  equipment and the playback statistics now say the screen can show HDR but
  the desktop offers none, which is why HDR films are converted to SDR there.

## [0.9.0] — 2026-10-03

Picture and sound set per device and asked about at the first run, and a
short setup while the first scan reads the library. The library is not
upgraded (schema 22, as in 0.8.0).

### Added

- **A short setup while the first scan runs.** The welcome screen asks where
  Kinema will be watched (a TV from the sofa turns TV mode on at once) and
  where the videos are. Scan then opens a few pages, each skippable, while
  the library is read: picture and sound (sound straight to a receiver, the
  screen matched to the film, HDR on for HDR films, each with what it gives
  and costs, whatever is connected now); intros and credits (skip them or
  show a button, and whether to ask TheIntroDB and IntroDB; Skiptro when it
  is installed); accounts (SIMKL, Trakt, OpenSubtitles); and extras (ffmpeg,
  and an OMDb key for Rotten Tomatoes). Finish later goes straight to the
  library; Settings → Library → Run setup again brings the pages back.
- **Picture and sound per device.** Each of those three now applies to every
  device that can, only the devices you choose, or none — in Settings →
  Picture & sound, with the list of every screen and sound device Kinema has
  seen — so a laptop can behave one way at a home cinema and another at a
  desk.

### Changed

- **Behind the scenes: the player's code is split into its parts, and SIMKL
  and Trakt share what they do alike.** Nothing changes in use: the same
  controls, keys, prompts and screen, and the same history sent to each
  service. Ten new keyboard tests cover everything the player does from a
  sofa, and passed before and after.
- **Home's equipment notice never repeats an answer.** For a question never
  answered, Choose opens Picture & sound instead of switching everything on
  in one press; with only some devices chosen, it mentions only new
  equipment that can do more, and Use it too adds it.
- **"Every device", for sound, means one that takes some of a film's sound
  untouched.** Laptop speakers and other devices that take none keep working
  as usual during a film, rather than the PC's other sounds going silent for
  nothing. A setup that sent sound straight to a receiver still does.
- **Linux: the player rests while its controls are hidden.** The page drawn
  over the film is no longer photographed ten times a second when nothing is
  on it — most of a film — which costs a 4K PC noticeably less.

## [0.8.0] — 2026-10-02

Kinema on Linux, alongside Windows. Packages for Ubuntu and Debian (`.deb`),
Fedora (`.rpm`) and a folder for anything else (`.tar.gz`), for x86-64 and
ARM. The library is not upgraded (schema 22, as in 0.7.0).

### Added

- **Kinema for Linux.** The whole app — library, matching, artwork,
  accounts, the player with its own controls, remote keys, intro skipping —
  using the system's own mpv and WebKitGTK, which the packages install.
  Checked on a real TV and AV receiver with GNOME, KDE Plasma, Sway and
  Hyprland, on an NVIDIA and an AMD card. It is built to work the same
  everywhere rather than tested on every desktop and version: where it
  cannot ask a desktop to switch the screen, or a driver offers no HDR, the
  film still plays. A setup that still misbehaves is a bug report (README,
  "When something goes wrong").
- **Linux: Picture & sound.** Settings → Your equipment lists the screens and
  what each receiver takes; Settings → Sound sends films straight to the
  receiver, untouched, as on Windows; and on GNOME, KDE Plasma, Sway,
  Hyprland and the other wlroots desktops, Settings → Screen switches the
  refresh rate and resolution for a film and puts them back after — and HDR
  on GNOME, Plasma and Sway 1.12 or later (Hyprland switches HDR by itself
  for an HDR film).
- **Linux: sleep and shut down from Leave**, through the system's own
  logind, wherever it lets this session do so without a password — as a
  desktop's own menu does. Elsewhere Leave offers to close Kinema only.
- **Linux: why an HDR film is shown in SDR.** When the desktop is in HDR but
  the graphics driver offers the player no HDR output, the stats panel now
  says so and names the driver that would — instead of calling the screen
  SDR. The README lists what HDR needs on Linux.

### Changed

- **TV mode on a 4K screen the system does not scale** (GNOME's default for a
  large TV, or Windows at 100 %) is no longer drawn at half its size: past a
  1080p screen it now grows with the screen. At 1080p and below, and on any
  screen Windows scales, it looks exactly as before.

### Fixed

- **Folders and films linked into a library are scanned.** A folder linked
  in from another drive (a symlink on Linux, a link or junction on Windows)
  was skipped without a word, so its films were simply missing; links are now
  followed, and one that loops back into the library is skipped.
- **A film slow to show its first frame no longer misses the screen
  switch.** Kinema waited five seconds for it, then played the film in
  whatever mode the screen was in without a word; it now waits fifteen (the
  film is held paused meanwhile anyway) and logs it if it still gives up.
- **Episodes on a network share named only by their numbering** — a
  `Season 1\S01E01.mkv` with nothing else in its name — now take their show's
  name from the folder above, as they already did on a local drive.
- **Pictures in a library brought from another system** — a safety copy
  restored on a new PC — are found again instead of downloaded afresh.

## [0.7.0] — 2026-09-30

Subtitles from OpenSubtitles, forced subtitles that show with subtitles off,
and Trakt beside SIMKL. The library is upgraded on first start (schema 20 to
22, with a safety copy first).

### Added

- **Subtitles from OpenSubtitles.** "Find subtitles online" in the player's
  Audio & subtitles panel shows the best match at once — one made for your
  exact file when there is one — and lists the rest under "Choose another".
  5 downloads a day without an account, 20 with a free one (Settings →
  Accounts). Subtitles are kept in Kinema's own folder, never beside your
  videos, and a subtitle already fetched is used again.
- **Forced subtitles with subtitles off.** The lines for what is said in
  another language now show even with subtitles switched off, in the language
  being spoken, as on a disc — and Kinema can fetch them from OpenSubtitles
  for files without them (Settings → Playback, off unless you turn it on).
- **Trakt.** Connect your Trakt account in Settings → Accounts, beside SIMKL —
  a code on screen and a QR code for your phone — and each film and episode you
  finish in Kinema is added to it. What you had already watched in Kinema is
  sent once, leaving out what Trakt already has, since Trakt would otherwise
  count it twice. It only adds, as SIMKL does. A free Trakt account can be
  connected to only one app besides Trakt's own.

### Changed

- **Settings → Accounts shows SIMKL's and Trakt's own marks**, as both
  services ask apps to. OpenSubtitles stays a name: it publishes no terms for
  its logo.

### Fixed

- **The cover on a title's page is no longer stretched.** Since the picture
  and sound badges, the column beside it was often taller than the cover,
  which pulled the picture taller to match.

## [0.6.0] — 2026-09-30

Recaps and the scene after a film's credits can be skipped to, a second
collection of skip times fills gaps, and what you watch can go to your SIMKL
account. The library is upgraded on first start (schema 18 to 20, with a
safety copy first).

### Added

- **Skip recap.** "Previously on…" gets a button of its own, from TheIntroDB
  or IntroDB. When a recap comes before the intro, that is two presses: Skip
  recap, then Skip intro. Automatic skipping skips recaps too.
- **The scene after the credits.** Where a film has one, Skip takes you
  straight to it instead of the credits running out — always as a button, even
  with automatic skipping on.
- **SIMKL.** Connect your SIMKL account in Settings → Accounts — a code on
  screen and a QR code for your phone — and each film and episode you finish
  in Kinema is added to it, as is everything you had already watched, once.
  It only adds: nothing comes back from SIMKL, and marking something unwatched
  in Kinema leaves SIMKL alone. Anything finished while SIMKL cannot be reached
  waits and goes later.
- **IntroDB**, a second collection of intro, recap and credits times shared by
  viewers, used where TheIntroDB has nothing. On by default, with its own
  switch in Settings → Intro & credits; only which film or episode it is gets
  sent. It is a different service from TheIntroDB.
- **F11** switches between the desk and TV layouts, as Ctrl+Shift+T does —
  the TV layout is Kinema's full-screen mode.

### Changed

- **Scrollbars** are a thin dark bar that fits the app instead of Windows'
  grey one, and there is none in the TV layout, where the page follows the
  remote.

### Fixed

- Switching TheIntroDB off did not take its times away from an episode that
  had already been played; they stayed until something else about the episode
  changed. Now switching either service off takes effect at the next play.
  The skip cache is rebuilt once as a result, so each episode's times are
  asked for again the next time it is played.

## [0.5.1] — 2026-09-29

This release is about what happens when something goes wrong. Your library is
kept safe and can be put back, a crash leaves a trace, and Kinema says when a
feature is missing a program. No library upgrade: 0.5.0
libraries open as they are.

### Added

- **Safety copies of the library.** Once a week Kinema keeps a copy of
  everything in it that cannot be rebuilt by scanning: what you have watched,
  where you stopped, the matches you corrected by hand, your settings. The last
  four are kept, apart from the copy made before each upgrade. Settings,
  Advanced lists them and puts one back: Restore closes Kinema, and the copy is
  swapped in as it starts again. What it replaces is kept too, so a restore can
  be undone. If the library cannot be opened at all, the message now says where
  the copies are.
- **Kinema says when ffmpeg is missing.** The picture and sound details on a
  title's page and Kinema's own intro detection both need it, and without it
  they were simply absent. Home now says so once (Not now is for good), a
  title's page says why its details are missing, and Settings has a link to
  ffmpeg's download page beside the field for its location.

### Changed

- **A screen that fails to draw shows a message** with Try again, Open the log
  folder and Close Kinema. It used to leave the window empty, and because the
  window is transparent, an empty window showed the desktop.
- **A crash on any thread is written to `app.log`**, with where it happened.
  In the released app it used to leave no trace.
- **Starting Kinema a second time brings the running one forward** instead of
  opening another window that would fight the first for the screen and the
  sound device.

## [0.5.0] — 2026-09-29

A title's page now says what its file really holds, with badges down to the
Dolby Vision profile and the measured aspect ratio, and scores from IMDb,
TMDB and, with an OMDb key of your own, Rotten Tomatoes. Kinema carries its
own TMDB key, so setting up is picking your folders. **The library is
upgraded on first start**; a safety copy is made first (in app data, under
`backups`), and 0.4.x cannot open the upgraded library.

### Added

- **Kinema has its own TMDB key.** Movies are identified, with posters and
  descriptions, without registering for anything. A key of your own in
  Settings is still used instead when there is one.
- **If TMDB ever stops accepting that key,** Kinema stops asking with it,
  says so on Home, and takes you to the field for a key of your own. The
  first release with a key re-checks movies that were waiting for one.
- **Movies are identified without any TMDB key,** through Wikidata: title,
  year, running time, genres, cast, and the opening of the film's Wikipedia
  article as its description — everything but posters and backdrops. It is
  the fallback when TMDB cannot be asked, and once it can again, those films
  move to TMDB by the id Wikidata holds for them and get their pictures, with
  their watch history untouched.
- **A title's page says what the file holds**, in three rows of badges under
  its buttons. Picture: resolution, Dolby Vision profile — with FEL or MEL for
  profile 7 — HDR10, HDR10+ or HLG with the mastering brightness, codec and
  bit depth, frame rate, and the aspect ratio measured from the picture
  itself, so a 2.39:1 film with black bars in a 16:9 file says 2.39:1, and one
  with IMAX scenes says both. Sound: each format, with Atmos and DTS:X told
  apart. File: where it came from (UHD Blu-ray remux, WEB-DL from Netflix…,
  read from the release name), edition, subtitles and bitrate. For a series,
  the badges describe the season on screen and follow the season tabs: where
  its episodes differ they show every version, and an episode unlike the rest
  of its season says so in the list ("720p"). The picture and sound badges
  need ffmpeg; each file is read once, when it is scanned.
- **The US age rating** (R, PG-13, TV-MA) beside the year, and **the studios
  or TV network** as logos among the badges, from TMDB. Titles already in
  the library get them on the next scan.
- **IMDb's rating** beside TMDB's, each score in its source's own colour, from
  the ratings file IMDb publishes for personal use. No key and no account;
  Kinema fetches it at most once a week and keeps only your library's titles.
- **Rotten Tomatoes' Tomatometer**, when you have entered an OMDb key of your
  own. Each title is looked up once a month, using at most half of a free
  key's daily allowance.
- **Close, sleep or shut down from the sofa.** In TV mode, Back on Home now
  offers Close Kinema, Put the PC to sleep and Shut down the PC. At a desk
  nothing changes.

### Changed

- **Setting up is one step: pick your folders.** The first-run panel no
  longer asks for a TMDB key. (A build from source, which has no key of its
  own, still asks.)
- **TMDB's data is kept for six months at most,** as their terms ask. Older
  titles, with their episodes and cast, are fetched again a few per scan,
  and older posters and backdrops downloaded again a few hundred per pass —
  the old picture stays on screen until the new one has arrived.
- **Settings says everything on screen.** Each setting says what it does and,
  in quieter type below, when to choose otherwise; "More about this" is gone.
  One Detect button covers every TV folder, and Skiptro's command fields
  appear only once Skiptro is set up.
- **At a desk, Kinema grows with the window**, up to the TV layout's size on a
  maximised large monitor. TV mode is unchanged.
- **Pausing brings up the controls with the ring on Play/Pause**, so the next
  OK plays again. Down from the seek bar goes to Play/Pause.
- **Plainer wording throughout**: full stops and commas where there were
  dashes, and an episode reads "Show · S01E04".

### Fixed

- **A key or path typed just before leaving Settings is kept.** Fields there
  save themselves a moment after the last keystroke, and pressing Back
  within that moment used to drop the change.

- **The volume says "Receiver" from the first frame.** With the sound going
  straight to a receiver, it read "100" until the controls were next
  brought up — they are often already up while a film opens, before its
  sound has started.
- **The volume bar works with a mouse.** It used to close as the pointer
  crossed the gap to it; now it can be reached, clicked and dragged. Clicking
  the volume control mutes without also pausing the film.
- **The last things on a page can be reached by remote.** Moving to the last
  control now scrolls the page to the bottom, so the notes under the last
  setting and the credits at the foot of Settings come into view.
- **The Library buttons in Settings are spaced again**, so Right from Add
  movies folder reaches Add TV folder instead of skipping to Scan now.
- **"Nothing new" from intro detection is said once**, not once per TV folder.

## [0.4.0] — 2026-09-28

A pass over everything a new user meets, after an outside-eye review. No
library upgrade: 0.3.x libraries open as they are. TV mode now fills the
screen; switch to "At a desk" in Settings → Playback, or press
Ctrl+Shift+T, for a window.

### Changed

- **The remote in the player works like a streaming app.** OK pauses and
  resumes; Left/Right seek, faster the longer they are held; Up or Down bring
  up the controls, where the seek bar can now be reached. The controls step
  aside by themselves.
- **A redesigned player bar**, with icons, the episode's name, "Ends at", and
  a **volume control** (M to mute, − and + to change it; it says so when the
  receiver has the volume).
- **TV mode fills the screen** — library and player — so display switching
  works from the sofa without finding a Fullscreen button.
- **Back goes back** to where you came from — search results, a grid, the page
  a film was started from — with the thing you picked still highlighted.
- **Settings has sections** (Library, Playback, Picture & sound, Intro &
  credits, Advanced), every option shows its choices side by side, and each
  has one line of explanation with the rest behind "More about this".
- **Home changes daily** and repeats itself less; genre rows wait until the
  library is big enough for them.
- **Track names are readable**: "English · 7.1 · Dolby TrueHD Atmos",
  "Norwegian · Forced", "English · SDH".
- **A show's page opens on the season you are in**, Specials last, with a
  quiet watched tick per episode and **Mark season watched**.
- **Movies**, not films, throughout; counts read "1 file", "3 files"; error
  messages say what happened in words.

### Added

- **Watched ticks and progress bars on posters**, and how many episodes are
  left of a show you have started.
- **Default audio and subtitle languages** in Settings → Playback. Subtitles
  default to Windows' language when the audio is in another one.
- **Start over** on the "Resumed from" notice, and **Resume / Play from start**
  on a title's page.
- **Search from a remote**, with an on-screen keyboard in the TV layout, and
  search by actor, genre or year as well as title.
- **Sorting and "Unwatched only"** in every grid, and **Movies** and **TV shows**
  in the top bar.
- **Home says when videos need identifying**, with a button straight to the
  review queue.
- **Home says when your equipment can do better** than it is set to — a
  receiver that takes Atmos and DTS:X, a TV with a 24p mode, HDR switched off —
  with one press to turn it on.
- **A notice when a newer Kinema is out**, from one request to GitHub per launch
  (Settings → Advanced turns it off). Nothing is downloaded.

### Removed

- The question about sending sound to the receiver that interrupted the first
  film. The notice on Home replaces it.

## [0.3.1] — 2026-09-25

Small follow-ups to 0.3.0's native output.

### Added

- **Dolby Vision is named.** The stats panel (`i`) shows the profile and what
  Kinema does with it — profile 5 converted to HDR10 with its own metadata,
  profiles 7 and 8 shown as their HDR10 layer — and the Output check says why
  Dolby Vision itself is not sent: Windows has no way to send it to a TV.

### Changed

- **Better advice for 8-bit HDR.** When the graphics driver is sending 8 bits
  at a refresh rate the cable could carry more, the Output check now also says
  to set the driver's output colour format to YCbCr 4:2:2 first if only 8 bits
  are offered — some drivers offer 10 or 12 bits at 4K only then.

## [0.3.0] — 2026-09-25

Native output: whatever the PC is connected to, the film reaches it the way it
was mastered — HDR as mastered, surround untouched to the receiver, the screen
at the film's own frame rate — and where that cannot happen, Kinema says why and
what would fix it.

### Upgrading

- **No library upgrade this time.** Everything new is a setting, and every
  setting starts where 0.2.0 behaved — except that HDR now reaches an HDR screen
  as mastered, and an SDR screen now gets Kinema's own tone mapping (see below).
- **Worth a look after updating:** Settings → **Screen** and **Sound**, and
  **Your equipment** to see what Kinema found.

### Added

- **Settings → Your equipment.** What Windows reports about every screen and
  sound device: resolution and refresh, HDR support, the modes a screen offers
  for films, which surround formats a receiver takes untouched, how many
  channels it takes directly, and whether Windows spatial sound is on. Checked
  at every launch and remembered per device, so a receiver that is on standby at
  launch keeps its last answers; the same account is written to `app.log`.
- **Send sound straight to the receiver** (Settings → Sound, off by default).
  While a film plays, Kinema takes the sound device for itself and passes Dolby
  TrueHD and Atmos, DTS-HD Master Audio and DTS:X, Dolby Digital (Plus) and DTS
  to the receiver untouched — only the formats the receiver said it takes, each
  overridable. Everything else goes as multichannel PCM up to what the device
  takes. Windows' speaker setup and spatial sound are bypassed while a film
  plays and untouched otherwise, so games keep "Dolby Atmos for home theater".
  The first film played on a setup that can use it offers this once.
- **A choice of sound device** in Settings → Sound.
- **Settings → Screen: match the screen to the film,** in fullscreen only.
  *Match the refresh rate* (off by default) switches to 23.976 Hz, 24, 25, 50
  or a clean multiple for each film, so pans stop juddering. *Resolution*
  (Auto by default) switches up when the desktop is set lower than the film;
  *Match content* hands the TV — or a video processor — the film at its own
  size. *Turn HDR on for HDR films* (off by default) switches Windows HDR on and
  back. The film waits, paused, until the picture is back, and the screen is
  put back on leaving fullscreen, leaving the player, closing Kinema, and at the
  next launch after a crash.
- **Output check** at the top of the stats panel (`i`): picture size, HDR,
  motion, colour depth and sound — each either native, or what is holding it
  back and how to fix it, including the HDMI link's bit depth and whether the
  cable or the graphics driver is the limit.

### Changed

- **HDR reaches an HDR screen as mastered.** mpv used to adapt the picture to
  the peak brightness Windows reports for the screen — often a round figure —
  and send that; the film's own HDR10 metadata now goes to the screen, which
  tone maps it, as with a disc player.
- **An SDR screen gets Kinema's tone mapping.** mpv used to send HDR even to a
  screen with HDR off and let Windows convert it; before each film Kinema now
  asks whether the screen showing it has HDR on, and sends HDR only if so.
- **Logs keep five sessions** instead of two.

### Fixed

- **A film no longer plays silently when Windows refuses the sound** (for
  example with a half-configured Windows spatial sound): Kinema falls back to
  the Windows mixer, then to stereo, and says so on screen.
- **The stats panel's HDR row reported tone mapping for every HDR file** — it
  read a property mpv does not have. It now says passthrough, compressed, or
  tone mapped to SDR, as it happened.

### Known limitations

- **Dolby Vision** is sent as HDR10: Windows has no way to send a Dolby Vision
  signal to a TV. Profile 7/8 play their HDR10 layer; profile 5 is converted.
- **With sound through Windows, Atmos and DTS:X height sound is lost,** even
  when Windows' "Atmos for home theater" makes the receiver show Atmos — that is
  Windows re-wrapping decoded 7.1. Only *Send sound straight to the receiver*
  keeps it.
- **Kinema cannot change the HDMI link's bit depth.** Where the Output check
  says the graphics driver is sending 8 bits, the setting is in the driver's own
  control panel.

## [0.2.0] — 2026-09-24

The result of a full review of the code, the logs and a real library — mostly
things that looked right and quietly did not happen, and the structure that let
them.

### Upgrading

- **Your library is upgraded automatically on first launch** (database version
  9 → 13), and a copy is made first, in `%APPDATA%\com.kinema.app\backups\`.
  The three most recent copies are kept.
- **Your watch history carries over**, and now belongs to the episode rather
  than to the file — see below.

### Added

- **Watch history follows the episode, not the file.** Moving or renaming a
  file, replacing it with a better copy, removing a folder and adding it back,
  or re-matching a show no longer loses what you have watched. Two copies of
  one episode are watched — or un-watched — together.
- **Detection can be stopped.** In Settings, **Detect** becomes **Stop
  detecting** while it runs, and **Scan now** becomes **Stop detection** during
  the scan's own detection. Seasons already finished are kept. Closing Kinema
  now stops a running Skiptro too; Windows used to leave it scanning, unseen,
  after the window had gone.
- **A remote's transport keys work in the player:** Play/Pause, Play, Pause,
  Stop (leaves the player), fast-forward and rewind (30 s), and the Back key
  many remotes send.
- **Settings → Developer tools → Open log folder.** Both logs now live in
  `%APPDATA%\com.kinema.app\logs\`, and the previous session's are kept
  beside them.

### Changed

- **Skip intro is offered from 0:00** whenever an intro is known, and stays
  until the intro ends — through a cold open too, where pressing it jumps to
  the end of the intro. It no longer disappears after ten seconds, and seeking
  back into the intro brings it back. Automatic mode still waits for the intro
  itself.
- **Skiptro's intro is used where Skiptro is sure of it** (confidence 0.8 and
  up). Measured on a real library, every large disagreement with Kinema's own
  analysis was one Skiptro had scored 0.70 or less; there, the analysis answers.
- **An episode counts as watched once its credits start**, not only at 94% —
  long end credits no longer leave a finished episode in Continue Watching.
- **A guessed credits start** (the last minute of a file) only ever offers Up
  next. It never skips by itself, in automatic mode either.
- **Remove in Continue Watching sticks** until you watch that show again, works
  on "Next episode" cards, and can be reached with a remote.
- **A match the matcher refused is not asked again at every launch** — only
  when you add or change a TMDB or OMDb key, the one thing that can change the
  answer.
- **Unlinking a wrong match holds it for you** in Needs attention, instead of
  the next scan matching it straight back.
- **Episodes named only `S01E01.mkv`** take the show's name from the folder
  above, and a file that still has no name goes to Needs attention instead of
  vanishing from the library.
- **Faster:** a show's episodes come from TMDB twenty seasons to a request, a
  file's audio, subtitle and chapter lists are read at once rather than one
  value at a time, and work that touches a network drive no longer freezes the
  window while the drive wakes up.
- **Nothing runs twice at once.** A second scan or detection is refused with a
  sentence saying why; a second artwork download waits its turn.
- **The player's controls open on Play**, and closing Audio & subtitles or
  Stats returns the focus ring to the button that opened it.
- **Settings works with a held remote key:** the focus ring scrolls into view,
  text fields let go of the cursor when you move on, and holding a key no
  longer sends focus the wrong way.
- **Intros and credits are now detected automatically.** A season dropped into a
  watched folder used to appear in the library immediately and then play with no
  Skip button, because both local detectors only ever ran from a button in
  Settings — the one screen you do not visit before you know something is wrong.
  Every scan that finds new episodes now goes on to detect their markers.
  Skiptro runs whenever it is installed and something new arrived; the built-in
  ffmpeg analysis runs unless it is switched off, under **Settings → Intro and
  credits markers → Built in**, since it is the slow one. Neither can fail a
  scan: a Skiptro that is not installed says nothing, one that has gone missing
  says so under the scan summary, and everything else carries on.
- ffmpeg now runs at below-normal priority, so an analysis triggered by a scan
  cannot compete with an episode being played at the same time.
- Settings no longer describes TheIntroDB as "asked once per episode", which
  read as though the app would ask *you* something and left at least one user
  waiting for a dialog that does not exist. It is a background lookup and always
  was.

### Fixed

- **The window no longer shows the desktop through it** in the moment between
  pressing Play and the picture arriving.
- **A resumed episode opens at its position** instead of playing its opening
  first and then jumping.
- **The Skip button could be missing for a whole episode** if the episode
  loaded at the wrong instant after launch.
- **The remote could go dead** after launch and after leaving the player.
- **The detail page lists each episode once**, shows files for episodes the
  provider does not list, and treats a double-episode file (`S01E01E02`) as
  both of its episodes — for Up next too.
- **A download still being written is not marked watched.**
- **Touching a file no longer undoes its match.** A changed date or size used
  to send it back through the matcher, undoing matches made by hand.
- **Pressing Next twice while an episode was loading** could take the wrong
  episode's position for the new one.
- An NFO file's bare `<id>` is no longer read as a TMDB id.
- Titles with no trailer are no longer looked up again at every launch.
- TVmaze's rate limit is respected, and a "too many requests" reply is waited
  out instead of landing the show in Needs attention.
- Logos and cast photos found during a scan are downloaded in that scan, not
  the next.
- The built-in analysis only believes an intro heard in at least two *other*
  episodes; one episode matching twice used to count as both.
- **A part-downloaded episode no longer stays "watched" once it finishes.** An
  incomplete MKV plays — the container streams happily from a partial file —
  reports a wrong duration, reaches its short end and was marked complete. That
  flag survived the rest of the file arriving, so the episode silently dropped
  out of Continue Watching and was never offered again. Watch state is now
  cleared when a file's **size** changes, never merely its timestamp: an mtime
  moves when files are copied between drives or a NAS touches them, and
  clearing on that would let moving a library wipe every tick in it.
- **A file replaced since the last scan no longer keeps the old file's intro and
  credits markers.** The cache key covered every source but not the video.
- **A season that is still downloading is no longer re-analysed on every
  launch.** One growing file made the whole season stale, and analysis has to
  compare episodes against each other — so it re-read the lot each time, for an
  answer about to be discarded. The automatic pass now waits for files to stop
  changing and says how many it is waiting for; the Detect button still runs
  immediately.

### Security

- **The window has a content security policy:** it runs only Kinema's own
  code. Anything the policy refuses is written to `app.log`.

## [0.1.0] — 2026-08-08

First public release.

### Added

- **A first-run panel.** An empty library now offers the two things it needs —
  a folder and a TMDB key — as controls, with a link to where a free key comes
  from, instead of a sentence pointing at Settings.
- **A controls overlay**, on `?`, on a button in the top bar and on one in the
  player. It documents the control scheme for the first time inside the app,
  including that **Up** is what lets a remote reach subtitles, audio tracks,
  the stats panel and fullscreen at all.
- MIT licence, and a `NOTICE.md` covering libmpv (LGPL), guessit-js (LGPL-3),
  TMDB and TVmaze attribution, TheIntroDB's terms, and the provenance of the
  intro-detection method.
- TMDB and TVmaze attribution in Settings, with TMDB's logo, as their terms
  require.
- A README written for someone who has never seen the project, plus
  `CONTRIBUTING.md`, `SECURITY.md` and a code of conduct.

### Changed

- **Renamed from "Personal Netflix" to Kinema.** The bundle identifier changed
  with it, so the app now stores its library in
  `%APPDATA%\com.kinema.app\`. Anyone upgrading from a pre-release build must
  rename the old `com.personalnetflix.app` folder, or the library will look
  empty.
- **Settings is written for the person using it**, not the person who built it.
  The frame-timing help was one paragraph containing *24p judder, 3:2 cadence,
  resampling, bitstream passthrough, TrueHD, DTS:X, AVR* and *PCM*, and
  documented a feature that does not exist; it is now two sentences saying what
  to try. `SMB`, `overscan`, `10-foot`, `sidecar`, `PATH`, `ffprobe` and `NFO`
  are gone or explained. **Skip intros** is now **Skip intros and credits**,
  which is what it always did.
- **Skiptro is explained and linked.** It was named in three places and never
  once described, and the section now opens by saying most people can skip it.
- Items in **Needs attention** lead with a plain sentence about what to do; the
  scorer's own wording is kept underneath for anyone who wants it.
- **Provider keys moved from sixth of eight sections in Settings to second**,
  and they now save themselves as you type. The old **Save keys** button was
  the only control on the page that did not apply on change, so typing a key
  and navigating away lost it.
- Both key fields are masked. This screen is routinely on a television.
- The design documents moved to `docs/`, and `HANDOVER.md` became
  `docs/ROADMAP.md`.
- Continuous integration on Windows: type-check, lint, frontend build and Rust
  tests on every push.
- A release workflow producing a portable ZIP with a published SHA-256.

### Removed

- `src/spike/PlayerSpike.tsx`, the Phase 0 mpv harness, and its styles. It had
  been unreachable from the UI for a long time. `docs/ROADMAP.md` says how to
  get it back from git history if you have an HDR display and want it.

### Fixed

- **Settings claimed detection results were "written next to your video
  files".** That stopped being true when sidecar export was turned off, and it
  is the wrong thing to be wrong about for anyone watching what lands on a NAS.
- The Tauri bundler is switched off. It had been configured to install the
  native playback libraries into a `lib/` subfolder, which produces an app that
  installs and launches normally and then fails the moment you press Play, with
  nothing written to either log. No installer was ever shipped from it.
- Removed a dead entry allowing requests to `api.mdblist.com`, which nothing had
  called since that provider was dropped.

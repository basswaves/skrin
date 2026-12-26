package com.kinema.app

import android.app.Activity
import android.app.ActivityManager
import android.app.ApplicationExitInfo
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Color
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.Process
import android.os.SystemClock
import android.util.Log
import android.view.Gravity
import android.view.PixelCopy
import android.view.View
import android.view.ViewGroup
import android.webkit.WebView
import android.widget.TextView
import java.io.File
import kotlin.concurrent.thread

/**
 * A start as Android's side sees it: its steps, in a file, and words on the
 * screen when it takes long (GitHub #86).
 *
 * Skrin's log opens only once the library's folder is known, and nothing is on
 * screen until the page is. A start held up before either was a black screen that
 * left no trace. `startup.rs` puts these steps into the log: this start's, and
 * those of an earlier one that never got as far as a picture.
 */
object StartNote {
  private const val NOTE = "start-steps.txt"
  private const val UNFINISHED = "start-steps.unfinished.txt"
  private const val EXITS = "last-exits.txt"

  /** Quiet this long, so an ordinary start shows no words at all. */
  private const val WORDS_AFTER_MS = 4_000L
  private const val LONG_AFTER_MS = 20_000L

  private var begun = false
  private var shown = false
  private var words: TextView? = null
  private val main = Handler(Looper.getMainLooper())

  /** The window is being made: a new start, unless this process has had one. */
  fun begin(activity: Activity) {
    if (begun) return
    begun = true
    val dir = activity.dataDir
    runCatching {
      val note = File(dir, NOTE)
      // A page can report "drawn" and still leave Android a single colour.
      if (note.exists()) {
        val lines = note.readLines()
        if (lines.none { it.endsWith(" drawn") } || lines.any { it.contains(" restart offered: ") }) {
          note.renameTo(File(dir, UNFINISHED))
        }
      }
      val age = SystemClock.elapsedRealtime() - Process.getStartElapsedRealtime()
      note.writeText("${System.currentTimeMillis() - age} process started\n")
    }
    val bits = if (Process.is64Bit()) 64 else 32
    step(activity, "window being made (Android API ${Build.VERSION.SDK_INT}, build ${Build.ID}, " +
      "${Build.MODEL}, ${Build.DEVICE}, ${Build.HARDWARE}, $bits-bit)")
    thread(name = "skrin-exits", priority = Thread.MIN_PRIORITY) { runCatching { noteExits(activity) } }
  }

  /** Asking for the WebView package before the WebView exists can itself start it. */
  fun webReady(activity: Activity) {
    val version = if (Build.VERSION.SDK_INT >= 26) {
      runCatching { WebView.getCurrentWebViewPackage()?.versionName }.getOrNull()
    } else null
    val size = activity.resources.displayMetrics
    step(activity, "web engine ready; loading the page (WebView ${version ?: "unknown"}, " +
      "${size.widthPixels}x${size.heightPixels}, window accelerated: ${activity.window.decorView.isHardwareAccelerated})")
  }

  /** Save even a page that said "drawn" if its window stayed blank. */
  fun trouble(activity: Activity, why: String) {
    step(activity, "restart offered: $why")
    // Binder can itself be slow under pressure. Never delay the restart button for it.
    thread(name = "skrin-start-memory") {
      runCatching {
        val manager = activity.getSystemService(ActivityManager::class.java) ?: return@runCatching
        val info = ActivityManager.MemoryInfo()
        manager.getMemoryInfo(info)
        val mb = 1024 * 1024
        val fact = "available ${info.availMem / mb} MiB, low at ${info.threshold / mb} MiB, low: ${info.lowMemory}"
        step(activity, fact)
      }
    }
  }

  fun step(context: Context, what: String) {
    Log.i("Kinema", "start: $what")
    runCatching { File(context.dataDir, NOTE).appendText("${System.currentTimeMillis()} $what\n") }
  }

  // ---- the words

  fun showWords(activity: Activity) {
    if (shown) return
    shown = true
    val view = TextView(activity).apply {
      text = "Skrin is starting…"
      setTextColor(Color.WHITE)
      textSize = 20f
      gravity = Gravity.CENTER
      visibility = View.INVISIBLE
      isFocusable = false
    }
    words = view
    activity.addContentView(view, full())
    main.postDelayed({ words?.visibility = View.VISIBLE }, WORDS_AFTER_MS)
    main.postDelayed({
      words?.text = "Skrin is starting…\n\nStill waiting for Android to open Skrin's page."
    }, LONG_AFTER_MS)
  }

  /** Tauri puts the page in the window's place, words and all: back they go, behind it. */
  fun behindPage(activity: Activity) {
    main.post {
      val view = words ?: return@post
      if (view.parent != null) return@post
      activity.findViewById<ViewGroup>(android.R.id.content)?.addView(view, 0, full())
    }
  }

  /** The page runs and speaks for itself. Gone for good: a film shows through the page. */
  fun pageRuns() {
    main.post {
      (words?.parent as? ViewGroup)?.removeView(words)
      words = null
    }
  }

  /**
   * What is in Skrin's window as Android has it: a page can have drawn and the
   * screen still be black. Told in words for the log; `null` where Android cannot
   * be asked (before 8). Only a page with nothing playing: a film is on a surface
   * of its own, which this does not see.
   */
  fun picture(activity: Activity, tell: (String?) -> Unit) {
    val view = activity.window.decorView
    if (Build.VERSION.SDK_INT < 26) return tell(null)
    if (view.width == 0 || view.height == 0) return tell("no window")
    val small = Bitmap.createBitmap(96, 54, Bitmap.Config.ARGB_8888)
    try {
      PixelCopy.request(activity.window, small, { answer ->
        tell(if (answer == PixelCopy.SUCCESS) inWords(small) else "not told ($answer)")
      }, main)
    } catch (e: IllegalArgumentException) {
      // Android's answer for a window it has nothing of yet.
      tell("nothing drawn: ${e.message}")
    }
  }

  private fun inWords(picture: Bitmap): String {
    val dots = IntArray(picture.width * picture.height)
    picture.getPixels(dots, 0, picture.width, 0, 0, picture.width, picture.height)
    // Text alone is a few dots on a page of one colour, and still a picture.
    val one = dots[0]
    return if (dots.all { it == one }) "one colour, ${String.format("#%08x", one)}" else "a picture"
  }

  private fun full() =
    ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)

  // ---- how Skrin ended before

  /**
   * Android 11 and later remember why an app's processes ended, and for one that
   * did not answer, what its main thread was doing. Calls only, no file names.
   */
  private fun noteExits(context: Context) {
    if (Build.VERSION.SDK_INT < 30) return
    val manager = context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
    val lines = mutableListOf<String>()
    for (exit in manager.getHistoricalProcessExitReasons(context.packageName, 0, 5)) {
      if (exit.processName != context.packageName) continue
      lines += "${exit.timestamp / 1000} ${nameOf(exit.reason)} (${exit.description ?: "no more said"})".replace('\n', ' ')
      if (exit.reason == ApplicationExitInfo.REASON_ANR) lines += mainThread(exit)
    }
    File(context.dataDir, EXITS).writeText(lines.take(60).joinToString("\n"))
  }

  private fun mainThread(exit: ApplicationExitInfo): List<String> =
    exit.traceInputStream?.bufferedReader()?.useLines { all ->
      all.dropWhile { !it.startsWith("\"main\"") }.takeWhile { it.isNotBlank() }
        .map { it.trim() }.filter { it.startsWith("at ") || it.startsWith("native:") || it.startsWith("- ") }
        .take(25).map { "  $it" }.toList()
    } ?: emptyList()

  private fun nameOf(reason: Int) = when (reason) {
    ApplicationExitInfo.REASON_ANR -> "did not answer"
    ApplicationExitInfo.REASON_CRASH -> "crashed"
    ApplicationExitInfo.REASON_CRASH_NATIVE -> "crashed (native)"
    ApplicationExitInfo.REASON_LOW_MEMORY -> "ended for memory"
    ApplicationExitInfo.REASON_USER_REQUESTED -> "stopped by the user"
    ApplicationExitInfo.REASON_EXIT_SELF -> "closed itself"
    ApplicationExitInfo.REASON_SIGNALED -> "ended by a signal"
    else -> "reason $reason"
  }
}

package com.kinema.app

import android.app.AlertDialog
import android.os.Handler
import android.os.Looper
import android.webkit.WebView

/**
 * A renderer can stay alive and never run another line of starting.ts (#86).
 * In that case neither its timers nor PageGone can help. Ask from Android,
 * without going through Skrin's IPC. Never restart a slow device on a timer.
 *
 * Normally the page confirms its first picture (Media3Plugin.onScreen) and
 * cancels this before the first check. All calls are on the UI thread.
 */
class OpeningPage(private val activity: MainActivity, private val view: WebView) {
  private val main = Handler(Looper.getMainLooper())
  private var stopped = false
  private var dialog: AlertDialog? = null

  init {
    main.postDelayed({ checkPage() }, 20_000L)
  }

  fun stop() {
    stopped = true
    main.removeCallbacksAndMessages(null)
    dialog?.dismiss()
    dialog = null
  }

  private fun inFront() = view.isShown && activity.hasWindowFocus() &&
    !activity.isFinishing && !activity.isDestroyed

  private fun checkPage() {
    if (stopped) return
    if (!inFront()) {
      main.postDelayed({ checkPage() }, 20_000L)
      return
    }
    val timeout = Runnable { offerRestart("no reply from the page in 15 s") }
    main.postDelayed(timeout, 15_000L)
    // Only a fixed status, never the text on the page or any library data.
    view.evaluateJavascript("document.readyState") {
      main.removeCallbacks(timeout)
      if (stopped) return@evaluateJavascript
      // A live page can still be invisible. Ask Android twice, giving the
      // compositor a chance to paint again in between.
      checkPicture(false)
    }
  }

  private fun checkPicture(again: Boolean) {
    if (stopped) return
    StartNote.picture(activity) { picture ->
      if (stopped) return@picture
      if (picture?.startsWith("one colour") != true) {
        activity.pageShown()
      } else if (again) {
        offerRestart("page answered but the window stayed $picture")
      } else {
        view.invalidate()
        main.postDelayed({ checkPicture(true) }, 15_000L)
      }
    }
  }

  private fun offerRestart(why: String) {
    if (stopped || dialog != null) return
    if (!inFront()) {
      main.postDelayed({ checkPage() }, 20_000L)
      return
    }
    StartNote.trouble(activity, why)
    dialog = AlertDialog.Builder(activity)
      .setTitle("Skrin is taking longer than usual")
      .setMessage("If the screen stays blank, you can restart Skrin here. Your library and progress will be kept.")
      .setPositiveButton("Restart Skrin") { _, _ -> PageGone.restart(activity) }
      .setNegativeButton("Keep waiting", null)
      .setOnDismissListener {
        dialog = null
        if (!stopped) main.postDelayed({ checkPage() }, 60_000L)
      }
      .show()
  }
}

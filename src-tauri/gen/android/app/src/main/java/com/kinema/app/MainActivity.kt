package com.kinema.app

import android.os.Bundle
import android.view.KeyEvent
import android.view.ViewGroup
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.lifecycle.ProcessLifecycleOwner

class MainActivity : TauriActivity() {
  private var opening: OpeningPage? = null

  fun pageShown() {
    opening?.stop()
    opening = null
  }

  override fun onDestroy() {
    pageShown()
    super.onDestroy()
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    StartNote.begin(this)
    super.onCreate(savedInstanceState)
    StartNote.step(this, "window made; waiting for the web engine")
    StartNote.showWords(this)
    // Tauri defines the observer that tells plugins Kinema left the screen
    // or came back (onStop, onResume), and never registers it (2.11), so
    // the player kept playing behind the home screen. Adding it twice is
    // harmless if a later Tauri does it too.
    ProcessLifecycleOwner.get().lifecycle.addObserver(TauriLifecycleObserver)
  }

  // The remote's OK, sent on as Shift+Enter. On a text field Android's
  // WebView keeps OK for itself, to bring up the system's keyboard — which a
  // field holding it back until asked (src/ui/typing.ts) then never did — so
  // the page never heard it. Enter is Enter to everything on the page
  // (buttons, the spatial library); the Shift lets a field tell OK from the
  // on-screen keyboard's own Enter, which never has it: OK on a field opens
  // the keyboard, the keyboard's Enter moves on. (The keypad's Enter was
  // tried first: Android 9's WebView gives it no key code at all.)
  override fun dispatchKeyEvent(event: KeyEvent): Boolean {
    if (event.keyCode != KeyEvent.KEYCODE_DPAD_CENTER) return super.dispatchKeyEvent(event)
    return super.dispatchKeyEvent(
      KeyEvent(
        event.downTime, event.eventTime, event.action, KeyEvent.KEYCODE_ENTER, event.repeatCount,
        event.metaState or KeyEvent.META_SHIFT_ON or KeyEvent.META_SHIFT_LEFT_ON,
        event.deviceId, event.scanCode, event.flags, event.source
      )
    )
  }

  // The page takes the remote's keys from the first press. Android gives the
  // WebView focus only once an arrow key has gone looking for something to
  // focus, so until then OK did nothing at all.
  override fun onWebViewCreate(webView: WebView) {
    StartNote.webReady(this)
    StartNote.behindPage(this)
    pageShown()
    opening = OpeningPage(this, webView)
    // Android takes touches inside a system bar before the page sees them.
    // Follow the visible bars as the phone turns or unfolds. Only the page
    // moves: the film's surface and subtitle layer still fill the window.
    ViewCompat.setOnApplyWindowInsetsListener(webView) { view, insets ->
      val safe = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
      // Unknown parent layout: leave the page as it was rather than crash.
      val lp = view.layoutParams as? ViewGroup.MarginLayoutParams ?: return@setOnApplyWindowInsetsListener insets
      if (lp.leftMargin != safe.left || lp.topMargin != safe.top ||
          lp.rightMargin != safe.right || lp.bottomMargin != safe.bottom) {
        lp.setMargins(safe.left, safe.top, safe.right, safe.bottom)
        view.layoutParams = lp
      }
      // Leave the WebView the remaining insets, including the keyboard.
      ViewCompat.onApplyWindowInsets(view, insets.inset(safe.left, safe.top, safe.right, safe.bottom))
    }
    webView.isFocusable = true
    webView.isFocusableInTouchMode = true
    webView.post { webView.requestFocus() }
  }
}

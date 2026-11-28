package com.quick.authenticator

import android.content.res.Configuration
import android.graphics.Color
import android.os.Bundle
import android.view.View
import android.view.ViewGroup
import android.view.ViewTreeObserver
import android.webkit.WebView
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat

class MainActivity : TauriActivity() {
    private data class PendingBackup(val requestId: String, val encryptedText: String)

    private var bridgeAttached = false
    private var backupWebView: WebView? = null
    private var pendingBackup: PendingBackup? = null
    private val saveBackupDocument =
        registerForActivityResult(ActivityResultContracts.CreateDocument("application/json")) { uri ->
            val backup = pendingBackup ?: return@registerForActivityResult
            pendingBackup = null
            if (uri == null) {
                reportBackupSave(backup.requestId, "cancelled")
                return@registerForActivityResult
            }
            Thread {
                val saved = runCatching {
                    val output = contentResolver.openOutputStream(uri, "wt")
                        ?: error("Could not open the selected file.")
                    output.use { it.write(backup.encryptedText.toByteArray(Charsets.UTF_8)) }
                }.isSuccess
                runOnUiThread { reportBackupSave(backup.requestId, if (saved) "saved" else "error") }
            }.start()
        }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WindowCompat.setDecorFitsSystemWindows(window, true)
    }

    override fun onPostCreate(savedInstanceState: Bundle?) {
        super.onPostCreate(savedInstanceState)
        val content = findViewById<View>(android.R.id.content)
        val nightMode = resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK
        val dark = nightMode == Configuration.UI_MODE_NIGHT_YES
        applySystemBarTheme(content, if (dark) "#111a23" else "#ffffff")

        ViewCompat.setOnApplyWindowInsetsListener(content) { view, insets ->
            val systemBars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            view.setPadding(0, systemBars.top, 0, systemBars.bottom)
            insets
        }

        // Wait for WebView to appear in the view hierarchy, then attach JS bridge
        content.viewTreeObserver.addOnGlobalLayoutListener(object : ViewTreeObserver.OnGlobalLayoutListener {
            override fun onGlobalLayout() {
                if (bridgeAttached) {
                    content.viewTreeObserver.removeOnGlobalLayoutListener(this)
                    return
                }
                val webView = findWebView(window.decorView)
                if (webView != null) {
                    bridgeAttached = true
                    backupWebView = webView
                    content.viewTreeObserver.removeOnGlobalLayoutListener(this)
                    webView.addJavascriptInterface(object {
                        @android.webkit.JavascriptInterface
                        fun setStatusBarColor(hex: String) {
                            if (hex == "#111a23" || hex == "#ffffff") {
                                runOnUiThread { applySystemBarTheme(content, hex) }
                            }
                        }

                        @android.webkit.JavascriptInterface
                        fun saveEncryptedBackup(requestId: String, name: String, contents: String) {
                            if (!requestId.matches(Regex("[0-9a-f-]{36}"))) return
                            runOnUiThread {
                                if (pendingBackup != null || contents.length > 950000 ||
                                    !contents.startsWith("{\"format\":\"quick-auth-otp-backup\",") ||
                                    !name.matches(Regex("quick-auth-[0-9]{4}-[0-9]{2}-[0-9]{2}\\.json"))
                                ) {
                                    reportBackupSave(requestId, "error")
                                    return@runOnUiThread
                                }
                                pendingBackup = PendingBackup(requestId, contents)
                                if (runCatching { saveBackupDocument.launch(name) }.isFailure) {
                                    pendingBackup = null
                                    reportBackupSave(requestId, "error")
                                }
                            }
                        }
                    }, "AndroidBridge")
                    webView.evaluateJavascript(
                        "if (document.documentElement.dataset.theme) {" +
                            " window.AndroidBridge?.setStatusBarColor(" +
                            "document.documentElement.dataset.theme === 'light' ? '#ffffff' : '#111a23'); }",
                        null
                    )
                }
            }
        })
    }

    private fun reportBackupSave(requestId: String, status: String) {
        backupWebView?.evaluateJavascript(
            "window.dispatchEvent(new CustomEvent('quick-auth-backup-saved', {detail: { id: '$requestId', status: '$status' }}));",
            null
        )
    }

    private fun applySystemBarTheme(content: View, hex: String) {
        content.setBackgroundColor(Color.parseColor(hex))
        val controller = WindowCompat.getInsetsController(window, content)
        val light = hex == "#ffffff"
        controller.isAppearanceLightStatusBars = light
        controller.isAppearanceLightNavigationBars = light
    }

    private fun findWebView(view: View): WebView? {
        if (view is WebView) return view
        if (view is ViewGroup) {
            for (i in 0 until view.childCount) {
                val found = findWebView(view.getChildAt(i))
                if (found != null) return found
            }
        }
        return null
    }
}

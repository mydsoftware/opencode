package com.opencode.browseragent

import android.webkit.WebView
import android.webkit.WebViewClient
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import org.json.JSONTokener
import kotlin.coroutines.resume

object BrowserRuntime {
    @Volatile private var view: WebView? = null

    fun attach(webView: WebView) { view = webView }

    suspend fun navigate(url: String) {
        require(url.startsWith("https://") || url.startsWith("http://")) { "Only HTTP(S) URLs are allowed" }
        withTimeout(30_000) {
            withContext(Dispatchers.Main) {
                val browser = view ?: error("Browser view is not ready")
                suspendCancellableCoroutine<Unit> { continuation ->
                    browser.webViewClient = object : WebViewClient() {
                        override fun onPageFinished(view: WebView?, url: String?) {
                            if (continuation.isActive) continuation.resume(Unit)
                        }
                    }
                    browser.loadUrl(url)
                }
            }
        }
    }

    suspend fun text(selector: String?): String = withContext(Dispatchers.Main) {
        val browser = view ?: error("Browser view is not ready")
        val expression = if (selector.isNullOrBlank()) "document.body?.innerText || ''"
            else "document.querySelector(${org.json.JSONObject.quote(selector)})?.innerText || ''"
        suspendCancellableCoroutine { continuation ->
            browser.evaluateJavascript(expression) { raw ->
                if (continuation.isActive) {
                    val decoded = runCatching { JSONTokener(raw ?: "\"\"").nextValue().toString() }.getOrDefault("")
                    continuation.resume(decoded)
                }
            }
        }
    }
}

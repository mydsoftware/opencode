package com.opencode.browseragent

import android.webkit.WebView
import kotlinx.coroutines.delay
import kotlinx.coroutines.suspendCancellableCoroutine
import org.json.JSONTokener
import java.net.InetAddress
import java.net.URI
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

object BrowserRuntime {
    @Volatile var webView: WebView? = null
    fun attach(view: WebView) { webView = view }
    fun detach(view: WebView) { if (webView === view) webView = null }

    fun safeUrl(raw: String): Boolean = runCatching {
        val uri = URI(raw)
        require(uri.scheme == "https")
        val host = uri.host ?: error("Missing host")
        require(host != "localhost" && !host.endsWith(".localhost") && !host.endsWith(".local") && !host.endsWith(".internal"))
        InetAddress.getAllByName(host).all { address ->
            !address.isAnyLocalAddress && !address.isLoopbackAddress &&
                !address.isLinkLocalAddress && !address.isSiteLocalAddress && !address.isMulticastAddress &&\n                !address.hostAddress.lowercase().startsWith("fc") && !address.hostAddress.lowercase().startsWith("fd")
        }
    }.getOrDefault(false)

    suspend fun navigate(url: String) {
        val view = webView ?: error("Open the Android agent browser before sending tasks")
        view.post { view.loadUrl(url) }
        delay(1800)
    }

    suspend fun evaluate(script: String): Any? {
        val view = webView ?: error("Open the Android agent browser before sending tasks")
        return suspendCancellableCoroutine { continuation ->
            view.post {
                if (!continuation.isActive) return@post
                view.evaluateJavascript(script) { raw ->
                    if (!continuation.isActive) return@evaluateJavascript
                    try { continuation.resume(JSONTokener(raw ?: "null").nextValue()) }
                    catch (error: Throwable) { continuation.resumeWithException(error) }
                }
            }
        }
    }
}

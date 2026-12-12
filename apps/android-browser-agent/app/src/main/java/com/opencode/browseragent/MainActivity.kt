package com.opencode.browseragent

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.view.ViewGroup
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import java.io.ByteArrayInputStream
import java.net.InetAddress
import java.net.URI

object AgentPrefs {
    fun get(context: Context) = EncryptedSharedPreferences.create(
        context,
        "browser-agent-secrets",
        MasterKey.Builder(activity).setKeyScheme(MasterKey.KeyScheme.AES256_GCM).build(),
        EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
        EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
    )
}

class MainActivity : Activity() {
    private lateinit var server: EditText
    private lateinit var pairCode: EditText
    private lateinit var status: TextView
    private lateinit var browser: WebView

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val prefs = AgentPrefs.get(this)
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(24, 28, 24, 24)
        }
        status = TextView(this).apply { text = "نشانی سرویس و کد یک‌بارمصرف داشبورد را وارد کنید." }
        server = EditText(this).apply {
            hint = "https://server.example"
            setText(prefs.getString("server", ""))
        }
        pairCode = EditText(this).apply { hint = "کد جفت‌سازی پنج‌دقیقه‌ای" }
        val connect = Button(this).apply {
            text = "جفت‌سازی و اتصال"
            setOnClickListener {
                val url = server.text.toString().trim().trimEnd('/')
                if (!url.startsWith("https://")) {
                    status.text = "برای اتصال شبکه‌ای، نشانی HTTPS لازم است."
                    return@setOnClickListener
                }
                prefs.edit().putString("server", url).apply()
                startForegroundService(
                    Intent(this@MainActivity, BrowserAgentService::class.java)
                        .putExtra("server", url)
                        .putExtra("pairCode", pairCode.text.toString().trim())
                )
                status.text = "سرویس در حال اتصال است؛ وضعیت آن در اعلان‌های اندروید نمایش داده می‌شود."
            }
        }
        val resume = Button(this).apply {
            text = "اتصال با دستگاه جفت‌شده"
            setOnClickListener {
                val url = server.text.toString().trim().trimEnd('/')
                if (!url.startsWith("https://")) {
                    status.text = "برای اتصال شبکه‌ای، نشانی HTTPS لازم است."
                    return@setOnClickListener
                }
                startForegroundService(Intent(this@MainActivity, BrowserAgentService::class.java).putExtra("server", url))
                status.text = "در حال اتصال با توکن رمزگذاری‌شده ذخیره‌شده…"
            }
        }
        browser = WebView(this).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.safeBrowsingEnabled = true
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
                    !BrowserRuntime.safeUrl(request.url.toString())
                override fun onPageFinished(view: WebView, url: String) {
                    super.onPageFinished(view, url)
                    BrowserRuntime.pageFinished(view)
                }
                override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
                    if (BrowserRuntime.safeResourceUrl(request.url.toString())) return null
                    return WebResourceResponse("text/plain", "utf-8", 403, "Blocked", emptyMap(), ByteArrayInputStream(ByteArray(0)))
                }
            }
            loadUrl("https://example.org")
        }
        BrowserRuntime.attach(browser)
        root.addView(status)
        root.addView(server)
        root.addView(pairCode)
        root.addView(connect)
        root.addView(resume)
        root.addView(TextView(this).apply { text = "مرورگر اختصاصی عامل؛ از کوکی مرورگرهای دیگر استفاده نمی‌کند." })
        root.addView(browser, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        setContentView(root)
        if (!prefs.getString("deviceToken", null).isNullOrBlank()) {
            status.text = "دستگاه قبلاً جفت شده است؛ برای اتصال مجدد از دکمه دوم استفاده کنید."
        }
    }

    override fun onDestroy() {
        BrowserRuntime.webView?.let { BrowserRuntime.detach(it); it.destroy() }
        super.onDestroy()
    }
}

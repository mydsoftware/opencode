package com.opencode.browseragent

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import android.provider.Settings
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView

class MainActivity : Activity() {
    private lateinit var url: EditText
    private lateinit var token: EditText\n    private lateinit var adminToken: EditText
    private lateinit var code: EditText
    private lateinit var status: TextView

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val root = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(24, 32, 24, 24) }
        status = TextView(this).apply { text = "۱) کد جفت‌سازی را از داشبورد دریافت کنید.\n۲) دسترسی Accessibility را فقط در صورت نیاز فعال کنید." }
        url = EditText(this).apply { hint = "نشانی سرور، مانند https://your-host" }
        code = EditText(this).apply { hint = "کد جفت‌سازی" }
        token = EditText(this).apply { hint = "توکن دستگاه (پس از جفت‌سازی)" }\n        adminToken = EditText(this).apply { hint = "توکن مدیریت برای جفت‌سازی اولیه" }
        root.addView(status); root.addView(url); root.addView(code); root.addView(adminToken); root.addView(token)
        root.addView(Button(this).apply { text = "فعال‌سازی دسترسی مرورگر"; setOnClickListener { startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)) } })
        root.addView(Button(this).apply { text = "اتصال عامل"; setOnClickListener {
            val service = Intent(this@MainActivity, BrowserAgentService::class.java)
            service.putExtra("server", url.text.toString().trim())
            service.putExtra("pairCode", code.text.toString().trim())
            service.putExtra("token", token.text.toString().trim())\n            service.putExtra("adminToken", adminToken.text.toString().trim())
            startForegroundService(service)
            status.text = "عامل در حال اتصال است. برای توقف، سرویس را از تنظیمات برنامه متوقف کنید."
        } })
        val browser = WebView(this).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            webViewClient = WebViewClient()
            webChromeClient = WebChromeClient()
            loadUrl("https://example.org")
        }
        root.addView(TextView(this).apply { text = "مرورگر اختصاصی عامل (از کوکی مرورگرهای دیگر استفاده نمی‌کند)" })
        root.addView(browser, LinearLayout.LayoutParams(-1, 0, 1f))
        setContentView(root)
    }
}

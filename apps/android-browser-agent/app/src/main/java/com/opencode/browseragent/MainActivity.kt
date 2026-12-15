package com.opencode.browseragent

import android.app.Activity
import android.app.AlertDialog
import android.content.Context
import android.os.Bundle
import android.text.InputType
import android.view.View
import android.view.ViewGroup
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.AdapterView
import android.widget.ArrayAdapter
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.Spinner
import android.widget.TextView
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlin.coroutines.resume
import org.json.JSONObject
import java.io.ByteArrayInputStream

object AgentPrefs {
    fun get(context: Context) = EncryptedSharedPreferences.create(
        context,
        "browser-agent-local",
        MasterKey.Builder(context).setKeyScheme(MasterKey.KeyScheme.AES256_GCM).build(),
        EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
        EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
    )
}

class MainActivity : Activity() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private lateinit var status: TextView
    private lateinit var goal: EditText
    private lateinit var address: EditText
    private lateinit var endpoint: EditText
    private lateinit var apiKey: EditText
    private lateinit var model: EditText
    private lateinit var provider: Spinner
    private lateinit var browser: WebView

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val prefs = AgentPrefs.get(this)
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(20, 24, 20, 20)
        }
        status = TextView(this).apply {
            text = if (LocalModelManager.isInstalled(this@MainActivity)) {
                "مدل محلی روی گوشی نصب است؛ می‌توانی بدون اینترنت از آن استفاده کنی."
            } else {
                "برای هوش مصنوعی کاملاً محلی، ابتدا مدل را یک‌بار دانلود کن."
            }
        }
        provider = Spinner(this).apply {
            adapter = ArrayAdapter(
                this@MainActivity,
                android.R.layout.simple_spinner_dropdown_item,
                listOf("online", "local")
            )
            setSelection(if (prefs.getString("provider", "local") == "local") 1 else 0)
        }
        endpoint = EditText(this).apply {
            hint = "آدرس API (HTTPS)"
            setText(prefs.getString("endpoint", "https://api.openai.com/v1"))
        }
        apiKey = EditText(this).apply {
            hint = "کلید API"
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
            setText(prefs.getString("apiKey", ""))
        }
        model = EditText(this).apply {
            hint = "نام مدل آنلاین"
            setText(prefs.getString("model", "gpt-4o-mini"))
        }
        val save = Button(this).apply {
            text = "ذخیره تنظیمات مدل آنلاین"
            setOnClickListener {
                prefs.edit()
                    .putString("provider", provider.selectedItem.toString())
                    .putString("endpoint", endpoint.text.toString().trim())
                    .putString("apiKey", apiKey.text.toString())
                    .putString("model", model.text.toString().trim())
                    .apply()
                status.text = "تنظیمات رمزگذاری‌شده روی گوشی ذخیره شد."
            }
        }
        val onlineViews = listOf(endpoint, apiKey, model, save)
        val initialOnline = provider.selectedItem.toString() == "online"
        onlineViews.forEach { it.visibility = if (initialOnline) View.VISIBLE else View.GONE }
        provider.onItemSelectedListener = object : AdapterView.OnItemSelectedListener {
            override fun onItemSelected(parent: AdapterView<*>?, view: View?, position: Int, id: Long) {
                val online = parent?.getItemAtPosition(position)?.toString() == "online"
                onlineViews.forEach { it.visibility = if (online) View.VISIBLE else View.GONE }
            }
            override fun onNothingSelected(parent: AdapterView<*>?) = Unit
        }

        lateinit var downloadModel: Button
        downloadModel = Button(this).apply {
            text = "دانلود مدل محلی Qwen3 (حدود 614 مگابایت)"
            setOnClickListener {
                provider.setSelection(1)
                isEnabled = false
                status.text = "در حال اتصال و دانلود مدل؛ برنامه را نبند..."
                scope.launch {
                    try {
                        LocalModelManager.download(this@MainActivity) { downloaded, total ->
                            val percent = if (total > 0) (downloaded * 100 / total).toInt() else 0
                            status.post {
                                status.text = "دریافت مدل محلی: $percent٪ (${downloaded / (1024 * 1024)} مگابایت)"
                            }
                        }
                        status.text = "مدل محلی دانلود و سلامت آن تأیید شد. اکنون می‌توانی آفلاین کار کنی."
                        downloadModel.text = "مدل محلی نصب است"
                    } catch (error: Throwable) {
                        status.text = "دانلود مدل ناموفق بود: ${error.message ?: "خطای ناشناخته"}"
                    } finally {
                        downloadModel.isEnabled = true
                    }
                }
            }
        }

        address = EditText(this).apply { hint = "https://example.com" }
        val openAddress = Button(this).apply {
            text = "باز کردن سایت"
            setOnClickListener {
                val url = address.text.toString().trim()
                if (!BrowserRuntime.safeUrl(url)) status.text = "فقط نشانی HTTPS عمومی مجاز است."
                else scope.launch {
                    try {
                        BrowserRuntime.navigate(url)
                    } catch (error: Throwable) {
                        status.text = error.message ?: "خطا در باز کردن سایت"
                    }
                }
            }
        }
        goal = EditText(this).apply { hint = "مثلاً: عنوان صفحه را بخوان و خلاصه کن" }
        val run = Button(this).apply {
            text = "اجرای وظیفه روی همین گوشی"
            setOnClickListener {
                val selectedProvider = provider.selectedItem.toString()
                val config = ModelConfig(
                    selectedProvider,
                    endpoint.text.toString().trim(),
                    apiKey.text.toString(),
                    model.text.toString().trim()
                )
                prefs.edit()
                    .putString("provider", config.provider)
                    .putString("endpoint", config.endpoint)
                    .putString("apiKey", config.apiKey)
                    .putString("model", config.model)
                    .apply()
                isEnabled = false
                scope.launch {
                    try {
                        if (config.provider == "local" && !LocalModelManager.isInstalled(this@MainActivity)) {
                            status.text = "ابتدا مدل محلی را دانلود کن؛ بعد از آن برای اجرای هوش مصنوعی اینترنت لازم نیست."
                            return@launch
                        }
                        if (config.provider == "online" &&
                            !confirmAction("متن صفحه جاری برای ساخت برنامه به سرویس مدل آنلاین ارسال می‌شود. ادامه می‌دهید؟")
                        ) {
                            status.text = "ارسال اطلاعات صفحه لغو شد."
                            return@launch
                        }
                        LocalTaskRunner.run(
                            goal.text.toString(),
                            AgentModelFactory.create(config, this@MainActivity),
                            confirm = { message -> confirmAction(message) },
                            report = { message -> status.text = message }
                        )
                    } catch (error: Throwable) {
                        status.text = "خطا: ${error.message ?: "اجرای وظیفه ناموفق بود"}"
                    } finally {
                        isEnabled = true
                    }
                }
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
        root.addView(provider)
        root.addView(endpoint)
        root.addView(apiKey)
        root.addView(model)
        root.addView(save)
        root.addView(downloadModel)
        root.addView(address)
        root.addView(openAddress)
        root.addView(goal)
        root.addView(run)
        root.addView(TextView(this).apply {
            text = "حالت local: مدل روی گوشی اجرا می‌شود و متن صفحه به سرور هوش مصنوعی ارسال نمی‌شود."
        })
        root.addView(browser, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        setContentView(root)
    }

    private suspend fun confirmAction(message: String): Boolean =
        suspendCancellableCoroutine { continuation ->
            val dialog = AlertDialog.Builder(this)
                .setTitle("تأیید عملیات مرورگر")
                .setMessage(message)
                .setPositiveButton("تأیید") { _, _ -> if (continuation.isActive) continuation.resume(true) }
                .setNegativeButton("لغو") { _, _ -> if (continuation.isActive) continuation.resume(false) }
                .setOnCancelListener { if (continuation.isActive) continuation.resume(false) }
                .create()
            continuation.invokeOnCancellation { dialog.dismiss() }
            dialog.show()
        }

    override fun onDestroy() {
        BrowserRuntime.webView?.let { BrowserRuntime.detach(it); it.destroy() }
        scope.cancel()
        super.onDestroy()
    }
}

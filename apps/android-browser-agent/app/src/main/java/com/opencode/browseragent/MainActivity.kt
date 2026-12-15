package com.opencode.browseragent

import android.app.Activity
import android.app.AlertDialog
import android.content.Context
import android.content.Intent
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
import android.widget.ScrollView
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
                "مدل GGUF انتخاب‌شده آماده است؛ اجرای هوش مصنوعی روی گوشی انجام می‌شود."
            } else {
                "فایل مدل GGUF خودت را از حافظه گوشی انتخاب کن."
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

        val chooseModel = Button(this).apply {
            text = if (LocalModelManager.isInstalled(this@MainActivity)) "تغییر فایل مدل GGUF" else "انتخاب مدل GGUF از گوشی"
            setOnClickListener {
                provider.setSelection(1)
                val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    type = "*/*"
                }
                startActivityForResult(intent, REQUEST_GGUF_MODEL)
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
            val runButton = this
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
                runButton.isEnabled = false
                runButton.text = "در حال اجرا..."
                status.text = "در حال آماده‌سازی اجرای دستور..."
                scope.launch {
                    try {
                        if (config.provider == "local" && !LocalModelManager.isInstalled(this@MainActivity)) {
                            status.text = "ابتدا فایل GGUF خودت را انتخاب کن."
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
                        runButton.isEnabled = true
                        runButton.text = "اجرای وظیفه روی همین گوشی"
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
        // Keep the browser visible and put all controls in a scrollable panel.
        // On compact phones the previous fixed-height layout pushed the Run button
        // below the screen, making the app appear unresponsive.
        root.addView(browser, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1.2f))
        val controls = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
        }
        controls.addView(provider)
        controls.addView(endpoint)
        controls.addView(apiKey)
        controls.addView(model)
        controls.addView(save)
        controls.addView(chooseModel)
        controls.addView(address)
        controls.addView(openAddress)
        controls.addView(goal)
        controls.addView(run)
        controls.addView(TextView(this).apply {
            text = "حالت local: مدل روی گوشی اجرا می‌شود و متن صفحه به سرور هوش مصنوعی ارسال نمی‌شود."
        })
        val scroll = ScrollView(this).apply {
            isFillViewport = true
            addView(controls)
        }
        root.addView(scroll, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        setContentView(root)
    }

    @Deprecated("Use Activity Result APIs in a future UI refresh")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == REQUEST_GGUF_MODEL && resultCode == RESULT_OK) {
            val uri = data?.data ?: return
            status.text = "در حال کپی مدل به فضای خصوصی برنامه..."
            scope.launch {
                try {
                    val file = LocalModelManager.importModel(this@MainActivity, uri)
                    LlamaCppRuntime.unload()
                    provider.setSelection(1)
                    AgentPrefs.get(this@MainActivity).edit().putString("provider", "local").apply()
                    status.text = "مدل آماده شد: " + file.name + " (" + (file.length() / (1024 * 1024)) + " مگابایت). برای اجرای آفلاین آماده است."
                } catch (error: Throwable) {
                    status.text = "انتقال مدل ناموفق بود: " + (error.message ?: "خطای ناشناخته")
                }
            }
        }
    }

    companion object {
        private const val REQUEST_GGUF_MODEL = 7102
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

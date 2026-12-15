package com.opencode.browseragent

import org.json.JSONArray
import org.json.JSONObject

object LocalTaskRunner {
    suspend fun run(
        goal: String,
        provider: AgentModelProvider,
        confirm: suspend (String) -> Boolean,
        report: (String) -> Unit
    ) {
        require(goal.isNotBlank()) { "ابتدا دستور موردنظر را وارد کن." }
        report("در حال خواندن محتوای صفحه...")
        val pageText = runCatching {
            BrowserRuntime.evaluate("document.body ? document.body.innerText : ''") as? String ?: ""
        }.getOrDefault("")
        report("در حال تحلیل دستور با مدل هوش مصنوعی؛ در اجرای اول ممکن است بارگذاری مدل زمان ببرد...")
        val steps = provider.plan(goal, pageText)
        require(steps.length() in 1..30) { "مدل هیچ اقدام مجاز و قابل اجرایی پیشنهاد نکرد. دستور را دقیق‌تر بنویس." }
        report("پاسخ مدل دریافت شد؛ در حال اجرای مراحل...")
        for (index in 0 until steps.length()) {
            val step = steps.getJSONObject(index)
            when (step.getString("type")) {
                "goto" -> {
                    val url = step.getString("url")
                    require(BrowserRuntime.safeUrl(url)) { "Blocked URL: only public HTTPS websites are allowed." }
                    BrowserRuntime.navigate(url)
                }
                "click" -> {
                    val selector = step.getString("selector")
                    require(confirm("اجازه کلیک روی عنصر «$selector» داده می‌شود؟")) { "کاربر عملیات کلیک را تأیید نکرد." }
                    val quoted = JSONObject.quote(selector)
                    checked("(() => { const e=document.querySelector($quoted); if(!e) return JSON.stringify({ok:false,error:'Element not found'}); e.click(); return JSON.stringify({ok:true}) })()")
                }
                "fill" -> {
                    val selector = step.getString("selector")
                    require(confirm("اجازه ورود متن در فیلد «$selector» داده می‌شود؟")) { "کاربر ورود اطلاعات را تأیید نکرد." }
                    val quoted = JSONObject.quote(selector)
                    val value = JSONObject.quote(step.getString("value"))
                    checked("(() => { const e=document.querySelector($quoted); if(!e) return JSON.stringify({ok:false,error:'Element not found'}); if(e.type==='password') return JSON.stringify({ok:false,error:'Password fields are blocked'}); e.focus(); e.value=$value; e.dispatchEvent(new Event('input',{bubbles:true})); e.dispatchEvent(new Event('change',{bubbles:true})); return JSON.stringify({ok:true}) })()")
                }
                "text" -> {
                    val selector = JSONObject.quote(step.optString("selector", "body"))
                    val value = checked("(() => { const e=document.querySelector($selector); if(!e) return JSON.stringify({ok:false,error:'Element not found'}); return JSON.stringify({ok:true,value:e.innerText || e.value || ''}) })()")
                    report(value?.toString().orEmpty().take(4000))
                }
                "scroll" -> {
                    val x = step.optInt("x", 0)
                    val y = step.optInt("y", 500)
                    checked("(() => { window.scrollBy($x,$y); return JSON.stringify({ok:true}) })()")
                }
                else -> error("مدل یک عملیات پشتیبانی‌نشده برگرداند.")
            }
            report("مرحله ${index + 1} از ${steps.length()} انجام شد.")
        }
        report("وظیفه در همین دستگاه پایان یافت.")
    }

    private suspend fun checked(script: String): Any? {
        val raw = BrowserRuntime.evaluate(script) as? String ?: error("Browser returned an invalid result.")
        val result = JSONObject(raw)
        if (!result.optBoolean("ok")) error(result.optString("error", "Browser action failed."))
        return result.opt("value")
    }
}

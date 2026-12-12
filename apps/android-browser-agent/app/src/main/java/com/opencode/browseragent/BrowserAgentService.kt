package com.opencode.browseragent

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Intent
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import okhttp3.Call
import okhttp3.Callback
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.util.ArrayDeque
import java.util.concurrent.TimeUnit

class BrowserAgentService : Service() {
    private val client = OkHttpClient.Builder().pingInterval(25, TimeUnit.SECONDS).build()
    private val handler = Handler(Looper.getMainLooper())
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val taskMutex = Mutex()
    private val jobs = mutableMapOf<String, Job>()
    private val approvals = mutableMapOf<String, CompletableDeferred<Unit>>()
    private val pendingPackets = ArrayDeque<String>()
    private var socket: WebSocket? = null
    private var server = ""
    private var token = ""
    private var reconnectDelay = 1000L
    private var reconnectPending = false

    private fun prefs() = AgentPrefs.get(this)

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        createChannel()
        startForeground(41, notification("عامل مرورگر فعال است"))
        server = (intent?.getStringExtra("server") ?: prefs().getString("server", "") ?: "").trimEnd('/')
        token = prefs().getString("deviceToken", "") ?: ""
        val pairCode = intent?.getStringExtra("pairCode").orEmpty()
        if (!server.startsWith("https://")) { stopSelf(); return START_NOT_STICKY }
        if (token.isBlank() && pairCode.isNotBlank()) redeem(pairCode)
        else if (token.isNotBlank()) connect()
        else stopSelf()
        return START_STICKY
    }

    private fun redeem(code: String) {
        val body = JSONObject().put("code", code).put("name", Build.MODEL).put("platform", "android")
        val request = Request.Builder().url("$server/api/pair/redeem")
            .post(body.toString().toRequestBody("application/json".toMediaType())).build()
        client.newCall(request).enqueue(object : Callback {
            override fun onFailure(call: Call, e: IOException) { stopSelf() }
            override fun onResponse(call: Call, response: Response) {
                val payload = response.body?.string().orEmpty()
                if (!response.isSuccessful) { stopSelf(); return }
                token = runCatching { JSONObject(payload).getString("deviceToken") }.getOrNull().orEmpty()
                if (token.isBlank()) { stopSelf(); return }
                prefs().edit().putString("server", server).putString("deviceToken", token).apply()
                connect()
            }
        })
    }

    private fun connect() {
        if (socket != null) return
        val wsUrl = server.replaceFirst("https://", "wss://") + "/ws"
        socket = client.newWebSocket(Request.Builder().url(wsUrl).build(), object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                reconnectDelay = 1000L
                reconnectPending = false
                webSocket.send(JSONObject().put("type", "agent.auth").put("token", token).toString())
            }
            override fun onMessage(webSocket: WebSocket, text: String) {
                val packet = runCatching { JSONObject(text) }.getOrNull() ?: return
                when (packet.optString("type")) {
                    "agent.ready" -> flushPending()
                    "task.offer" -> packet.optJSONObject("task")?.let(::offer)
                    "task.approved" -> approvals[packet.optString("taskId")]?.complete(Unit)
                    "task.cancel" -> jobs[packet.optString("taskId")]?.cancel()
                }
            }
            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                socket = null
                scheduleReconnect()
            }
            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                socket = null
                scheduleReconnect()
            }
        })
    }

    private fun scheduleReconnect() {
        if (reconnectPending || token.isBlank()) return
        reconnectPending = true
        handler.postDelayed({
            reconnectPending = false
            connect()
        }, reconnectDelay)
        reconnectDelay = (reconnectDelay * 2).coerceAtMost(30_000L)
    }

    private fun offer(task: JSONObject) {
        val id = task.optString("id")
        if (id.isBlank() || jobs[id]?.isActive == true) return
        jobs[id] = scope.launch {
            try {
                taskMutex.withLock { execute(task) }
            } finally {
                jobs.remove(id)
            }
        }
    }

    private suspend fun execute(task: JSONObject) {
        val id = task.optString("id")
        val steps = task.optJSONArray("steps") ?: JSONArray()
        val output = JSONArray()
        send(JSONObject().put("type", "task.started").put("taskId", id))
        try {
            for (index in 0 until steps.length()) {
                currentCoroutineContext().ensureActive()
                val step = steps.optJSONObject(index) ?: error("Invalid task step")
                if (step.optBoolean("requiresApproval", false)) {
                    val gate = CompletableDeferred<Unit>()
                    approvals[id] = gate
                    send(JSONObject().put("type", "task.awaiting_approval").put("taskId", id))
                    gate.await()
                    approvals.remove(id)
                }
                val stepType = step.optString("type")
                when (stepType) {
                    "goto" -> {
                        val url = step.getString("url")
                        require(BrowserRuntime.safeUrl(url)) { "Android blocked a local, private, or unsupported URL" }
                        BrowserRuntime.navigate(url)
                    }
                    "click" -> {
                        val target = selectorExpression(step.getString("selector"))
                        checked("(() => { const e=$target; if(!e) return JSON.stringify({ok:false,error:'Element not found'}); e.click(); return JSON.stringify({ok:true,value:true}) })()")
                    }
                    "fill" -> {
                        val target = selectorExpression(step.getString("selector"))
                        val value = JSONObject.quote(step.getString("value"))
                        checked("(() => { const e=$target; if(!e) return JSON.stringify({ok:false,error:'Element not found'}); e.focus(); e.value=$value; e.dispatchEvent(new Event('input',{bubbles:true})); e.dispatchEvent(new Event('change',{bubbles:true})); return JSON.stringify({ok:true,value:true}) })()")
                    }
                    "text" -> {
                        val selector = step.optString("selector").ifBlank { "body" }
                        val target = selectorExpression(selector)
                        val result = checked("(() => { const e=$target; if(!e) return JSON.stringify({ok:false,error:'Element not found'}); return JSON.stringify({ok:true,value:e.innerText || e.value || ''}) })()")
                        output.put(result)
                    }
                    "scroll" -> {
                        val x = step.optInt("x", 0)
                        val y = step.optInt("y", 500)
                        checked("(() => { window.scrollBy($x,$y); return JSON.stringify({ok:true,value:true}) })()")
                    }
                    "screenshot" -> error("Screenshot is not supported by the Android WebView agent yet")
                    else -> error("Unsupported Android browser step: ${step.optString("type")}")
                }
                send(JSONObject().put("type", "task.progress").put("taskId", id).put("currentStep", index + 1))
            }
            send(JSONObject().put("type", "task.succeeded").put("taskId", id).put("result", output))
        } catch (cancelled: CancellationException) {
            send(JSONObject().put("type", "task.cancelled").put("taskId", id))
            throw cancelled
        } catch (error: Throwable) {
            send(JSONObject().put("type", "task.failed").put("taskId", id).put("error", error.message ?: "Android agent failed"))
        } finally {
            approvals.remove(id)
        }
    }

    private fun selectorExpression(selector: String): String {
        if (!selector.startsWith("text=")) return "document.querySelector(${JSONObject.quote(selector)})"
        val text = JSONObject.quote(selector.removePrefix("text="))
        return "Array.from(document.querySelectorAll('button,a,[role=button],input[type=button],input[type=submit]')).find(e => (e.innerText || e.value || '').trim() === $text)"
    }

    private suspend fun checked(script: String): Any? {
        val raw = BrowserRuntime.evaluate(script) as? String ?: error("Browser script returned no result")
        val result = JSONObject(raw)
        if (!result.optBoolean("ok")) error(result.optString("error", "Browser operation failed"))
        return result.opt("value")
    }

    @Synchronized
    private fun send(packet: JSONObject) {
        val encoded = packet.toString()
        if (socket?.send(encoded) != true) pendingPackets.addLast(encoded)
    }

    @Synchronized
    private fun flushPending() {
        while (pendingPackets.isNotEmpty()) {
            val next = pendingPackets.first()
            if (socket?.send(next) != true) return
            pendingPackets.removeFirst()
        }
    }

    private fun createChannel() {
        if (Build.VERSION.SDK_INT >= 26) {
            getSystemService(NotificationManager::class.java).createNotificationChannel(
                NotificationChannel("browser-agent", "Browser Agent", NotificationManager.IMPORTANCE_LOW)
            )
        }
    }

    private fun notification(text: String): Notification {
        val builder = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, "browser-agent") else Notification.Builder(this)
        return builder.setContentTitle("OpenCode Browser Agent").setContentText(text)
            .setSmallIcon(android.R.drawable.ic_menu_view).build()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onDestroy() {
        jobs.values.forEach { it.cancel() }
        scope.cancel()
        socket?.close(1000, "stopped")
        client.dispatcher.executorService.shutdown()
        super.onDestroy()
    }
}

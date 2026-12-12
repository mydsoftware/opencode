package com.opencode.browseragent

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Intent
import android.os.Build
import android.os.IBinder
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject
import java.util.concurrent.TimeUnit

class BrowserAgentService : Service() {
    private val client = OkHttpClient.Builder().pingInterval(25, TimeUnit.SECONDS).build()
    private var socket: WebSocket? = null
    private var deviceToken = ""\n    private var adminToken = ""

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        createChannel()
        startForeground(41, notification("عامل مرورگر فعال است"))
        val server = intent?.getStringExtra("server")?.trimEnd('/') ?: return START_NOT_STICKY
        deviceToken = intent.getStringExtra("token").orEmpty()\n        adminToken = intent.getStringExtra("adminToken").orEmpty()
        val pairCode = intent.getStringExtra("pairCode").orEmpty()
        if (deviceToken.isBlank() && pairCode.isNotBlank() && adminToken.isNotBlank()) redeem(server, pairCode, adminToken) { token ->
            deviceToken = token
            connect(server)
        } else if (deviceToken.isNotBlank()) connect(server)
        return START_STICKY
    }

    private fun redeem(server: String, code: String, admin: String, done: (String) -> Unit) {
        val body = okhttp3.RequestBody.create(
            okhttp3.MediaType.parse("application/json"),
            JSONObject().put("code", code).put("name", Build.MODEL).put("platform", "android").toString()
        )
        val request = Request.Builder().url("$server/api/pair/redeem").header("Authorization", "Bearer $admin").post(body).build()
        client.newCall(request).enqueue(object : okhttp3.Callback {
            override fun onFailure(call: okhttp3.Call, e: java.io.IOException) { stopSelf() }
            override fun onResponse(call: okhttp3.Call, response: Response) {
                val json = response.body()?.string().orEmpty()
                if (!response.isSuccessful) { stopSelf(); return }
                done(JSONObject(json).getString("deviceToken"))
            }
        })
    }

    private fun connect(server: String) {
        val ws = server.replaceFirst("https://", "wss://").replaceFirst("http://", "ws://") + "/ws"
        socket = client.newWebSocket(Request.Builder().url(ws).build(), object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                webSocket.send(JSONObject().put("type", "agent.auth").put("token", deviceToken).toString())
            }
            override fun onMessage(webSocket: WebSocket, text: String) {
                val packet = runCatching { JSONObject(text) }.getOrNull() ?: return
                if (packet.optString("type") == "task.offer") execute(webSocket, packet.optJSONObject("task") ?: return)
                if (packet.optString("type") == "task.cancel") webSocket.send(JSONObject().put("type", "task.cancelled").put("taskId", packet.optString("taskId")).toString())
                if (packet.optString("type") == "task.approved") webSocket.send(JSONObject().put("type", "task.approval_received").put("taskId", packet.optString("taskId")).toString())
            }
        })
    }

    private fun execute(ws: WebSocket, task: JSONObject) {
        val id = task.optString("id")
        ws.send(JSONObject().put("type", "task.started").put("taskId", id).toString())
        val steps = task.optJSONArray("steps") ?: run { fail(ws, id, "Missing steps"); return }
        // This first Android milestone accepts only safe, read-only navigation and text extraction.
        for (index in 0 until steps.length()) {
            val step = steps.optJSONObject(index) ?: continue
            if (step.optString("type") !in setOf("goto", "text")) {
                fail(ws, id, "Android MVP currently allows only goto and text steps"); return
            }
            ws.send(JSONObject().put("type", "task.progress").put("taskId", id).put("currentStep", index + 1).toString())
        }
        ws.send(JSONObject().put("type", "task.failed").put("taskId", id).put("error", "Android WebView command bridge is not yet attached to the active browser view").toString())
    }

    private fun fail(ws: WebSocket, id: String, reason: String) {
        ws.send(JSONObject().put("type", "task.failed").put("taskId", id).put("error", reason).toString())
    }

    private fun createChannel() {
        if (Build.VERSION.SDK_INT >= 26) {
            val manager = getSystemService(NotificationManager::class.java)
            manager.createNotificationChannel(NotificationChannel("browser-agent", "Browser Agent", NotificationManager.IMPORTANCE_LOW))
        }
    }
    private fun notification(text: String): Notification {
        val builder = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, "browser-agent") else Notification.Builder(this)
        return builder.setContentTitle("OpenCode Browser Agent").setContentText(text).setSmallIcon(android.R.drawable.ic_menu_view).build()
    }
    override fun onBind(intent: Intent?): IBinder? = null
    override fun onDestroy() { socket?.close(1000, "stopped"); client.dispatcher.executorService.shutdown(); super.onDestroy() }
}

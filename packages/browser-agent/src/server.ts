import { randomBytes, createHash, randomUUID, timingSafeEqual } from "node:crypto"
import { Store, type BrowserStep, type BrowserTask } from "./store"

const adminToken = process.env.BROWSER_AGENT_ADMIN_TOKEN
if (!adminToken || adminToken.length < 24) {
  throw new Error("Set BROWSER_AGENT_ADMIN_TOKEN to a random secret of at least 24 characters.")
}
const port = Number(process.env.BROWSER_AGENT_PORT ?? 8787)
const host = process.env.BROWSER_AGENT_HOST ?? "127.0.0.1"
const allowedOrigin = process.env.BROWSER_AGENT_CORS_ORIGIN ?? "http://localhost:4096"
const store = new Store()
const sockets = new Map<string, ServerWebSocket<{ deviceId?: string }>>()
const hash = (value: string) => createHash("sha256").update(value).digest("hex")
const safeEqual = (a: string, b: string) => {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}
const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { "Access-Control-Allow-Origin": allowedOrigin, "Access-Control-Allow-Headers": "Authorization, Content-Type", "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Vary": "Origin" } })
const readJson = async (request: Request) => {
  try { return await request.json() as Record<string, unknown> } catch { return null }
}
const admin = (request: Request) => {
  const value = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? ""
  return safeEqual(value, adminToken)
}
const validSteps = (steps: unknown): steps is BrowserStep[] => Array.isArray(steps) && steps.length > 0 &&
  steps.length <= 40 && steps.every((step: any) => {
    if (!step || typeof step !== "object") return false
    if (step.type === "goto") return typeof step.url === "string" && step.url.length <= 2048
    if (step.type === "click" || step.type === "fill") return typeof step.selector === "string" &&
      step.selector.length > 0 && step.selector.length <= 500 &&
      (step.requiresApproval === undefined || typeof step.requiresApproval === "boolean") &&
      (step.type !== "fill" || (typeof step.value === "string" && step.value.length <= 10000))
    if (step.type === "scroll") return [step.x, step.y].every(v => v === undefined || (Number.isFinite(v) && Math.abs(v) <= 5000))
    if (step.type === "text") return step.selector === undefined || (typeof step.selector === "string" && step.selector.length <= 500)
    return step.type === "screenshot"
  })

const server = Bun.serve<{ deviceId?: string }>({
  hostname: host,
  port,
  fetch: async (request, server) => {
    const url = new URL(request.url)
    const origin = request.headers.get("origin")
    if (origin && origin !== allowedOrigin) return json({ error: "Origin not allowed" }, 403)
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: {
        "Access-Control-Allow-Origin": allowedOrigin,
        "Access-Control-Allow-Headers": "Authorization, Content-Type",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Vary": "Origin",
      } })
    }
    if (url.pathname === "/health") return json({ ok: true, service: "opencode-browser-agent", version: 1 })

    if (url.pathname === "/ws") {
      if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") return json({ error: "WebSocket required" }, 426, request)
      if (!server.upgrade(request, { data: {} })) return json({ error: "Upgrade failed" }, 400, request)
      return undefined
    }

    if (url.pathname === "/api/pair/redeem" && request.method === "POST") {
      const body = await readJson(request)
      if (!body || typeof body.code !== "string" || typeof body.name !== "string" ||
        !["windows", "android"].includes(String(body.platform))) return json({ error: "Invalid pairing request" }, 400, request)
      const deviceToken = randomBytes(32).toString("base64url")
      const deviceId = randomUUID()
      const accepted = store.redeemPairCode(hash(body.code), {
        id: deviceId, name: body.name.slice(0, 80), platform: String(body.platform), tokenHash: hash(deviceToken),
      })
      if (!accepted) return json({ error: "Pairing code is invalid, expired, or already used" }, 400, request)
      return json({ deviceId, deviceToken }, 200, request)
    }

    if (!admin(request)) return json({ error: "Unauthorized" }, 401, request)

    if (url.pathname === "/api/pair" && request.method === "POST") {
      const code = randomBytes(18).toString("base64url")
      store.addPairCode(hash(code), Date.now() + 5 * 60_000)
      return json({ code, expiresInSeconds: 300 }, 200, request)
    }
    if (url.pathname === "/api/devices" && request.method === "GET") return json(store.listDevices(), 200, request)
    if (url.pathname === "/api/tasks" && request.method === "GET") return json(store.listTasks(), 200, request)
    if (url.pathname === "/api/tasks" && request.method === "POST") {
      const body = await readJson(request)
      if (!body || typeof body.deviceId !== "string" || typeof body.goal !== "string" ||
        !body.goal.trim() || body.goal.length > 2000 || !validSteps(body.steps)) {
        return json({ error: "Expected deviceId, goal and 1-40 valid browser steps" }, 400, request)
      }
      const device = (store.listDevices() as any[]).find(item => item.id === body.deviceId)
      if (!device) return json({ error: "Unknown device" }, 404, request)
      const task: BrowserTask = {
        id: randomUUID(), deviceId: device.id, goal: body.goal, steps: body.steps,
        state: "queued", currentStep: 0, createdAt: Date.now(), updatedAt: Date.now(),
      }
      store.createTask(task)
      const socket = sockets.get(device.id)
      socket?.send(JSON.stringify({ type: "task.offer", task }))
      return json(task, 201, request)
    }
    const match = url.pathname.match(/^\/api\/tasks\/([^/]+)(?:\/(approve|cancel|events))?$/)
    if (match) {
      const [, id, action] = match
      const task = store.getTask(id)
      if (!task) return json({ error: "Task not found" }, 404, request)
      if (!action && request.method === "GET") return json(task, 200, request)
      if (action === "events" && request.method === "GET") return json(store.events(id), 200, request)
      if (action === "approve" && request.method === "POST") {
        if (task.state !== "awaiting_approval") return json({ error: "Task is not waiting for approval" }, 409, request)
        store.updateTask(id, { state: "running" })
        store.event(id, "task.approved", {})
        sockets.get(task.deviceId)?.send(JSON.stringify({ type: "task.approved", taskId: id }))
        return json({ ok: true }, 200, request)
      }
      if (action === "cancel" && request.method === "POST") {
        if (["succeeded", "failed", "cancelled"].includes(task.state)) return json({ error: "Task is already finished" }, 409, request)
        store.updateTask(id, { state: "cancelled" })
        sockets.get(task.deviceId)?.send(JSON.stringify({ type: "task.cancel", taskId: id }))
        return json({ ok: true }, 200, request)
      }
    }
    return json({ error: "Not found" }, 404, request)
  },
  websocket: {
    open(socket) {},
    message(socket, message) {
      let packet: any
      try { packet = JSON.parse(String(message)) } catch { socket.close(1003, "Invalid JSON"); return }
      if (!socket.data.deviceId) {
        if (packet.type !== "agent.auth" || typeof packet.token !== "string") {
          socket.close(1008, "Authentication required"); return
        }
        const device = store.deviceByTokenHash(hash(packet.token))
        if (!device) { socket.close(1008, "Invalid device token"); return }
        socket.data.deviceId = device.id
        sockets.set(device.id, socket)
        store.touchDevice(device.id)
        socket.send(JSON.stringify({ type: "agent.ready", deviceId: device.id }))
        for (const task of store.queuedTasks(device.id)) socket.send(JSON.stringify({ type: "task.offer", task }))
        return
      }
      const deviceId = socket.data.deviceId
      store.touchDevice(deviceId)
      if (packet.type === "task.started" && typeof packet.taskId === "string") {
        const task = store.getTask(packet.taskId)
        if (task?.deviceId === deviceId && task.state === "queued") store.updateTask(task.id, { state: "running" })
      }
      if (packet.type === "task.progress" && typeof packet.taskId === "string" && Number.isInteger(packet.currentStep)) {
        const task = store.getTask(packet.taskId)
        if (task?.deviceId === deviceId && task.state === "running") {
          store.updateTask(task.id, { currentStep: packet.currentStep })
          store.event(task.id, "step.progress", packet)
        }
      }
      if (["task.succeeded", "task.failed", "task.cancelled", "task.awaiting_approval"].includes(packet.type) && typeof packet.taskId === "string") {
        const task = store.getTask(packet.taskId)
        if (!task || task.deviceId !== deviceId) return
        const state = packet.type === "task.succeeded" ? "succeeded" :
          packet.type === "task.failed" ? "failed" : packet.type === "task.cancelled" ? "cancelled" : "awaiting_approval"
        store.updateTask(task.id, { state, ...(packet.result !== undefined ? { result: packet.result } : {}),
          ...(typeof packet.error === "string" ? { error: packet.error.slice(0, 1000) } : {}) })
      }
    },
    close(socket) {
      if (socket.data.deviceId && sockets.get(socket.data.deviceId) === socket) sockets.delete(socket.data.deviceId)
    },
  },
})

console.log(`Browser Agent API listening on http://${host}:${server.port}`)

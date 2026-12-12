import { lookup } from "node:dns/promises"
import { chromium, type BrowserContext, type Page } from "playwright"

const serverUrl = process.env.BROWSER_AGENT_URL
const deviceToken = process.env.BROWSER_AGENT_DEVICE_TOKEN
const deviceName = process.env.BROWSER_AGENT_NAME ?? "Windows Browser"
if (!serverUrl || !deviceToken) throw new Error("Set BROWSER_AGENT_URL and BROWSER_AGENT_DEVICE_TOKEN.")
const wsUrl = new URL("/ws", serverUrl)
wsUrl.protocol = wsUrl.protocol === "https:" ? "wss:" : "ws:"
let socket: WebSocket | undefined
let reconnectDelay = 1000
let reconnectTimer: ReturnType<typeof setTimeout> | undefined
let stopped = false
let authenticated = false
const pendingPackets: unknown[] = []
let context: BrowserContext | undefined
let page: Page | undefined
let activeTask: string | undefined
let cancelled = false

const send = (packet: unknown) => {
  if (authenticated && socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(packet))
  else pendingPackets.push(packet)
}
const connect = () => {
  if (stopped || (socket && [WebSocket.CONNECTING, WebSocket.OPEN].includes(socket.readyState))) return
  authenticated = false
  socket = new WebSocket(wsUrl)
  const current = socket
  current.addEventListener("open", () => {
    reconnectDelay = 1000
    current.send(JSON.stringify({ type: "agent.auth", token: deviceToken, name: deviceName }))
  })
  current.addEventListener("message", event => {
    let packet: any
    try { packet = JSON.parse(String(event.data)) } catch { return }
    if (packet.type === "agent.ready") {
      authenticated = true
      while (pendingPackets.length && current.readyState === WebSocket.OPEN) current.send(JSON.stringify(pendingPackets.shift()))
      return
    }
    if (packet.type === "task.offer") void runTask(packet.task)
    if (packet.type === "task.approved" && typeof packet.taskId === "string") approvedTasks.add(packet.taskId)
    if (packet.type === "task.cancel" && packet.taskId === activeTask) cancelled = true
  })
  current.addEventListener("close", () => { authenticated = false; scheduleReconnect() }, { once: true })
  current.addEventListener("error", () => current.close(), { once: true })
}
const scheduleReconnect = () => {
  if (stopped || reconnectTimer) return
  console.error(`Browser Agent disconnected; reconnecting in ${reconnectDelay}ms.`)
  reconnectTimer = setTimeout(() => {
    reconnectTimer = undefined
    connect()
  }, reconnectDelay)
  reconnectDelay = Math.min(reconnectDelay * 2, 30000)
}
const privateAddress = (address: string) => {
  const value = address.toLowerCase()
  if (value.includes(":")) return value === "::1" || value.startsWith("fc") || value.startsWith("fd") ||
    value.startsWith("fe80:") || value.startsWith("::ffff:127.") || value.startsWith("::ffff:10.") ||
    value.startsWith("::ffff:192.168.")
  const parts = value.split(".").map(Number)
  return parts.length === 4 && (parts[0] === 0 || parts[0] === 10 || parts[0] === 127 ||
    parts[0] >= 224 || (parts[0] === 169 && parts[1] === 254) ||
    (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) ||
    (parts[0] === 192 && parts[1] === 168))
}
const safeUrl = async (raw: string) => {
  const url = new URL(raw)
  if (!["http:", "https:"].includes(url.protocol)) throw new Error("Only HTTP and HTTPS URLs are allowed.")
  const host = url.hostname.toLowerCase()
  if (host === "localhost" || host.endsWith(".localhost")) throw new Error("Localhost access is blocked.")
  const addresses = await lookup(host, { all: true, verbatim: true })
  if (!addresses.length || addresses.some(item => privateAddress(item.address))) {
    throw new Error("Access to local and private network addresses is blocked by default.")
  }
  return url.href
}
const ensureBrowser = async () => {
  if (context && page && !page.isClosed()) return
  const browser = await chromium.launch({ headless: false })
  context = await browser.newContext()
  await context.route("**/*", async route => {
    try { await safeUrl(route.request().url()); await route.continue() }
    catch { await route.abort() }
  })
  page = await context.newPage()
}
const runTask = async (task: any) => {
  if (activeTask) return
  activeTask = task.id
  cancelled = false
  send({ type: "task.started", taskId: task.id })
  try {
    await ensureBrowser()
    const output: unknown[] = []
    for (let index = 0; index < task.steps.length; index++) {
      if (cancelled) throw new Error("Task cancelled")
      const step = task.steps[index]
      if (step.requiresApproval === true && !task.approved) {
        send({ type: "task.awaiting_approval", taskId: task.id })
        await new Promise<void>((resolve, reject) => {
          const timer = setInterval(() => {
            if (cancelled) { clearInterval(timer); reject(new Error("Task cancelled")) }
            if (approvedTasks.delete(task.id)) { clearInterval(timer); resolve() }
          }, 300)
        })
      }
      const current = page!
      if (step.type === "goto") await current.goto(await safeUrl(step.url), { waitUntil: "domcontentloaded", timeout: 30000 })
      else if (step.type === "click") await current.locator(step.selector).first().click({ timeout: 10000 })
      else if (step.type === "fill") await current.locator(step.selector).first().fill(step.value, { timeout: 10000 })
      else if (step.type === "scroll") await current.mouse.wheel(step.x ?? 0, step.y ?? 500)
      else if (step.type === "text") output.push(step.selector
        ? await current.locator(step.selector).first().innerText({ timeout: 10000 })
        : await current.locator("body").innerText({ timeout: 10000 }))
      else if (step.type === "screenshot") output.push((await current.screenshot({ type: "png" })).toString("base64"))
      send({ type: "task.progress", taskId: task.id, currentStep: index + 1 })
    }
    send({ type: "task.succeeded", taskId: task.id, result: output })
  } catch (error) {
    if (cancelled) send({ type: "task.cancelled", taskId: task.id })
    else send({ type: "task.failed", taskId: task.id, error: error instanceof Error ? error.message : String(error) })
  } finally {
    activeTask = undefined
  }
}
const approvedTasks = new Set<string>()

connect()
console.log(`Connecting Windows browser agent: ${deviceName}`)

process.on("SIGINT", () => {
  stopped = true
  if (reconnectTimer) clearTimeout(reconnectTimer)
  void context?.close()
  socket?.close(1000, "agent stopped")
  process.exit(0)
})
process.on("SIGTERM", () => {
  stopped = true
  if (reconnectTimer) clearTimeout(reconnectTimer)
  void context?.close()
  socket?.close(1000, "agent stopped")
  process.exit(0)
})

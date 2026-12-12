import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process"
import { createServer } from "node:net"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"

const adminToken = "integration-test-admin-token-with-more-than-24-chars"
const packageRoot = fileURLToPath(new URL("../", import.meta.url))
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

async function freePort() {
  const probe = createServer()
  await new Promise<void>((resolve, reject) => {
    probe.once("error", reject)
    probe.listen(0, "127.0.0.1", resolve)
  })
  const address = probe.address()
  if (!address || typeof address === "string") throw new Error("Could not allocate a test port")
  const port = address.port
  await new Promise<void>((resolve, reject) => probe.close(error => error ? reject(error) : resolve()))
  return port
}

function nextPacket(socket: WebSocket, predicate: (packet: any) => boolean, timeout = 5_000) {
  return new Promise<any>((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.removeEventListener("message", onMessage)
      reject(new Error("Timed out waiting for browser-agent WebSocket packet"))
    }, timeout)
    const onMessage = (event: MessageEvent) => {
      let packet: any
      try { packet = JSON.parse(String(event.data)) } catch { return }
      if (!predicate(packet)) return
      clearTimeout(timer)
      socket.removeEventListener("message", onMessage)
      resolve(packet)
    }
    socket.addEventListener("message", onMessage)
  })
}

describe("browser agent HTTP and WebSocket integration", () => {
  let child: ChildProcessWithoutNullStreams
  let baseUrl = ""
  let databaseDirectory = ""
  let socket: WebSocket | undefined

  beforeAll(async () => {
    const port = await freePort()
    databaseDirectory = mkdtempSync(join(tmpdir(), "browser-agent-e2e-"))
    child = spawn(process.execPath, ["run", "src/server.ts"], {
      cwd: packageRoot,
      env: {
        ...process.env,
        BROWSER_AGENT_ADMIN_TOKEN: adminToken,
        BROWSER_AGENT_PORT: String(port),
        BROWSER_AGENT_HOST: "127.0.0.1",
        BROWSER_AGENT_DB: join(databaseDirectory, "integration.sqlite"),
        BROWSER_AGENT_ALLOWED_ORIGIN: "http://localhost:5173",
      },
      stdio: ["ignore", "pipe", "pipe"],
    })
    let output = ""
    child.stdout.on("data", chunk => { output += String(chunk) })
    child.stderr.on("data", chunk => { output += String(chunk) })

    baseUrl = `http://127.0.0.1:${port}`
    let ready = false
    for (let attempt = 0; attempt < 60; attempt++) {
      if (child.exitCode !== null) throw new Error(`Browser Agent server exited early: ${output}`)
      try {
        const response = await fetch(`${baseUrl}/health`)
        if (response.ok) { ready = true; break }
      } catch {}
      await wait(100)
    }
    if (!ready) throw new Error(`Browser Agent server did not become ready: ${output}`)
  }, 15_000)

  afterAll(async () => {
    socket?.close()
    if (child && child.exitCode === null) {
      child.kill("SIGTERM")
      await Promise.race([
        new Promise<void>(resolve => child.once("exit", () => resolve())),
        wait(3_000),
      ])
      if (child.exitCode === null) child.kill("SIGKILL")
    }
    if (databaseDirectory) rmSync(databaseDirectory, { recursive: true, force: true })
  })

  test("pairs a device, authenticates WebSocket, replays queued work and completes approval lifecycle", async () => {
    const health = await fetch(`${baseUrl}/health`)
    expect(health.status).toBe(200)
    expect(await health.json()).toMatchObject({ ok: true, service: "opencode-browser-agent", version: 1 })

    const unauthorized = await fetch(`${baseUrl}/api/devices`)
    expect(unauthorized.status).toBe(401)

    const deniedOrigin = await fetch(`${baseUrl}/api/devices`, {
      headers: { Origin: "https://attacker.example" },
    })
    expect(deniedOrigin.status).toBe(403)

    const preflight = await fetch(`${baseUrl}/api/pair`, {
      method: "OPTIONS",
      headers: { Origin: "http://localhost:5173" },
    })
    expect(preflight.status).toBe(204)

    const adminHeaders = {
      Authorization: `Bearer ${adminToken}`,
      "Content-Type": "application/json",
      Origin: "http://localhost:5173",
    }
    const pairResponse = await fetch(`${baseUrl}/api/pair`, { method: "POST", headers: adminHeaders })
    expect(pairResponse.status).toBe(200)
    const pair = await pairResponse.json() as { code: string; expiresInSeconds: number }
    expect(pair.expiresInSeconds).toBe(300)

    const redeem = () => fetch(`${baseUrl}/api/pair/redeem`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: pair.code, name: "E2E Windows", platform: "windows" }),
    })
    const redeemed = await redeem()
    expect(redeemed.status).toBe(200)
    const device = await redeemed.json() as { deviceId: string; deviceToken: string }
    expect(device.deviceId).toBeString()
    expect(device.deviceToken.length).toBeGreaterThan(30)
    expect((await redeem()).status).toBe(400)

    const devicesResponse = await fetch(`${baseUrl}/api/devices`, { headers: adminHeaders })
    expect(devicesResponse.status).toBe(200)
    expect(await devicesResponse.json()).toContainEqual(expect.objectContaining({
      id: device.deviceId, name: "E2E Windows", platform: "windows",
    }))

    const queuedResponse = await fetch(`${baseUrl}/api/tasks`, {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({
        deviceId: device.deviceId,
        goal: "Queued task replay",
        steps: [{ type: "text" }],
      }),
    })
    expect(queuedResponse.status).toBe(201)
    const queuedTask = await queuedResponse.json() as { id: string; state: string }
    expect(queuedTask.state).toBe("queued")

    socket = new WebSocket(baseUrl.replace(/^http/, "ws") + "/ws")
    await new Promise<void>((resolve, reject) => {
      socket!.addEventListener("open", () => resolve(), { once: true })
      socket!.addEventListener("error", () => reject(new Error("WebSocket connection failed")), { once: true })
    })
    const readyPacket = nextPacket(socket, packet => packet.type === "agent.ready")
    socket.send(JSON.stringify({ type: "agent.auth", token: device.deviceToken, name: "E2E Windows" }))
    expect(await readyPacket).toMatchObject({ type: "agent.ready", deviceId: device.deviceId })

    const replayedOffer = await nextPacket(socket, packet =>
      packet.type === "task.offer" && packet.task?.id === queuedTask.id)
    expect(replayedOffer.task.state).toBe("queued")

    socket.send(JSON.stringify({ type: "task.started", taskId: queuedTask.id }))
    for (let attempt = 0; attempt < 30; attempt++) {
      const current = await (await fetch(`${baseUrl}/api/tasks/${queuedTask.id}`, { headers: adminHeaders })).json() as any
      if (current.state === "running") break
      await wait(50)
    }
    socket.send(JSON.stringify({ type: "task.progress", taskId: queuedTask.id, currentStep: 1 }))
    socket.send(JSON.stringify({ type: "task.succeeded", taskId: queuedTask.id, result: ["E2E complete"] }))

    let completed: any
    for (let attempt = 0; attempt < 40; attempt++) {
      completed = await (await fetch(`${baseUrl}/api/tasks/${queuedTask.id}`, { headers: adminHeaders })).json()
      if (completed.state === "succeeded") break
      await wait(50)
    }
    expect(completed.state).toBe("succeeded")
    expect(completed.result).toEqual(["E2E complete"])
    const events = await (await fetch(`${baseUrl}/api/tasks/${queuedTask.id}/events`, { headers: adminHeaders })).json() as any[]
    expect(events.map(event => event.type)).toContain("step.progress")

    const approvalResponse = await fetch(`${baseUrl}/api/tasks`, {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({
        deviceId: device.deviceId,
        goal: "Approval lifecycle",
        steps: [{ type: "click", selector: "#confirm", requiresApproval: true }],
      }),
    })
    expect(approvalResponse.status).toBe(201)
    const approvalTask = await approvalResponse.json() as { id: string }
    await nextPacket(socket, packet => packet.type === "task.offer" && packet.task?.id === approvalTask.id)
    socket.send(JSON.stringify({ type: "task.started", taskId: approvalTask.id }))
    socket.send(JSON.stringify({ type: "task.awaiting_approval", taskId: approvalTask.id }))

    let waiting: any
    for (let attempt = 0; attempt < 40; attempt++) {
      waiting = await (await fetch(`${baseUrl}/api/tasks/${approvalTask.id}`, { headers: adminHeaders })).json()
      if (waiting.state === "awaiting_approval") break
      await wait(50)
    }
    expect(waiting.state).toBe("awaiting_approval")

    const approvedPacket = nextPacket(socket, packet =>
      packet.type === "task.approved" && packet.taskId === approvalTask.id)
    const approvedResponse = await fetch(`${baseUrl}/api/tasks/${approvalTask.id}/approve`, {
      method: "POST", headers: adminHeaders,
    })
    expect(approvedResponse.status).toBe(200)
    expect(await approvedPacket).toMatchObject({ type: "task.approved", taskId: approvalTask.id })

    socket.send(JSON.stringify({ type: "task.succeeded", taskId: approvalTask.id, result: ["approved"] }))
    let approvedTask: any
    for (let attempt = 0; attempt < 40; attempt++) {
      approvedTask = await (await fetch(`${baseUrl}/api/tasks/${approvalTask.id}`, { headers: adminHeaders })).json()
      if (approvedTask.state === "succeeded") break
      await wait(50)
    }
    expect(approvedTask.state).toBe("succeeded")
  }, 20_000)
})

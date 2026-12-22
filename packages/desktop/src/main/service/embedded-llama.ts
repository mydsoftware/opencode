import { randomUUID } from "node:crypto"
import { access } from "node:fs/promises"
import { createServer } from "node:net"
import { spawn, type ChildProcess } from "node:child_process"

export type EmbeddedLlamaState = "stopped" | "starting" | "ready" | "stopping" | "failed"

export interface EmbeddedLlamaConfig {
  readonly serverPath: string
  readonly modelPath: string
  readonly contextSize?: number
  readonly gpuLayers?: number
  readonly startupTimeoutMs?: number
  readonly requestTimeoutMs?: number
}

export interface EmbeddedLlamaStatus {
  readonly state: EmbeddedLlamaState
  readonly modelPath?: string
  readonly endpoint?: string
  readonly pid?: number
  readonly gpuLayers?: number
  readonly startedAt?: number
  readonly lastError?: string
  readonly logTail: readonly string[]
}

export interface EmbeddedLlamaConnection {
  readonly endpoint: string
  readonly apiKey: string
}

const DEFAULT_CONTEXT_SIZE = 2048
const DEFAULT_GPU_LAYERS = 0
const DEFAULT_STARTUP_TIMEOUT_MS = 180_000
const DEFAULT_REQUEST_TIMEOUT_MS = 2_000
const MAX_LOG_LINES = 100
const STOP_TIMEOUT_MS = 5_000

/**
 * Owns one llama-server child process for the Electron main process.
 *
 * The server is bound to loopback only. Its API key is generated per process and is never
 * included in status/log output. Qwen3 currently uses the raw /completion endpoint with
 * --no-jinja because the bundled llama.cpp Jinja runtime reports an lstrip template error.
 */
export class EmbeddedLlamaRuntime {
  #child?: ChildProcess
  #config?: EmbeddedLlamaConfig
  #state: EmbeddedLlamaState = "stopped"
  #endpoint?: string
  #apiKey?: string
  #startedAt?: number
  #lastError?: string
  #logs: string[] = []
  #startPromise?: Promise<EmbeddedLlamaStatus>
  #stopPromise?: Promise<void>
  #stopRequested = false
  #healthTimer?: ReturnType<typeof setInterval>
  #healthCheckInFlight = false
  #healthFailures = 0

  status(): EmbeddedLlamaStatus {
    return {
      state: this.#state,
      modelPath: this.#config?.modelPath,
      endpoint: this.#endpoint,
      pid: this.#child?.pid,
      gpuLayers: this.#config?.gpuLayers ?? DEFAULT_GPU_LAYERS,
      startedAt: this.#startedAt,
      lastError: this.#lastError,
      logTail: [...this.#logs],
    }
  }

  /** Internal-only credentials for trusted main-process callers; never expose through renderer IPC. */
  connection(): EmbeddedLlamaConnection | undefined {
    if (this.#state !== "ready" || !this.#endpoint || !this.#apiKey) return undefined
    return { endpoint: this.#endpoint, apiKey: this.#apiKey }
  }

  start(config: EmbeddedLlamaConfig): Promise<EmbeddedLlamaStatus> {
    if (this.#state === "ready") return Promise.resolve(this.status())
    if (this.#startPromise) return this.#startPromise
    if (this.#stopPromise) {
      return this.#stopPromise.then(() => this.start(config))
    }
    if (
      this.#state === "failed" &&
      this.#child &&
      this.#child.exitCode === null &&
      this.#child.signalCode === null
    ) {
      return this.stop().then(() => this.start(config))
    }

    this.#startPromise = this.#start(config).finally(() => {
      this.#startPromise = undefined
    })
    return this.#startPromise
  }

  /** Stop the current server, then start a fresh process with the supplied configuration. */
  async restart(config: EmbeddedLlamaConfig): Promise<EmbeddedLlamaStatus> {
    await this.stop()
    return this.start(config)
  }

  async #start(config: EmbeddedLlamaConfig): Promise<EmbeddedLlamaStatus> {
    if (!config.serverPath.trim() || !config.modelPath.trim()) {
      throw new Error("llama-server path and GGUF model path are required")
    }
    const contextSize = config.contextSize ?? DEFAULT_CONTEXT_SIZE
    const gpuLayers = config.gpuLayers ?? DEFAULT_GPU_LAYERS
    if (!Number.isInteger(contextSize) || contextSize < 256) throw new Error("contextSize must be an integer >= 256")
    if (!Number.isInteger(gpuLayers) || gpuLayers < 0) throw new Error("gpuLayers must be a non-negative integer")

    this.#stopRequested = false
    this.#state = "starting"
    this.#config = { ...config, contextSize, gpuLayers }
    this.#lastError = undefined
    this.#logs = []

    try {
      await Promise.all([access(config.serverPath), access(config.modelPath)])
      if (this.#stopRequested) throw new Error("llama-server startup was canceled")
      const port = await availablePort()
      const host = "127.0.0.1"
      const endpoint = `http://${host}:${port}`
      const apiKey = randomUUID().replaceAll("-", "")
      this.#endpoint = endpoint
      this.#apiKey = apiKey

      const args = [
        "-m", config.modelPath,
        "-c", String(contextSize),
        "--host", host,
        "--port", String(port),
        "--n-gpu-layers", String(gpuLayers),
        "--api-key", apiKey,
        "--no-jinja",
        "--no-ui",
      ]

      const child = spawn(config.serverPath, args, {
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
        env: { ...process.env, NO_PROXY: "127.0.0.1,localhost,::1", no_proxy: "127.0.0.1,localhost,::1" },
      })
      this.#child = child
      this.#startedAt = Date.now()
      this.#capture(child.stdout, "stdout")
      this.#capture(child.stderr, "stderr")

      child.once("error", (error) => {
        this.#lastError = error.message
        this.#state = "failed"
        this.#appendLog(`process error: ${error.message}`)
      })
      child.once("exit", (code, signal) => {
        this.#clearHealthMonitor()
        if (this.#state === "stopping" || this.#state === "stopped") return
        this.#state = code === 0 ? "stopped" : "failed"
        if (code !== 0) this.#lastError = `llama-server exited (code=${code}, signal=${signal ?? "none"})`
        this.#appendLog(this.#lastError ?? "llama-server exited")
        this.#apiKey = undefined
        this.#endpoint = undefined
      })

      await this.#waitUntilReady(config.startupTimeoutMs ?? DEFAULT_STARTUP_TIMEOUT_MS)
      this.#state = "ready"
      this.#healthFailures = 0
      this.#healthTimer = setInterval(() => void this.#checkHealth(), 5_000)
      this.#healthTimer.unref?.()
      return this.status()
    } catch (error) {
      this.#lastError = error instanceof Error ? error.message : String(error)
      this.#state = "failed"
      await this.#terminateChild()
      throw new Error(this.#lastError)
    }
  }

  async stop(): Promise<void> {
    if (this.#stopPromise) return this.#stopPromise
    this.#stopRequested = true
    this.#clearHealthMonitor()
    if (this.#startPromise) {
      try {
        await this.#startPromise
      } catch {
        // Startup failure already records the reason and tears down its child.
      }
    }
    if (!this.#child || this.#child.exitCode !== null || this.#child.signalCode !== null) {
      this.#state = "stopped"
      this.#child = undefined
      this.#apiKey = undefined
      this.#endpoint = undefined
      return
    }

    this.#stopPromise = (async () => {
      this.#state = "stopping"
      const child = this.#child!
      child.kill()
      const exited = await waitForChildClose(child, STOP_TIMEOUT_MS)
      if (!exited) {
        child.kill("SIGKILL")
        await waitForChildClose(child, 2_000)
      }
      this.#state = "stopped"
      this.#apiKey = undefined
      this.#endpoint = undefined
      this.#child = undefined
    })().finally(() => {
      this.#stopPromise = undefined
    })
    return this.#stopPromise
  }

  async #waitUntilReady(timeoutMs: number): Promise<void> {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      if (this.#stopRequested) throw new Error("llama-server startup was canceled")
      const child = this.#child
      if (!child || child.exitCode !== null || child.signalCode !== null || this.#state === "failed") {
        throw new Error(this.#lastError ?? "llama-server exited before becoming healthy")
      }
      try {
        const response = await fetch(`${this.#endpoint}/health`, {
          signal: AbortSignal.timeout(this.#config?.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS),
        })
        if (response.ok) {
          const body = (await response.json()) as { status?: string }
          if (body.status === "ok") return
        }
      } catch {
        // The listener may not exist yet; retry until the startup deadline.
      }
      await new Promise((resolve) => setTimeout(resolve, 500))
    }
    throw new Error(`Timed out waiting for llama-server health after ${timeoutMs}ms`)
  }

  async #checkHealth() {
    if (this.#state !== "ready" || !this.#endpoint || this.#healthCheckInFlight) return
    this.#healthCheckInFlight = true
    try {
      const response = await fetch(`${this.#endpoint}/health`, {
        signal: AbortSignal.timeout(this.#config?.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS),
      })
      const body = response.ok ? ((await response.json()) as { status?: string }) : undefined
      if (body?.status !== "ok") throw new Error(`health endpoint returned HTTP ${response.status}`)
      this.#healthFailures = 0
    } catch (error) {
      this.#healthFailures += 1
      if (this.#healthFailures >= 3) {
        this.#state = "failed"
        this.#lastError = `llama-server failed 3 consecutive health checks: ${error instanceof Error ? error.message : String(error)}`
        this.#appendLog(this.#lastError)
        this.#clearHealthMonitor()
      }
    } finally {
      this.#healthCheckInFlight = false
    }
  }

  #clearHealthMonitor() {
    if (this.#healthTimer) clearInterval(this.#healthTimer)
    this.#healthTimer = undefined
  }

  #capture(stream: NodeJS.ReadableStream | null, label: string) {
    stream?.on("data", (chunk: Buffer | string) => {
      for (const line of String(chunk).split(/\r?\n/)) {
        const value = line.trim()
        if (value) this.#appendLog(`[${label}] ${value}`)
      }
    })
  }

  #appendLog(line: string) {
    this.#logs.push(line)
    if (this.#logs.length > MAX_LOG_LINES) this.#logs.splice(0, this.#logs.length - MAX_LOG_LINES)
  }

  async #terminateChild() {
    this.#clearHealthMonitor()
    const child = this.#child
    if (!child || child.exitCode !== null || child.signalCode !== null) {
      this.#child = undefined
      this.#apiKey = undefined
      this.#endpoint = undefined
      return
    }
    child.kill()
    const exited = await waitForChildClose(child, STOP_TIMEOUT_MS)
    if (!exited) {
      child.kill("SIGKILL")
      await waitForChildClose(child, 2_000)
    }
    this.#child = undefined
    this.#apiKey = undefined
    this.#endpoint = undefined
  }
}

async function availablePort(): Promise<number> {
  const server = createServer()
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject)
    server.listen(0, "127.0.0.1", () => resolve())
  })
  const address = server.address()
  if (!address || typeof address === "string") {
    server.close()
    throw new Error("Could not allocate a loopback port for llama-server")
  }
  const port = address.port
  await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())))
  return port
}

/** Shared instance owned by the Electron main process. */
export const embeddedLlamaRuntime = new EmbeddedLlamaRuntime()

function waitForChildClose(child: ChildProcess, timeoutMs: number): Promise<boolean> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve(true)

  return new Promise((resolve) => {
    const onClose = () => {
      clearTimeout(timer)
      resolve(true)
    }
    const timer = setTimeout(() => {
      child.off("close", onClose)
      resolve(false)
    }, timeoutMs)

    child.once("close", onClose)
    if (child.exitCode !== null || child.signalCode !== null) onClose()
  })
}

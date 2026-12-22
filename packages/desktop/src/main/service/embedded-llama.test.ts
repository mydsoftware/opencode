import { describe, expect, test } from "bun:test"
import { EmbeddedLlamaRuntime } from "./embedded-llama"

describe("EmbeddedLlamaRuntime", () => {
  test("starts stopped and never exposes connection credentials before readiness", () => {
    const runtime = new EmbeddedLlamaRuntime()

    expect(runtime.status().state).toBe("stopped")
    expect(runtime.connection()).toBeUndefined()
  })

  test("restart stops the current runtime before validating the replacement configuration", async () => {
    const runtime = new EmbeddedLlamaRuntime()

    await expect(runtime.restart({ serverPath: "", modelPath: "" })).rejects.toThrow(
      "llama-server path and GGUF model path are required",
    )
    expect(runtime.status().state).toBe("stopped")
    expect(runtime.connection()).toBeUndefined()
  })

  test("rejects empty executable and model paths without spawning a process", async () => {
    const runtime = new EmbeddedLlamaRuntime()

    await expect(runtime.start({ serverPath: "", modelPath: "" })).rejects.toThrow(
      "llama-server path and GGUF model path are required",
    )
    expect(runtime.status().state).toBe("stopped")
    expect(runtime.connection()).toBeUndefined()
  })

  test("rejects invalid context sizes and GPU layer counts", async () => {
    const runtime = new EmbeddedLlamaRuntime()

    await expect(
      runtime.start({ serverPath: "llama-server.exe", modelPath: "model.gguf", contextSize: 128 }),
    ).rejects.toThrow("contextSize must be an integer >= 256")

    await expect(
      runtime.start({ serverPath: "llama-server.exe", modelPath: "model.gguf", gpuLayers: -1 }),
    ).rejects.toThrow("gpuLayers must be a non-negative integer")

    expect(runtime.status().state).toBe("stopped")
  })

  test("reports missing runtime files as a failed startup and clears credentials", async () => {
    const runtime = new EmbeddedLlamaRuntime()

    await expect(
      runtime.start({
        serverPath: "Z:/missing/myd-llama-server.exe",
        modelPath: "Z:/missing/model.gguf",
      }),
    ).rejects.toBeInstanceOf(Error)

    expect(runtime.status().state).toBe("failed")
    expect(runtime.status().lastError).toBeDefined()
    expect(runtime.connection()).toBeUndefined()
  })

  test("returns an isolated copy of the bounded log tail", () => {
    const runtime = new EmbeddedLlamaRuntime()
    const first = runtime.status()
    ;(first.logTail as string[]).push("caller mutation")

    expect(runtime.status().logTail).toEqual([])
  })
})

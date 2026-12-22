import { EmbeddedLlamaRuntime } from "../../packages/desktop/src/main/service/embedded-llama"

const serverPath = process.env.MYD_LLAMA_SERVER
const modelPath = process.env.MYD_LLAMA_MODEL
const contextSize = Number(process.env.MYD_LLAMA_CONTEXT_SIZE ?? 2048)
const gpuLayers = Number(process.env.MYD_LLAMA_GPU_LAYERS ?? 0)
const expected = "MYD_RUNTIME_OK"

if (!serverPath || !modelPath) {
  console.error("Set MYD_LLAMA_SERVER and MYD_LLAMA_MODEL to valid local paths.")
  process.exit(2)
}

const runtime = new EmbeddedLlamaRuntime()
let failed = false

try {
  console.log("[1/6] Starting embedded runtime...")
  const status = await runtime.start({
    serverPath,
    modelPath,
    contextSize,
    gpuLayers,
  })

  if (status.state !== "ready") throw new Error(`Runtime state is ${status.state}, expected ready`)
  console.log("START: ready")
  console.log("PID:", status.pid)
  console.log("GPU LAYERS:", status.gpuLayers)

  console.log("[2/6] Checking authenticated connection...")
  const connection = runtime.connection()
  if (!connection) throw new Error("Runtime connection is unavailable before readiness")
  console.log("ENDPOINT:", connection.endpoint)
  console.log("API KEY: HIDDEN")

  console.log("[3/6] Checking health...")
  const health = await fetch(`${connection.endpoint}/health`, {
    headers: { Authorization: `Bearer ${connection.apiKey}` },
  })
  if (!health.ok) throw new Error(`Health check returned HTTP ${health.status}`)
  console.log("HEALTH HTTP:", health.status)

  console.log("[4/6] Running local inference...")
  const response = await fetch(`${connection.endpoint}/completion`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${connection.apiKey}`,
    },
    body: JSON.stringify({
      prompt:
        "<|im_start|>system\\n" +
        "Follow instructions exactly. Return only the requested token." +
        "<|im_end|>\\n" +
        "<|im_start|>user\\n" +
        `Reply with exactly this token: ${expected} /no_think` +
        "<|im_end|>\\n" +
        "<|im_start|>assistant\\n",
      n_predict: 128,
      temperature: 0.7,
      top_p: 0.8,
      top_k: 20,
      stop: ["<|im_end|>", "<|im_start|>"],
    }),
  })
  const result = (await response.json()) as { content?: string }
  if (!response.ok) throw new Error(`Inference returned HTTP ${response.status}`)

  const rawOutput = typeof result.content === "string" ? result.content : ""
  const normalizedOutput = rawOutput.replace(/<think>[\\s\\S]*?<\\/think>/gi, "").trim()
  console.log("RAW OUTPUT:", JSON.stringify(rawOutput))
  console.log("NORMALIZED OUTPUT:", JSON.stringify(normalizedOutput))

  console.log("[5/6] Validating sentinel...")
  if (normalizedOutput !== expected) {
    throw new Error(`Sentinel mismatch: expected ${expected}, received ${normalizedOutput || "<empty>"}`)
  }
  console.log("SENTINEL PASS: true")
  console.log("INTEGRATION TEST: PASS")
} catch (error) {
  failed = true
  console.error("INTEGRATION TEST: FAIL")
  console.error(error instanceof Error ? error.stack ?? error.message : String(error))
} finally {
  console.log("[6/6] Stopping embedded runtime...")
  try {
    await runtime.stop()
    const finalState = runtime.status().state
    console.log("FINAL STATE:", finalState)
    if (finalState !== "stopped") {
      failed = true
      console.error("RUNTIME CLEANUP: FAIL")
    } else {
      console.log("RUNTIME CLEANUP: PASS")
    }
  } catch (error) {
    failed = true
    console.error("RUNTIME CLEANUP: FAIL")
    console.error(error instanceof Error ? error.message : String(error))
  }
}

if (failed) process.exitCode = 1

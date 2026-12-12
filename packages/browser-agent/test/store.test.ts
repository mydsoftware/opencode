import { describe, expect, test } from "bun:test"
import { Store } from "../src/store"

describe("browser agent store", () => {
  test("persists devices, tasks and task events", () => {
    const store = new Store(":memory:")
    const now = Date.now()
    store.addPairCode("pair-hash", now + 60_000)
    expect(store.redeemPairCode("pair-hash", {
      id: "device-1", name: "Windows", platform: "windows", tokenHash: "token-hash",
    })).toBe(true)
    expect(store.redeemPairCode("pair-hash", {
      id: "device-2", name: "Second", platform: "windows", tokenHash: "another-hash",
    })).toBe(false)
    store.createTask({
      id: "task-1", deviceId: "device-1", goal: "Open page",
      steps: [{ type: "goto", url: "https://example.org" }],
      state: "queued", currentStep: 0, createdAt: now, updatedAt: now,
    })
    expect(store.getTask("task-1")?.state).toBe("queued")
    expect(store.queuedTasks("device-1").map(task => task.id)).toEqual(["task-1"])
    store.updateTask("task-1", { state: "running", currentStep: 1 })
    expect(store.getTask("task-1")).toMatchObject({ state: "running", currentStep: 1 })
    expect(store.queuedTasks("device-1")).toEqual([])
    expect(store.events("task-1").map((event: any) => event.type)).toEqual(["task.created", "task.updated"])
    store.addPairCode("expired", now - 1)
    expect(store.redeemPairCode("expired", {
      id: "device-expired", name: "Expired", platform: "android", tokenHash: "expired-token",
    })).toBe(false)
    store.close()
  })
})

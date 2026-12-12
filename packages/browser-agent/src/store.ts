import { Database } from "bun:sqlite"

export type TaskState = "queued" | "running" | "awaiting_approval" | "succeeded" | "failed" | "cancelled"
export type BrowserStep =
  | { type: "goto"; url: string }
  | { type: "click"; selector: string; requiresApproval?: boolean }
  | { type: "fill"; selector: string; value: string }
  | { type: "scroll"; x?: number; y?: number }
  | { type: "text"; selector?: string }
  | { type: "screenshot" }

export interface BrowserTask {
  id: string
  deviceId: string
  goal: string
  steps: BrowserStep[]
  state: TaskState
  currentStep: number
  result?: unknown
  error?: string
  createdAt: number
  updatedAt: number
}

export class Store {
  readonly db: Database

  constructor(path = process.env.BROWSER_AGENT_DB ?? "./browser-agent.sqlite") {
    this.db = new Database(path, { create: true })
    this.db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;")
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS devices (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, platform TEXT NOT NULL,
        token_hash TEXT NOT NULL, created_at INTEGER NOT NULL, last_seen INTEGER
      );
      CREATE TABLE IF NOT EXISTS pair_codes (
        code_hash TEXT PRIMARY KEY, expires_at INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY, device_id TEXT NOT NULL, goal TEXT NOT NULL,
        steps TEXT NOT NULL, state TEXT NOT NULL, current_step INTEGER NOT NULL DEFAULT 0,
        result TEXT, error TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
        FOREIGN KEY(device_id) REFERENCES devices(id)
      );
      CREATE TABLE IF NOT EXISTS task_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT, task_id TEXT NOT NULL,
        type TEXT NOT NULL, payload TEXT, created_at INTEGER NOT NULL,
        FOREIGN KEY(task_id) REFERENCES tasks(id) ON DELETE CASCADE
      );
    `)
  }

  addPairCode(hash: string, expiresAt: number) {
    this.db.query("INSERT INTO pair_codes(code_hash, expires_at) VALUES (?, ?)").run(hash, expiresAt)
  }

  redeemPairCode(hash: string, device: { id: string; name: string; platform: string; tokenHash: string }) {
    const redeem = this.db.transaction(() => {
      const row = this.db.query("SELECT expires_at, used FROM pair_codes WHERE code_hash = ?").get(hash) as
        | { expires_at: number; used: number }
        | null
      if (!row || row.used || row.expires_at < Date.now()) return false
      this.db.query("UPDATE pair_codes SET used = 1 WHERE code_hash = ?").run(hash)
      this.db.query("INSERT INTO devices(id,name,platform,token_hash,created_at,last_seen) VALUES (?,?,?,?,?,?)")
        .run(device.id, device.name, device.platform, device.tokenHash, Date.now(), Date.now())
      return true
    })
    return redeem()
  }

  deviceByTokenHash(hash: string) {
    return this.db.query("SELECT id,name,platform FROM devices WHERE token_hash = ?").get(hash) as
      | { id: string; name: string; platform: string }
      | null
  }

  listDevices() {
    return this.db.query("SELECT id,name,platform,created_at AS createdAt,last_seen AS lastSeen FROM devices ORDER BY created_at DESC").all()
  }

  touchDevice(id: string) {
    this.db.query("UPDATE devices SET last_seen = ? WHERE id = ?").run(Date.now(), id)
  }

  createTask(task: BrowserTask) {
    this.db.query(`INSERT INTO tasks(id,device_id,goal,steps,state,current_step,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?)`).run(task.id, task.deviceId, task.goal, JSON.stringify(task.steps),
      task.state, task.currentStep, task.createdAt, task.updatedAt)
    this.event(task.id, "task.created", { goal: task.goal })
  }

  queuedTasks(deviceId: string): BrowserTask[] {\n    const ids = this.db.query("SELECT id FROM tasks WHERE device_id = ? AND state = ? ORDER BY created_at").all(deviceId, "queued") as Array<{ id: string }>\n    return ids.map(({ id }) => this.getTask(id)).filter((task): task is BrowserTask => task !== null)\n  }\n\n  queuedTasks(deviceId: string): BrowserTask[] {
    const ids = this.db.query("SELECT id FROM tasks WHERE device_id = ? AND state = ? ORDER BY created_at").all(deviceId, "queued") as Array<{ id: string }>
    return ids.map(({ id }) => this.getTask(id)).filter((task): task is BrowserTask => task !== null)
  }

  getTask(id: string): BrowserTask | null {
    const row = this.db.query("SELECT * FROM tasks WHERE id = ?").get(id) as any
    if (!row) return null
    return {
      id: row.id, deviceId: row.device_id, goal: row.goal, steps: JSON.parse(row.steps),
      state: row.state, currentStep: row.current_step,
      ...(row.result ? { result: JSON.parse(row.result) } : {}),
      ...(row.error ? { error: row.error } : {}),
      createdAt: row.created_at, updatedAt: row.updated_at,
    }
  }

  listTasks() {
    return (this.db.query("SELECT id,device_id AS deviceId,goal,state,current_step AS currentStep,created_at AS createdAt,updated_at AS updatedAt FROM tasks ORDER BY created_at DESC LIMIT 100").all())
  }

  updateTask(id: string, patch: { state?: TaskState; currentStep?: number; result?: unknown; error?: string }) {
    const task = this.getTask(id)
    if (!task) return false
    const next = { ...task, ...patch, updatedAt: Date.now() }
    this.db.query("UPDATE tasks SET state=?,current_step=?,result=?,error=?,updated_at=? WHERE id=?")
      .run(next.state, next.currentStep, next.result === undefined ? null : JSON.stringify(next.result),
        next.error ?? null, next.updatedAt, id)
    this.event(id, "task.updated", patch)
    return true
  }

  event(taskId: string, type: string, payload: unknown) {
    this.db.query("INSERT INTO task_events(task_id,type,payload,created_at) VALUES(?,?,?,?)")
      .run(taskId, type, JSON.stringify(payload ?? null), Date.now())
  }

  events(taskId: string) {
    return this.db.query("SELECT type,payload,created_at AS createdAt FROM task_events WHERE task_id=? ORDER BY id")
      .all(taskId).map((row: any) => ({ ...row, payload: row.payload ? JSON.parse(row.payload) : null }))
  }

  close() {
    this.db.close()
  }
}

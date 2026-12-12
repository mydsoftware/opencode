import { createSignal, For, onCleanup, onMount, Show } from "solid-js"

type Device = { id: string; name: string; platform: string; lastSeen?: number }
type Task = { id: string; deviceId: string; goal: string; state: string; currentStep: number; createdAt: number }

export function BrowserAgentScreen() {
  const [base, setBase] = createSignal(localStorage.getItem("browser-agent-url") ?? "http://127.0.0.1:8787")
  const [token, setToken] = createSignal("")
  const [devices, setDevices] = createSignal<Device[]>([])
  const [tasks, setTasks] = createSignal<Task[]>([])
  const [deviceId, setDeviceId] = createSignal("")
  const [goal, setGoal] = createSignal("")
  const [steps, setSteps] = createSignal('[{"type":"goto","url":"https://example.org"},{"type":"text"}]')
  const [pairCode, setPairCode] = createSignal("")
  const [message, setMessage] = createSignal("")
  const [busy, setBusy] = createSignal(false)
  let timer: ReturnType<typeof setInterval> | undefined

  async function request(path: string, init: RequestInit = {}) {
    const response = await fetch(base().replace(/\/$/, "") + path, {
      ...init,
      headers: { Authorization: `Bearer ${token()}`, "Content-Type": "application/json", ...init.headers },
    })
    const body = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(body.error ?? `HTTP ${response.status}`)
    return body
  }

  async function refresh() {
    try {
      const [nextDevices, nextTasks] = await Promise.all([request("/api/devices"), request("/api/tasks")])
      setDevices(nextDevices)
      setTasks(nextTasks)
      if (!deviceId() && nextDevices[0]) setDeviceId(nextDevices[0].id)
      setMessage("")
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error))
    }
  }

  async function createPair() {
    setBusy(true)
    try {
      const result = await request("/api/pair", { method: "POST" })
      setPairCode(result.code)
      setMessage("کد جفت‌سازی ایجاد شد؛ فقط پنج دقیقه اعتبار دارد.")
    } catch (error) { setMessage(error instanceof Error ? error.message : String(error)) }
    finally { setBusy(false) }
  }

  async function createTask(event: SubmitEvent) {
    event.preventDefault()
    setBusy(true)
    try {
      const parsed = JSON.parse(steps())
      await request("/api/tasks", { method: "POST", body: JSON.stringify({ deviceId: deviceId(), goal: goal(), steps: parsed }) })
      setGoal("")
      setMessage("وظیفه به صف اجرا اضافه شد.")
      await refresh()
    } catch (error) { setMessage(error instanceof Error ? error.message : String(error)) }
    finally { setBusy(false) }
  }

  async function taskAction(id: string, action: "approve" | "cancel") {
    try { await request(`/api/tasks/${encodeURIComponent(id)}/${action}`, { method: "POST" }); await refresh() }
    catch (error) { setMessage(error instanceof Error ? error.message : String(error)) }
  }

  onMount(() => { void refresh(); timer = setInterval(() => void refresh(), 5000) })
  onCleanup(() => { if (timer) clearInterval(timer) })

  return (
    <main class="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-5">
      <header class="flex flex-wrap items-center justify-between gap-3">
        <div><h1 class="text-2xl font-semibold">کنترل مرورگرها</h1><p class="mt-1 text-sm text-text-weak">مدیریت دستگاه‌های ویندوز و اندروید و اجرای وظایف مرورگر</p></div>
        <button class="rounded-md border border-border px-3 py-2 text-sm" onClick={() => void refresh()}>بروزرسانی</button>
      </header>
      <section class="grid gap-3 rounded-xl border border-border p-4">
        <h2 class="font-semibold">اتصال به هسته عامل</h2>
        <label class="grid gap-1 text-sm">نشانی سرویس<input class="rounded-md border border-border bg-background px-3 py-2" value={base()} onInput={e => setBase(e.currentTarget.value)} /></label>
        <label class="grid gap-1 text-sm">توکن مدیریت<input type="password" class="rounded-md border border-border bg-background px-3 py-2" value={token()} onInput={e => setToken(e.currentTarget.value)} /></label>
        <div class="flex flex-wrap gap-2"><button class="rounded-md bg-accent px-3 py-2 text-sm text-background" onClick={() => { localStorage.setItem("browser-agent-url", base()); void refresh() }}>اتصال و ذخیره نشانی</button><button disabled={busy()} class="rounded-md border border-border px-3 py-2 text-sm" onClick={() => void createPair()}>ساخت کد جفت‌سازی</button></div>
        <Show when={pairCode()}><p class="font-mono text-lg tracking-widest">{pairCode()}</p></Show>
        <Show when={message()}><p class="text-sm text-text-weak" role="status">{message()}</p></Show>
      </section>
      <section class="grid gap-3">
        <h2 class="font-semibold">دستگاه‌های متصل ({devices().length})</h2>
        <div class="grid gap-2 md:grid-cols-2"><For each={devices()}>{device => <article class="rounded-lg border border-border p-3"><div class="font-medium">{device.name}</div><div class="text-xs text-text-weak">{device.platform} · {device.id}</div><div class="mt-1 text-xs text-text-weak">آخرین ارتباط: {device.lastSeen ? new Date(device.lastSeen).toLocaleString() : "نامشخص"}</div></article>}</For></div>
      </section>
      <form class="grid gap-3 rounded-xl border border-border p-4" onSubmit={createTask}>
        <h2 class="font-semibold">تعریف وظیفه جدید</h2>
        <label class="grid gap-1 text-sm">دستگاه<select class="rounded-md border border-border bg-background px-3 py-2" value={deviceId()} onChange={e => setDeviceId(e.currentTarget.value)}><For each={devices()}>{d => <option value={d.id}>{d.name} ({d.platform})</option>}</For></select></label>
        <label class="grid gap-1 text-sm">هدف<textarea required class="min-h-20 rounded-md border border-border bg-background px-3 py-2" value={goal()} onInput={e => setGoal(e.currentTarget.value)} placeholder="مثلاً صفحه اصلی سایت را باز کن و عنوان صفحه را استخراج کن" /></label>
        <label class="grid gap-1 text-sm">مراحل مرورگر (JSON)<textarea required class="min-h-32 rounded-md border border-border bg-background px-3 py-2 font-mono text-xs" value={steps()} onInput={e => setSteps(e.currentTarget.value)} /></label>
        <button disabled={busy() || !deviceId() || !goal().trim()} class="w-fit rounded-md bg-accent px-4 py-2 text-sm text-background">ارسال برای اجرا</button>
      </form>
      <section class="grid gap-3">
        <h2 class="font-semibold">وظایف اخیر</h2>
        <For each={tasks()}>{task => <article class="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-3"><div class="min-w-0"><div class="font-medium">{task.goal}</div><div class="text-xs text-text-weak">{task.state} · مرحله {task.currentStep} · {new Date(task.createdAt).toLocaleString()}</div><div class="break-all font-mono text-[10px] text-text-weak">{task.id}</div></div><div class="flex gap-2"><Show when={task.state === "awaiting_approval"}><button class="rounded border border-border px-2 py-1 text-xs" onClick={() => void taskAction(task.id,"approve")}>تأیید</button></Show><Show when={["queued","running","awaiting_approval"].includes(task.state)}><button class="rounded border border-border px-2 py-1 text-xs" onClick={() => void taskAction(task.id,"cancel")}>لغو</button></Show></div></article>}</For>
        <Show when={!tasks().length}><p class="text-sm text-text-weak">هنوز وظیفه‌ای ثبت نشده است.</p></Show>
      </section>
    </main>
  )
}

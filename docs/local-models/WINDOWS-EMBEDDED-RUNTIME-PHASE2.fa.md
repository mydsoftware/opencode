# فاز دو: موتور اجرایی داخلی llama.cpp

## هدف

مدیریت چرخه عمر `llama-server.exe` از داخل فرایند اصلی Electron؛ بدون وابستگی به نصب یا اجرای LM Studio و Ollama.

## پیاده‌سازی

ماژول اصلی:

- `packages/desktop/src/main/service/embedded-llama.ts`

این ماژول کلاس `EmbeddedLlamaRuntime` و نمونه مشترک `embeddedLlamaRuntime` را ارائه می‌کند.

### قابلیت‌ها

- شروع فرایند با `child_process.spawn` و آرایه آرگومان‌ها؛ بدون shell.
- بررسی وجود فایل اجرایی و مدل GGUF پیش از اجرا.
- تخصیص پورت آزاد و bind فقط روی `127.0.0.1`.
- تولید API key تصادفی برای هر بار اجرا؛ کلید در status یا لاگ‌ها منتشر نمی‌شود.
- اجرای llama.cpp با `--no-jinja` و `--no-ui`؛ این مسیر با تست واقعی Qwen3 روی دستگاه توسعه اعتبارسنجی شده است.
- انتظار برای پاسخ سالم `/health` پیش از اعلام وضعیت `ready`.
- پایش دوره‌ای سلامت؛ پس از سه شکست متوالی، وضعیت به `failed` تغییر می‌کند.
- ثبت خروج غیرمنتظره فرایند و نگهداری حداکثر ۱۰۰ خط آخر لاگ.
- توقف کنترل‌شده؛ در صورت نیاز خاتمه اجباری پس از مهلت پنج‌ثانیه‌ای.
- لغو startup هنگام درخواست خروج برنامه.
- عملیات `start`، `stop` و `restart` با جلوگیری از شروع‌های هم‌زمان.

## ارتباط Electron IPC

RPCهای اضافه‌شده در `packages/desktop/src/shared/ipc-rpc/app.ts`:

- `AppEmbeddedLlamaStatus`
- `AppEmbeddedLlamaStart`
- `AppEmbeddedLlamaStop`
- `AppEmbeddedLlamaRestart`

Handlerها در `packages/desktop/src/main/ipc-handlers/app.ts` قرار دارند.

دسترسی این RPCها به renderer اصلی خود برنامه محدود شده است. renderer به API key دسترسی نمی‌گیرد؛ کلید فقط از متد داخلی `connection()` در main process قابل دریافت است.

در زمان خروج برنامه، listener مربوط به `before-quit` ابتدا Runtime را متوقف می‌کند و سپس اجازه خروج نهایی Electron را می‌دهد.

## تست‌ها و ممیزی

فایل تست:

`packages/desktop/src/main/service/embedded-llama.test.ts`

موارد پوشش‌داده‌شده:

- وضعیت اولیه و عدم افشای credentials پیش از readiness
- رد مسیرهای خالی
- رد context size و تعداد GPU layer نامعتبر
- ثبت خطای فایل‌های Runtime یا مدل ناموجود
- بررسی قرارداد Restart و پاک‌ماندن وضعیت پس از رد تنظیمات جایگزین
- مستقل بودن آرایه لاگ خروجی از state داخلی

### نتیجه اعتبارسنجی محلی

در تاریخ ۲۰۲۶-۱۲-۲۲، روی محیط Windows توسعه‌دهنده، پس از دریافت آخرین تغییرات شاخه:

```text
6 pass
0 fail
16 expect() calls
Ran 6 tests across 1 file.
```

Typecheck دسکتاپ نیز موفق شد:

```text
No type errors in 3,942 files across 2 projects
```

فرمان‌های بازتولید:

```powershell
bun --cwd packages/desktop test src/main/service/embedded-llama.test.ts
bun run --cwd packages/desktop typecheck
```

### تست یکپارچه واقعی Runtime

اسکریپت قابل‌بازتولید در مخزن:

`scripts/windows/Test-EmbeddedLlamaRuntime.ts`

این تست همان چرخه واقعی Runtime را اجرا می‌کند: start، دریافت connection داخلی، درخواست احراز هویت‌شده health، inference روی `/completion`، حذف بلوک خالی Qwen3 از خروجی برای مقایسه sentinel، و stop در بلوک `finally`.

اجرای آن در PowerShell:

```powershell
$env:MYD_LLAMA_SERVER = "D:\AI\llama.cpp\cuda12\llama-server.exe"
$env:MYD_LLAMA_MODEL = "D:\AI\Qwen3-4B-Q4_K_M.gguf"
$env:MYD_LLAMA_CONTEXT_SIZE = "2048"
$env:MYD_LLAMA_GPU_LAYERS = "5"
bun run scripts/windows/Test-EmbeddedLlamaRuntime.ts
```

خروجی اجرای واقعی کاربر برای این نسخه از Runtime:

```text
START: ready
HEALTH HTTP: 200
INFERENCE HTTP: 200
NORMALIZED OUTPUT: "MYD_RUNTIME_OK"
SENTINEL PASS: true
INTEGRATION TEST: PASS
FINAL STATE: stopped
RUNTIME CLEANUP: PASS
```

این تست با llama.cpp و مدل GGUF محلی اجرا می‌شود؛ GitHub-hosted CI فقط syntax/build harness، unit tests و typecheck را اجرا می‌کند و ادعای اجرای مدل GPU در runner ابری ندارد.

### اعتبارسنجی خودکار GitHub Actions

Workflow این فاز اکنون با تغییر فایل‌های Runtime/IPC و وابستگی‌های مرتبط فعال می‌شود و این مراحل را اجرا می‌کند:

- نصب وابستگی‌ها با lockfile ثابت
- اجرای تست‌های واحد Embedded Llama Runtime
- اجرای Typecheck بسته دسکتاپ
- بررسی build/syntax اسکریپت یکپارچه‌سازی Bun
- Parse و بررسی safeguardهای اسکریپت PowerShell

وضعیت اجرای CI باید از صفحه Actions شاخه بررسی شود؛ ثبت Workflow به‌تنهایی به معنی موفقیت اجرای آن نیست.

## مرز مسئولیت این فاز

این فاز Runtime را مدیریت می‌کند و endpoint داخلی را آماده می‌سازد. اتصال provider در OpenCode، مسیریابی درخواست‌ها و fallback محلی/ابری در فازهای چهار و پنج انجام می‌شوند. رابط کاربری مدیریت مدل نیز در فاز شش پیاده‌سازی خواهد شد.

## وضعیت

- پیاده‌سازی Runtime Manager: انجام‌شده
- IPC و محدودسازی دسترسی renderer: انجام‌شده
- توقف Runtime هنگام خروج Electron: انجام‌شده
- تست‌های واحد: ۶ تست موفق، صفر ناموفق در محیط Windows توسعه‌دهنده
- typecheck بسته دسکتاپ: موفق، ۳٬۹۴۲ فایل در ۲ پروژه بدون خطا
- اجرای CI روی GitHub Actions: در انتظار نتیجه اجرای Workflow
- تست یکپارچه واقعی از طریق Electron IPC و چرخه عمر child process: هنوز انجام نشده

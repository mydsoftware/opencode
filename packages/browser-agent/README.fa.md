# عامل کنترل مرورگر OpenCode

هسته مستقل کنترل مرورگر، داشبورد وب و عامل‌های ویندوز/اندروید.

## اجرای هسته روی ویندوز

در ریشه مخزن و PowerShell:

```powershell
$env:BROWSER_AGENT_ADMIN_TOKEN = "یک-رمز-تصادفی-حداقل-۲۴-کاراکتر"
$env:BROWSER_AGENT_HOST = "127.0.0.1"
$env:BROWSER_AGENT_CORS_ORIGIN = "http://localhost:5173"
bun run --cwd packages/browser-agent server
```

برای اجرای پنل OpenCode Web، در ترمینال دیگر:

```powershell
bun run dev:web
```

سپس مسیر `/browser-agent` را باز کنید. نشانی سرویس و توکن مدیریت را وارد کنید. مقدار Origin باید دقیقاً با نشانی پنل، شامل پروتکل و پورت، برابر باشد. متغیر قدیمی `BROWSER_AGENT_CORS_ORIGIN` نیز همچنان پشتیبانی می‌شود.

سرویس به‌صورت پیش‌فرض فقط روی localhost گوش می‌دهد. برای دسترسی از شبکه، TLS/WSS، فایروال محدود و تنظیم دقیق Origin الزامی است؛ سرویس را مستقیم و بدون TLS روی اینترنت منتشر نکنید.

## جفت‌سازی دستگاه

از داشبورد «ساخت کد جفت‌سازی» را بزنید. کد تصادفی پنج‌دقیقه‌ای و یک‌بارمصرف است. عامل با همین کد جفت می‌شود؛ توکن مدیریت داخل اپ اندروید ذخیره نمی‌شود. توکن دستگاه در اپ اندروید با Android Keystore رمزگذاری می‌شود.

برای عامل ویندوز، از دستورالعمل زیر استفاده کنید:

```powershell
$headers = @{ Authorization = "Bearer $env:BROWSER_AGENT_ADMIN_TOKEN" }
$pair = Invoke-RestMethod -Method Post -Uri http://127.0.0.1:8787/api/pair -Headers $headers
$pair.code
$body = @{ code = $pair.code; name = "Windows"; platform = "windows" } | ConvertTo-Json
$device = Invoke-RestMethod -Method Post -Uri http://127.0.0.1:8787/api/pair/redeem -ContentType "application/json" -Body $body
$env:BROWSER_AGENT_URL = "http://127.0.0.1:8787"
$env:BROWSER_AGENT_DEVICE_TOKEN = $device.deviceToken
bun run --cwd packages/browser-agent windows
```

## قابلیت‌ها

- داشبورد: فهرست دستگاه‌ها، صف وظایف، ساخت pairing code، ایجاد وظیفه، تأیید و لغو.
- ویندوز: `goto`, `click`, `fill`, `scroll`, `text`, `screenshot`؛ اتصال مجدد خودکار با تأخیر افزایشی و صف موقت رویدادها هنگام قطع ارتباط.
- اندروید: `goto`, `click`, `fill`, `scroll`, `text`؛ اتصال مجدد خودکار و نگهداری موقت رویدادهای اجرا هنگام قطع ارتباط. اسکرین‌شات در عامل اندروید فعلاً پشتیبانی نمی‌شود.
- گام‌های دارای `requiresApproval: true` تا تأیید کاربر در داشبورد متوقف می‌مانند.
- عامل اندروید فقط مرورگر داخلی خودش را کنترل می‌کند و به کوکی‌های Chrome یا برنامه‌های دیگر دسترسی ندارد.

## ساخت اپ اندروید

پوشه `apps/android-browser-agent` را با Android Studio باز کنید. نیازمندی‌ها: JDK 17، Android SDK 35 و Gradle 8.11.1. برای ساخت APK:

```bash
gradle :app:assembleDebug
```

اپ به HTTPS/WSS نیاز دارد. مجوز Accessibility در این نسخه برای گسترش بعدی در نظر گرفته شده و عامل از طریق WebView اختصاصی خود کار می‌کند.

## API

- `POST /api/pair` — ساخت کد جفت‌سازی (نیازمند Bearer admin token)
- `POST /api/pair/redeem` — مصرف کد یک‌بارمصرف و دریافت توکن دستگاه
- `GET /api/devices`
- `GET|POST /api/tasks`
- `GET /api/tasks/:id`
- `GET /api/tasks/:id/events`
- `POST /api/tasks/:id/approve`
- `POST /api/tasks/:id/cancel`
- `/ws` — اتصال WebSocket عامل

## ملاحظات امنیتی

- توکن ادمین را در مخزن یا گزارش‌ها قرار ندهید.
- کد pairing کوتاه‌عمر، تصادفی و یک‌بارمصرف است.
- عامل اندروید navigation به میزبان‌های محلی و IPهای خصوصی را مسدود می‌کند؛ این محافظت جایگزین ممیزی کامل شبکه و بررسی DNS rebinding نیست.
- برای انتشار عمومی، TLS/WSS، rate limiting، ابطال/چرخش توکن و تست امنیتی مستقل لازم است.

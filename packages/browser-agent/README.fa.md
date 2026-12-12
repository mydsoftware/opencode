# عامل کنترل مرورگر OpenCode — ویندوز

این بسته، سرویس مرکزی سبک و عامل ویندوز MVP را اضافه می‌کند. کنترل اندروید در فاز جداگانه با اپ Kotlin پیاده‌سازی خواهد شد.

## نیازمندی‌ها

- Bun مطابق نسخه قفل‌شده مخزن (1.4.4)
- نصب وابستگی‌های workspace
- Windows با Chrome/Chromium سازگار با Playwright

## اجرای سرور

در ریشه مخزن:

```powershell
$env:BROWSER_AGENT_ADMIN_TOKEN = "یک-رمز-تصادفی-حداقل-۲۴-کاراکتر"
$env:BROWSER_AGENT_HOST = "127.0.0.1"
$env:BROWSER_AGENT_CORS_ORIGIN = "http://localhost:4096"
bun run --cwd packages/browser-agent server
```

برای دسترسی شبکه محلی، فقط در شبکه مورد اعتماد HOST را روی IP مورد نظر تنظیم کنید و فایروال را محدود نگه دارید. برای دسترسی اینترنتی، TLS/WSS و پراکسی امن الزامی است؛ سرور را مستقیم و بدون TLS منتشر نکنید.

## داشبورد وب\n\nپس از اجرای OpenCode Web، مسیر `/browser-agent` را باز کنید. نشانی sidecar و توکن مدیریت را وارد کنید. مقدار `BROWSER_AGENT_CORS_ORIGIN` باید دقیقاً با origin داشبورد (شامل پورت) برابر باشد. توکن فقط در فرم همان نشست وارد شود و در کد یا مخزن ذخیره نشود.\n\n## پنل وب و CORS

پنل داخل OpenCode با مسیر `/browser-agent` قابل دسترسی است. برای اتصال پنل به سرویس مستقل، مقدار `BROWSER_AGENT_ALLOWED_ORIGIN` را دقیقاً برابر Origin پنل قرار دهید (شامل پروتکل و پورت). بدون مقداردهی این متغیر، درخواست‌های cross-origin مرورگر رد می‌شوند. درخواست‌های بدون Origin (مانند عامل‌های بومی) همچنان قابل استفاده‌اند.

## جفت‌سازی دستگاه

در ترمینال دیگر:

```powershell
$headers = @{ Authorization = "Bearer $env:BROWSER_AGENT_ADMIN_TOKEN" }
$pair = Invoke-RestMethod -Method Post -Uri http://127.0.0.1:8787/api/pair -Headers $headers
$pair.code
```

کد پنج‌دقیقه‌ای را برای یک بار استفاده به عامل بدهید. مسیر redeem فقط به کد تصادفی یک‌بارمصرف نیاز دارد؛ توکن دستگاه فقط یک بار در پاسخ نمایش داده می‌شود:

```powershell
$body = @{ code = "PAIR_CODE"; name = "Windows"; platform = "windows" } | ConvertTo-Json
$device = Invoke-RestMethod -Method Post -Uri http://127.0.0.1:8787/api/pair/redeem -Headers $headers -ContentType "application/json" -Body $body
$env:BROWSER_AGENT_URL = "http://127.0.0.1:8787"
$env:BROWSER_AGENT_DEVICE_TOKEN = $device.deviceToken
bun run --cwd packages/browser-agent windows
```

## ساخت وظیفه

API با Bearer admin token محافظت می‌شود. نمونه بدنه:

```json
{
  "deviceId": "DEVICE_ID",
  "goal": "عنوان کار",
  "steps": [
    { "type": "goto", "url": "https://example.org" },
    { "type": "text" }
  ]
}
```

در حال حاضر endpointهای مدیریتی عبارت‌اند از:

- `POST /api/pair` و `POST /api/pair/redeem`
- `GET /api/devices`
- `GET|POST /api/tasks`
- `GET /api/tasks/:id`
- `GET /api/tasks/:id/events`
- `POST /api/tasks/:id/approve`
- `POST /api/tasks/:id/cancel`

## عملیات مرورگر مجاز در MVP

`goto`, `click`, `fill`, `scroll`, `text`, `screenshot`.

دسترسی به localhost و IPهای خصوصی در عامل ویندوز به‌صورت پیش‌فرض مسدود است. مرورگر با پنجره قابل مشاهده و پروفایل موقت اختصاصی اجرا می‌شود؛ کوکی‌های مرورگر اصلی کاربر خوانده نمی‌شوند. پرداخت، ارسال نهایی و عملیات حساس باید با گام دارای `requiresApproval: true` مشخص شوند.

## عامل اندروید\n\nپروژه آزمایشی در `apps/android-browser-agent` قرار دارد. راهنمای ساخت در `apps/android-browser-agent/README.fa.md` است. در این نسخه، مسیرهای HTTPS و استخراج متن صفحه پشتیبانی می‌شوند؛ کلیک و ورود داده هنوز فعال نیست.\n\n## محدودیت‌های نسخه فعلی

- سرویس مرکزی مستقل از HTTP API فعلی OpenCode اجرا می‌شود؛ ادغام مستقیم routeها و داشبورد موجود هنوز انجام نشده است.
- این پیاده‌سازی MVP آزمایشی است و پیش از استفاده روی اینترنت باید TLS، rate limiting، ابطال/چرخش توکن، سیاست دقیق شبکه و تست امنیتی تکمیل شود.
- توکن ادمین را در مخزن یا گزارش‌ها قرار ندهید.

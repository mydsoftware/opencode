# فاز ۷ — آزمون یکپارچه و آمادگی عملیاتی

## وضعیت

- آزمون یکپارچه HTTP و WebSocket به بسته `@opencode/browser-agent` اضافه شد.
- اجرای تست یکپارچه و تست Store در GitHub Actions موفق است.
- بررسی نوع داشبورد OpenCode موفق است.
- ساخت APK اندروید در GitHub Actions موفق است.
- نصب APK روی گوشی واقعی و اجرای هم‌زمان عامل ویندوز و اندروید هنوز به‌صورت فیزیکی تأیید نشده است.

## پوشش آزمون خودکار

آزمون `test/server.integration.test.ts` یک سرور مستقل با پایگاه داده موقت راه‌اندازی می‌کند و موارد زیر را بررسی می‌کند:

1. پاسخ health و حفاظت API مدیریت با Bearer Token.
2. رد Origin غیرمجاز و پاسخ preflight مربوط به CORS.
3. ساخت کد جفت‌سازی، ثبت دستگاه و رد استفاده مجدد از کد.
4. احراز هویت دستگاه در WebSocket.
5. تحویل مجدد task صف‌شده پس از اتصال دستگاه.
6. دریافت progress و ثبت رویدادهای task.
7. چرخه درخواست تأیید، تأیید از API و دریافت پیام `task.approved`.
8. تکمیل موفق task و ثبت نتیجه.

## اجرای محلی تست‌ها

از ریشه مخزن:

```bash
bun install --no-save
bun run --cwd packages/browser-agent test
bun run --cwd packages/app typecheck
```

## راه‌اندازی آزمایش دستی

### ۱. سرور

مقادیر زیر را در محیط سرور تنظیم کنید:

```bash
BROWSER_AGENT_ADMIN_TOKEN=<random-secret-at-least-24-characters>
BROWSER_AGENT_HOST=127.0.0.1
BROWSER_AGENT_PORT=8787
BROWSER_AGENT_ALLOWED_ORIGIN=https://<dashboard-domain>
```

سرور را با `bun run --cwd packages/browser-agent server` اجرا کنید. برای دسترسی گوشی، سرویس را پشت reverse proxy یا تونل امن HTTPS قرار دهید؛ اپ اندروید فقط نشانی HTTPS را می‌پذیرد. پورت سرویس را بدون لایه TLS و کنترل دسترسی مستقیماً در اینترنت منتشر نکنید.

### ۲. اندروید

1. APK با نام `app-debug.apk` را از Artifact با نام `opencode-browser-agent-android-debug` در GitHub Actions دریافت کنید.
2. برنامه را نصب و باز کنید.
3. نشانی HTTPS سرور و کد جفت‌سازی داشبورد را وارد کنید.
4. «جفت‌سازی و اتصال» را بزنید و فعال‌شدن دستگاه را در داشبورد بررسی کنید.

### ۳. ویندوز

پس از جفت‌سازی دستگاه ویندوز از داشبورد، توکن دستگاه را در محیط اجرا قرار دهید:

```powershell
$env:BROWSER_AGENT_URL="https://<browser-agent-domain>"
$env:BROWSER_AGENT_DEVICE_TOKEN="<device-token>"
bun run --cwd packages/browser-agent windows
```

مرورگر Chromium توسط Playwright اجرا می‌شود. از توکن دستگاه مانند رمز عبور محافظت کنید.

### ۴. سناریوی پذیرش دستی

- هر دو دستگاه در داشبورد آنلاین باشند.
- یک task ساده به هر دستگاه ارسال و نتیجه دریافت شود.
- task نیازمند تأیید ساخته شود؛ تا قبل از تأیید، عملیات حساس اجرا نشود.
- هنگام اجرای task اتصال یکی از دستگاه‌ها قطع و سپس وصل شود.
- task صف‌شده پس از اتصال مجدد دریافت شود.
- دستگاه اندروید فقط WebView داخلی برنامه را کنترل می‌کند؛ کنترل Chrome یا برنامه‌های دیگر در دامنه این نسخه نیست.

## محدودیت‌های شناخته‌شده

- آزمون خودکار، قرارداد HTTP/WebSocket و state flow سرور را پوشش می‌دهد؛ جایگزین اجرای واقعی Playwright روی ویندوز یا WebView روی گوشی نیست.
- صف رویداد عامل‌ها در حافظه است و با بسته‌شدن کامل فرایند از بین می‌رود.
- task در حال اجرا پس از قطع اتصال خودکار replay نمی‌شود.
- عامل اندروید در این نسخه screenshot را پشتیبانی نمی‌کند.
- فیلتر مقصدهای خصوصی، محافظت کامل در برابر DNS rebinding یا همه حالت‌های SSRF محسوب نمی‌شود.

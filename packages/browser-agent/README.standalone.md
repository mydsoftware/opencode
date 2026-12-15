# عامل مرورگر مستقل ویندوز

این عامل یک برنامه CLI مستقل است و مرورگر Chromium را با Playwright روی همان کامپیوتر اجرا می‌کند. نسخه ویندوز برای اجرا به اپ اندروید، Pairing، توکن دستگاه یا سرور مرکزی نیاز ندارد.

## اجرا

از ریشه مخزن:

```powershell
$env:BROWSER_AGENT_MODEL_MODE = "online"
$env:BROWSER_AGENT_API_KEY = "YOUR_API_KEY"
$env:BROWSER_AGENT_MODEL = "gpt-4o-mini"
bun run --cwd packages/browser-agent windows
```

برای مدل محلی از LM Studio یا Ollama با API سازگار با OpenAI:

```powershell
$env:BROWSER_AGENT_MODEL_MODE = "local"
$env:BROWSER_AGENT_MODEL_URL = "http://127.0.0.1:1234/v1"
$env:BROWSER_AGENT_MODEL = "YOUR_LOCAL_MODEL_ID"
bun run --cwd packages/browser-agent windows
```

برای Ollama می‌توانید آدرس endpoint را به `http://127.0.0.1:11434/v1` تغییر دهید. در حالت local فقط loopback همان کامپیوتر پذیرفته می‌شود. در حالت online، endpoint باید HTTPS باشد.

## رفتار امنیتی
- مقصد مرورگر فقط HTTPS عمومی است؛ localhost و شبکه خصوصی مسدود می‌شوند.
- برای هر کلیک و ورود متن، تأیید صریح در ترمینال لازم است.
- مدل فقط می‌تواند plan محدود JSON با actionهای مجاز تولید کند؛ JavaScript دلخواه اجرا نمی‌شود.
- API key از متغیر محیطی خوانده می‌شود و در فایل پروژه ذخیره نمی‌شود.

## محدودیت‌های نسخه فعلی
- این نسخه CLI است و هنوز رابط گرافیکی تنظیمات ندارد.
- اجرای مدل محلی روی ویندوز از طریق endpoint محلی Ollama/LM Studio انجام می‌شود؛ مدل داخل خود عامل بسته‌بندی نشده است.
- مرورگر اندروید و ویندوز دو runtime مستقل دارند و هیچ وظیفه یا داده‌ای میان آن‌ها همگام نمی‌شود.

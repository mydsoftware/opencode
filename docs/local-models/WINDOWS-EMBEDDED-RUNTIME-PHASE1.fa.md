# آزمون موتور مدل داخلی در ویندوز — فاز ۱

## هدف

این آزمون اثبات می‌کند که فایل اجرایی مستقل llama.cpp می‌تواند مستقیماً فایل GGUF را بارگذاری کند و از طریق endpoint محلی خودش پاسخ تولید کند؛ بدون نصب یا اجرای LM Studio و Ollama.

این اسکریپت نمونه اولیه چرخه عمر Runtime است، نه ادغام نهایی با Electron/OpenCode. در فاز بعد، همین قرارداد به Process Manager دسکتاپ منتقل می‌شود.

## پیش‌نیازها

- Windows 10/11 x64
- PowerShell 5.1 یا جدیدتر
- فایل اجرایی **llama-server.exe** از build رسمی llama.cpp
- یک مدل GGUF سالم و سازگار
- فضای RAM/VRAM کافی برای مدل انتخابی

منبع buildها و راهنمای Windows/CUDA:
- https://github.com/ggml-org/llama.cpp
- https://github.com/ggml-org/llama.cpp/blob/master/docs/build.md
- https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md

برای اولین آزمایش روی سیستم‌های مختلف، ابتدا build CPU را اجرا کنید. سپس در صورت داشتن build CUDA سازگار، همان آزمایش را با تعداد لایه GPU بالاتر تکرار کنید.

## اجرا

از ریشه مخزن:

    powershell -ExecutionPolicy Bypass -File .\scripts\windows\Test-EmbeddedLlama.ps1 -ServerPath "D:\AI\runtime\llama\llama-server.exe" -ModelPath "D:\AI\models\small-instruct-q4.gguf" -ContextSize 4096 -GpuLayers 0

برای آزمون CUDA:

    powershell -ExecutionPolicy Bypass -File .\scripts\windows\Test-EmbeddedLlama.ps1 -ServerPath "D:\AI\runtime\llama-cuda\llama-server.exe" -ModelPath "D:\AI\models\small-instruct-q4.gguf" -ContextSize 4096 -GpuLayers 99

پارامتر **GpuLayers 0** اجرای CPU-only است. مقدار 99 فقط آزمایش offload حداکثری است و در صورت کمبود VRAM باید کمتر شود.

## رفتار اسکریپت

1. مسیر فایل اجرایی و GGUF را اعتبارسنجی می‌کند.
2. یک پورت آزاد روی loopback انتخاب می‌کند.
3. یک کلید تصادفی برای همان اجرای آزمایشی تولید می‌کند.
4. llama-server.exe را به‌عنوان فرایند فرزند اجرا می‌کند و آن را فقط به 127.0.0.1 bind می‌کند.
5. تا آماده شدن مدل، endpoint سلامت /health را بررسی می‌کند.
6. شناسه مدل را از /v1/models می‌خواند.
7. یک درخواست واقعی به /v1/chat/completions می‌فرستد.
8. در هر حالت، فرایند ایجادشده را متوقف می‌کند.
9. لاگ‌ها را در پوشه موقت %TEMP%\myd-llama-smoke نگه می‌دارد.

اسکریپت هیچ ابزار فایل، shell tool یا agent mode موتور را فعال نمی‌کند؛ فقط inference متنی را می‌آزماید.

## معیار قبولی

- فرایند سرور بدون خطا اجرا شود.
- /health وضعیت ok برگرداند.
- /v1/models حداقل یک شناسه مدل برگرداند.
- /v1/chat/completions پاسخ متنی غیرخالی تولید کند.
- پس از پایان تست، فرایند فرزند متوقف شده باشد.
- در آزمایش CPU و CUDA، وضعیت هر دو جداگانه ثبت شود.

## محدودیت اعتبارسنجی

این اسکریپت از طریق GitHub ثبت شده است اما هنوز روی Surface Book 3 اجرا نشده است. بنابراین تا دریافت خروجی واقعی PowerShell، سازگاری CUDA، مصرف RAM/VRAM و سرعت تولید توکن تأییدشده محسوب نمی‌شوند.

## گام بعدی پس از قبولی

- ساخت Process Manager در Electron main process
- مدیریت مسیر runtime و مدل همراه نصب
- مدیریت پورت، secret، health-check، timeout و shutdown
- اتصال provider داخلی OpenCode به endpoint تولیدشده
- بسته‌بندی runtime CPU و CUDA به‌صورت buildهای انتخابی

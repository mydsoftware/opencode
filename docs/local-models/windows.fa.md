# راه‌اندازی مدل محلی در ویندوز

> **وضعیت این راهنما: مسیر قدیمی و سازگاری موقت**
>
> این روش از LM Studio یا Ollama به‌عنوان سرویس خارجی استفاده می‌کند و با هدف نهایی MYD AI Agent که موتور مدل را خودش مدیریت می‌کند، یکسان نیست. برای مسیر مستقل جدید، راهنمای [آزمون Runtime داخلی llama.cpp](WINDOWS-EMBEDDED-RUNTIME-PHASE1.fa.md) را دنبال کنید.

## مسیر مستقل پیشنهادی

1. فایل اجرایی llama-server.exe از build رسمی llama.cpp را تهیه کنید.
2. یک مدل GGUF سالم را در مسیر محلی قرار دهید.
3. اسکریپت زیر را اجرا کنید تا موتور را خودش راه‌اندازی کند، مدل را بارگذاری کند و یک درخواست واقعی گفتگو بفرستد:

    powershell -ExecutionPolicy Bypass -File .\scripts\windows\Test-EmbeddedLlama.ps1 -ServerPath "D:\AI\runtime\llama\llama-server.exe" -ModelPath "D:\AI\models\small-instruct-q4.gguf" -ContextSize 4096 -GpuLayers 0

این تست به LM Studio، Ollama یا API ابری نیاز ندارد. موتور llama.cpp به‌صورت فرایند فرزند اجرا می‌شود و پس از پایان آزمون متوقف خواهد شد.

## مسیر قدیمی: OpenAI-compatible provider

این مسیر فقط برای سازگاری و مقایسه است و برای نسخه نهایی مستقل، مسیر اصلی محسوب نمی‌شود.

### پیش‌نیازها

- اجرای LM Studio یا Ollama روی همان ویندوز
- بارگذاری حداقل یک مدل در برنامه مربوطه
- فعال بودن endpoint محلی:
  - LM Studio: http://127.0.0.1:1234/v1
  - Ollama: http://127.0.0.1:11434/v1

### بررسی endpoint قدیمی

    powershell -ExecutionPolicy Bypass -File .\scripts\windows\Test-LocalModels.ps1

این اسکریپت فقط endpoint مدل‌ها را بررسی می‌کند و هیچ prompt یا داده پروژه‌ای ارسال نمی‌کند.

### محدودیت

این روش صرفاً provider موجود OpenCode را به یک API محلی خارجی وصل می‌کند؛ مدل و چرخه عمر موتور تحت کنترل OpenCode نیستند. بنابراین قبولی این تست به معنی استقلال محصول نیست.

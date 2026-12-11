# آماده‌سازی محیط مستقل اندروید

## تصمیم فنی
نسخه اندروید قرار نیست به کامپیوتر ویندوز وابسته باشد. محیط اجرا روی خود گوشی و در Termux مستقر می‌شود. برای کاهش ناسازگاری Android/Bionic با وابستگی‌های native پروژه، مسیر آزمایشی فعلی استفاده از Ubuntu 24.04 در `proot-distro` است؛ این روش هنوز به معنی تأیید کامل اجرای OpenCode نیست.

نکته مهم: مخزن فعلی به Bun نسخه `1.4.4` وابسته است. اجرای مستقیم Bun/OpenCode در Termux بومی را پشتیبانی‌شده فرض نمی‌کنیم؛ ابتدا محیط Ubuntu proot و smoke test باید موفق شوند.

## مرحله A — Termux
در Termux دستورهای زیر را اجرا کنید:

```bash
termux-setup-storage
pkg update -y
pkg install -y git curl proot-distro openssh
```

برای بررسی وضعیت Termux پیش از ورود به Ubuntu:

```bash
bash scripts/android/diagnose-termux.sh
```

یا اسکریپت آماده نصب ابزارهای پایه را از ریشه مخزن اجرا کنید:

```bash
bash scripts/android/bootstrap-termux.sh
```

اگر Ubuntu هنوز نصب نشده است:

```bash
proot-distro install ubuntu
```

ورود به Ubuntu موجود:

```bash
proot-distro login ubuntu --shared-tmp
```

## مرحله B — آماده‌سازی Ubuntu
در محیط Ubuntu، مخزن را در HOME لینوکس نگه دارید، نه در `/sdcard` یا `~/storage`:

```bash
apt-get update
apt-get install -y git curl
git clone -b feature/personal-agent https://github.com/mydsoftware/opencode.git
cd opencode
bash scripts/android/setup-ubuntu.sh
```

اسکریپت setup ابزارهای کامپایل، SQLite، Python و Bun را آماده می‌کند. نصب Bun از منبع رسمی انجام می‌شود و به اینترنت نیاز دارد.

## مرحله C — گزارش سازگاری
داخل Ubuntu و از ریشه مخزن:

```bash
bash scripts/android/diagnose-ubuntu.sh
```

خروجی کامل را ارسال کنید. این گزارش فقط نسخه‌ها، معماری، حافظه و فضای دیسک را نمایش می‌دهد و رمز یا محتوای فایل‌ها را جمع‌آوری نمی‌کند.

نسخه Bun در اسکریپت روی `1.4.4` قفل شده است تا با مقدار `packageManager` مخزن یکسان باشد. نصب نسخه مشخص با پارامتر tag در راهنمای رسمی Bun مستند شده است. <Link url="https://bun.com/docs/installation" title="راهنمای نصب رسمی Bun"/>. <Cite refs={["turn659893search0"]}/>

## معیار عبور از آماده‌سازی
- [ ] Termux و proot-distro سالم
- [ ] Ubuntu 24.04 ARM64 قابل ورود
- [ ] ابزارهای native نصب شده
- [ ] Bun اجرا می‌شود و معماری `arm64` را گزارش می‌کند
- [ ] نسخه Bun با نسخه موردنیاز مخزن (`1.4.4`) سازگار است
- [ ] نصب وابستگی‌های workspace و اجرای CLI بدون خطای native
- [ ] تست مدل محلی سبک روی گوشی

## محدودیت‌ها و ایمنی
- این اسکریپت‌ها هنوز روی گوشی واقعی اجرا نشده‌اند؛ موفقیت نصب از راه دور قابل ادعا نیست.
- هیچ daemon یا سرور شبکه‌ای به‌صورت خودکار فعال نمی‌شود.
- مدل محلی مرحله بعد است؛ برای گوشی ۸GB ابتدا مدل کوچک Q4 و محدودیت context را اندازه‌گیری می‌کنیم.
- اگر Ubuntu proot فعلی شما از قبل نصب است، دوباره نصبش نکنید.
- برای اجرای روزمره، گوشی باید فضای خالی کافی و خنک‌کاری مناسب داشته باشد.

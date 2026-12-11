#!/data/data/com.termux/files/usr/bin/bash
set -u

echo "== MyOpenCode Termux host diagnostic =="
printf 'Architecture: '; uname -m
printf 'Kernel: '; uname -r
printf 'Termux prefix: %s\n' "${PREFIX:-unknown}"
printf 'Termux home: %s\n' "$HOME"

for bin in pkg proot-distro git curl; do
  if command -v "$bin" >/dev/null 2>&1; then
    printf '%-14s %s\n' "$bin" "$(command -v "$bin")"
  else
    printf '%-14s MISSING\n' "$bin"
  fi
done

echo
if command -v proot-distro >/dev/null 2>&1; then
  echo "Installed distributions:"
  proot-distro list 2>&1 || true
fi

echo
echo "Memory:"
grep -E 'MemTotal|MemAvailable|SwapTotal|SwapFree' /proc/meminfo 2>/dev/null || true
echo
echo "Storage:"
df -h "$HOME" 2>/dev/null || true
echo
echo "Storage permission:"
if [[ -d "$HOME/storage/shared" ]]; then
  echo "Shared storage link exists."
else
  echo "No shared storage link detected; run termux-setup-storage if needed."
fi

echo
echo "Diagnostic complete. No credentials or personal file contents were collected."

#!/usr/bin/env bash
set -u

# Detect Bun installed under the Ubuntu user home in fresh shells.
export PATH="$HOME/.bun/bin:$PATH"

echo "== MyOpenCode Android runtime diagnostic =="
printf 'Date: '; date -Is 2>/dev/null || date
printf 'Kernel: '; uname -a
printf 'Architecture: '; uname -m
printf 'Distro: '; . /etc/os-release 2>/dev/null && echo "${PRETTY_NAME:-unknown}"
printf 'Android/proot hints: '; if [[ -n "${PREFIX:-}" ]]; then echo "Termux environment"; elif grep -qi proot /proc/self/mountinfo 2>/dev/null; then echo "proot likely"; else echo "not detected"; fi

for bin in bash git curl python3 sqlite3 bun node cmake clang; do
  if command -v "$bin" >/dev/null 2>&1; then
    printf '%-10s %s\n' "$bin" "$(command -v "$bin")"
  else
    printf '%-10s %s\n' "$bin" "MISSING"
  fi
done

if command -v bun >/dev/null 2>&1; then
  echo
  echo "Bun smoke test:"
  bun --version
  bun -e 'console.log("bun runtime OK", process.arch, process.platform)' || true
fi

echo
echo "Memory:"
if [[ -r /proc/meminfo ]]; then grep -E 'MemTotal|MemAvailable|SwapTotal|SwapFree' /proc/meminfo; fi
echo
echo "Storage:"
df -h "$HOME" 2>/dev/null || true
echo
echo "Diagnostic complete. No credentials or file contents were collected."

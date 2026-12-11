#!/data/data/com.termux/files/usr/bin/bash
set -Eeuo pipefail

echo "== MyOpenCode Android / Termux bootstrap =="
echo "Architecture: $(uname -m)"
echo "Termux prefix: ${PREFIX:-unknown}"

if [[ "$(uname -m)" != "aarch64" ]]; then
  echo "WARNING: This setup is primarily tested for Android ARM64 (aarch64)." >&2
fi

pkg update -y
pkg install -y proot-distro git curl wget tar unzip zip jq openssh

if ! command -v proot-distro >/dev/null 2>&1; then
  echo "proot-distro installation failed." >&2
  exit 1
fi

echo
echo "Installed Termux prerequisites."
echo "If storage access is not enabled yet, run: termux-setup-storage"
echo "Check Ubuntu container: proot-distro list"
echo "Enter existing Ubuntu: proot-distro login ubuntu --shared-tmp"
echo
echo "Do not clone/build the repository under ~/storage; use the Ubuntu home directory."

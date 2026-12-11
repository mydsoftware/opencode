#!/usr/bin/env bash
set -Eeuo pipefail

echo "== MyOpenCode Android / Ubuntu proot setup =="
ARCH="$(uname -m)"
echo "Architecture: $ARCH"
if [[ "$ARCH" != "aarch64" && "$ARCH" != "arm64" ]]; then
  echo "Unsupported architecture for this Android setup: $ARCH" >&2
  exit 1
fi

if ! grep -qiE 'ubuntu|debian' /etc/os-release; then
  echo "Run this script inside the Ubuntu proot container." >&2
  exit 1
fi

export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y --no-install-recommends \
  ca-certificates curl wget git openssh-client \
  build-essential clang cmake ninja-build pkg-config \
  python3 python3-venv python3-pip \
  sqlite3 libsqlite3-dev libssl-dev \
  unzip zip xz-utils file jq

REQUIRED_BUN_VERSION="1.4.4"
export BUN_INSTALL="${BUN_INSTALL:-$HOME/.bun}"
export PATH="$BUN_INSTALL/bin:$PATH"

# Keep Bun available in future Ubuntu proot login shells.
for startup_file in "$HOME/.profile" "$HOME/.bashrc"; do
  touch "$startup_file"
  if ! grep -Fqx 'export PATH="$HOME/.bun/bin:$PATH"' "$startup_file"; then
    printf '\n# MyOpenCode: Bun runtime\nexport PATH="$HOME/.bun/bin:$PATH"\n' >> "$startup_file"
  fi
done

CURRENT_BUN_VERSION="$(bun --version 2>/dev/null || true)"
if [[ "$CURRENT_BUN_VERSION" != "$REQUIRED_BUN_VERSION" ]]; then
  echo
  echo "Installing required Bun version $REQUIRED_BUN_VERSION (found: ${CURRENT_BUN_VERSION:-none})..."
  curl -fsSL https://bun.sh/install | bash -s "bun-v$REQUIRED_BUN_VERSION"
  export PATH="$BUN_INSTALL/bin:$PATH"
fi

if ! command -v bun >/dev/null 2>&1; then
  echo "Bun installation did not produce an executable." >&2
  exit 1
fi

ACTUAL_BUN_VERSION="$(bun --version)"
if [[ "$ACTUAL_BUN_VERSION" != "$REQUIRED_BUN_VERSION" ]]; then
  echo "Expected Bun $REQUIRED_BUN_VERSION but found $ACTUAL_BUN_VERSION." >&2
  exit 1
fi

echo
echo "Bun version: $ACTUAL_BUN_VERSION"
echo "Required repository version: $REQUIRED_BUN_VERSION (matched)"
echo "Node: $(command -v node || true)"
echo "Git: $(git --version)"
echo "Python: $(python3 --version)"
echo "SQLite: $(sqlite3 --version | head -n 1)"
echo
echo "Base Android build environment is ready."
echo "Next: run scripts/android/diagnose-ubuntu.sh, then clone the repo in Ubuntu HOME."

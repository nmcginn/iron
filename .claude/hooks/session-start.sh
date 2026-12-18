#!/usr/bin/env bash
# Gets a fresh cloud session to the point where `make check` can run.
# Local sessions are left alone: reinstalling someone's dependencies at every
# session start would be slow and surprising.
set -euo pipefail

[ "${CLAUDE_CODE_REMOTE:-}" = "true" ] || exit 0
cd "${CLAUDE_PROJECT_DIR:-$(dirname "$0")/../..}"

# The container ships Chromium here; point Playwright at it instead of downloading.
if [ -x /opt/pw-browsers/chromium ] && [ -n "${CLAUDE_ENV_FILE:-}" ]; then
  echo 'export PLAYWRIGHT_CHROMIUM_PATH=/opt/pw-browsers/chromium' >> "$CLAUDE_ENV_FILE"
fi

# Node, pinned in .nvmrc. The container ships an older one, so fetch the pinned
# release from nodejs.org when it differs (the same way tofu is handled below).
if [ -f .nvmrc ]; then
  want="$(tr -d '[:space:]v' < .nvmrc)"
  have="$(node --version 2>/dev/null | tr -d v || true)"
  if [ "$have" != "$want" ]; then
    curl -fsSL "https://nodejs.org/dist/v${want}/node-v${want}-linux-x64.tar.xz" \
      | tar -xJ -C /usr/local --strip-components=1
  fi
fi

# rust-toolchain.toml makes rustup install the pinned toolchain on first use.
cargo fetch --locked

if [ -f package-lock.json ]; then
  npm ci --no-audit --no-fund
fi

# OpenTofu, pinned in .opentofu-version, from GitHub releases (github.com is
# reachable from cloud sessions; get.opentofu.org may not be). Provider
# downloads during `tofu init` still need registry.opentofu.org allowed.
if [ -f .opentofu-version ]; then
  want="$(tr -d '[:space:]' < .opentofu-version)"
  have="$(tofu version 2>/dev/null | head -n1 | sed -n 's/^OpenTofu v//p' || true)"
  if [ "$have" != "$want" ]; then
    tmp="$(mktemp -d)"
    curl -fsSL -o "$tmp/tofu.zip" \
      "https://github.com/opentofu/opentofu/releases/download/v${want}/tofu_${want}_linux_amd64.zip"
    unzip -o -q "$tmp/tofu.zip" tofu -d /usr/local/bin
    rm -rf "$tmp"
  fi
fi

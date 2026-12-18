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

# Before M0 there is nothing to install.
[ -f Cargo.toml ] || exit 0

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

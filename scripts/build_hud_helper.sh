#!/bin/zsh
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
BUNDLE="$PROJECT_DIR/bin/ContextHUDHelper.app"
STAGE_DIR="$(mktemp -d "$PROJECT_DIR/.hud-build.XXXXXX")"
trap 'rm -rf "$STAGE_DIR"' EXIT

mkdir -p "$STAGE_DIR/ContextHUDHelper.app/Contents/MacOS"
cp "$PROJECT_DIR/Info.plist" "$STAGE_DIR/ContextHUDHelper.app/Contents/Info.plist"
mkdir -p "$STAGE_DIR/module-cache"

xcrun swiftc "$PROJECT_DIR/src/macos_context_hud.swift" \
  -module-cache-path "$STAGE_DIR/module-cache" \
  -o "$STAGE_DIR/ContextHUDHelper.app/Contents/MacOS/ContextHUDHelper" \
  -framework Cocoa -framework CoreGraphics

/usr/bin/codesign --force --deep --sign - "$STAGE_DIR/ContextHUDHelper.app"
mkdir -p "$PROJECT_DIR/bin"
if [[ -e "$BUNDLE" ]]; then
  rm -rf "$BUNDLE"
fi
mv "$STAGE_DIR/ContextHUDHelper.app" "$BUNDLE"
print "已成功构建 $BUNDLE"

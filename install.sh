#!/bin/zsh
set -euo pipefail

REPO_URL="${AGY_CONTEXT_MONITOR_REPO:-https://github.com/FelixMubi/antigravity-context-monitor.git}"
TARGET_DIR="${AGY_CONTEXT_MONITOR_DIR:-$HOME/.gemini/antigravity/scratch/agy-context-monitor}"

SCRIPT_DIR="$(cd "$(dirname "$0")" 2>/dev/null && pwd || pwd)"
if [[ -f "$SCRIPT_DIR/plugin.json" && -f "$SCRIPT_DIR/scripts/install.mjs" ]]; then
  PROJECT_DIR="$SCRIPT_DIR"
else
  mkdir -p "$(dirname "$TARGET_DIR")"
  if [[ -d "$TARGET_DIR/.git" ]]; then
    print "正在更新本地仓库: $TARGET_DIR"
    git -C "$TARGET_DIR" pull --ff-only
  elif [[ -d "$TARGET_DIR" && -f "$TARGET_DIR/plugin.json" ]]; then
    print "复用已有本地项目目录: $TARGET_DIR"
  else
    print "正在从 $REPO_URL 克隆项目到 $TARGET_DIR ..."
    git clone "$REPO_URL" "$TARGET_DIR"
  fi
  PROJECT_DIR="$TARGET_DIR"
fi

cd "$PROJECT_DIR"
/bin/zsh "$PROJECT_DIR/scripts/build_hud_helper.sh"
node "$PROJECT_DIR/scripts/install.mjs" "$@"

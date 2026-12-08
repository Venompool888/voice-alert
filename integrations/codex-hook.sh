#!/bin/bash
# Codex PermissionRequest 钩子：等你批准时出声（来自 Codex，某某项目需要你批准）
JQ_BIN=$(command -v jq 2>/dev/null || echo /usr/bin/jq)
in=$(cat)
cwd=$("$JQ_BIN" -r '.cwd // empty' <<<"$in" 2>/dev/null)
target="${cwd:-$PWD}"
proj=""
if [ -n "$target" ] && [ "$target" != "$HOME" ]; then
  proj=$(basename "$target")
fi

if [ -n "$proj" ]; then
  "$HOME/.local/bin/voice-alert" --from codex --project "$proj" --approve "" >/dev/null 2>&1 || true
else
  "$HOME/.local/bin/voice-alert" --from codex --approve "" >/dev/null 2>&1 || true
fi
exit 0

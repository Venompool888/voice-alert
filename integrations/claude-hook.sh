#!/bin/bash
# Claude Code Notification 钩子：等你批准时出声（来自 Claude Code，某某项目需要你批准）
JQ_BIN=$(command -v jq 2>/dev/null || echo /usr/bin/jq)
in=$(cat)
type=$("$JQ_BIN" -r '.notification_type // empty' <<<"$in" 2>/dev/null)
cwd=$("$JQ_BIN" -r '.cwd // empty' <<<"$in" 2>/dev/null)
target="${cwd:-$PWD}"
proj=""
if [ -n "$target" ] && [ "$target" != "$HOME" ]; then
  proj=$(basename "$target")
fi

case "$type" in
  permission_prompt|elicitation_dialog)
    if [ -n "$proj" ]; then
      "$HOME/.local/bin/voice-alert" --from claude --project "$proj" --approve "" >/dev/null 2>&1 || true
    else
      "$HOME/.local/bin/voice-alert" --from claude --approve "" >/dev/null 2>&1 || true
    fi
    ;;
esac
exit 0

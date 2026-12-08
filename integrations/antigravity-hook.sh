#!/bin/bash
# Antigravity PreToolUse (ask_question) 钩子：向用户发起提问时自动唤醒语音提醒
JQ_BIN=$(command -v jq 2>/dev/null || echo /usr/bin/jq)
in=$(cat)
ws=$("$JQ_BIN" -r '.workspacePaths[0] // .cwd // empty' <<<"$in" 2>/dev/null)
proj=""
if [ -n "$ws" ] && [ "$ws" != "$HOME" ]; then
  proj=$(basename "$ws")
fi

cfg="$HOME/.config/voice-alert/config.json"
enabled="true"
if [ -f "$cfg" ]; then
  enabled=$("$JQ_BIN" -r 'if has("antigravityHookEnabled") then (.antigravityHookEnabled | tostring) else "true" end' "$cfg" 2>/dev/null || echo "true")
fi

if [ "$enabled" = "true" ] && [ -x "$HOME/.local/bin/voice-alert" ]; then
  if [ -n "$proj" ]; then
    "$HOME/.local/bin/voice-alert" --from antigravity --project "$proj" --approve "需要你回答一个问题" </dev/null >/dev/null 2>&1 &
  else
    "$HOME/.local/bin/voice-alert" --from antigravity --approve "需要你回答一个问题" </dev/null >/dev/null 2>&1 &
  fi
fi

printf '%s\n' '{"decision":"allow"}'
exit 0

#!/usr/bin/env bash
set -euo pipefail

REPO_DIR="$(cd "$(dirname "$0")/.." && pwd)"
CLI_ENTRY="${REPO_DIR}/bin/voice-alert"
LOCAL_BIN_DIR="${HOME}/.local/bin"
WRAPPER_PATH="${LOCAL_BIN_DIR}/voice-alert"

# Resolve node binary across common macOS locations
export PATH="${HOME}/.local/bin:/opt/homebrew/bin:/usr/local/bin:${PATH}"
NODE_BIN="$(command -v node || true)"
if [ -z "${NODE_BIN}" ]; then
  echo "Error: Node.js (>= 20) is required but not found in PATH." >&2
  exit 1
fi

mkdir -p "${LOCAL_BIN_DIR}"
# Remove any previous symlink before writing the wrapper so we never overwrite the target script.
rm -f "${WRAPPER_PATH}"
cat > "${WRAPPER_PATH}" <<EOF
#!/bin/sh
export PATH="\$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:\$PATH"
exec "${NODE_BIN}" "${CLI_ENTRY}" "\$@"
EOF
chmod 755 "${WRAPPER_PATH}"
echo "Installed CLI wrapper -> ${WRAPPER_PATH}"

# 1. Claude Code skill & hook
mkdir -p "${HOME}/.claude/skills/voice-alert" "${HOME}/.claude/hooks"
cp "${REPO_DIR}/integrations/claude-SKILL.md" "${HOME}/.claude/skills/voice-alert/SKILL.md"
cp "${REPO_DIR}/integrations/claude-hook.sh" "${HOME}/.claude/hooks/voice-alert-notify.sh"
chmod 755 "${HOME}/.claude/hooks/voice-alert-notify.sh"

"${NODE_BIN}" -e '
const fs = require("fs");
const file = process.argv[1];
let data = {};
try { data = JSON.parse(fs.readFileSync(file, "utf8")); } catch {}
data.hooks = data.hooks && typeof data.hooks === "object" ? data.hooks : {};
const list = Array.isArray(data.hooks.Notification) ? data.hooks.Notification : [];
const exists = JSON.stringify(list).includes("voice-alert-notify.sh");
if (!exists) {
  list.push({
    matcher: "permission_prompt|elicitation_dialog",
    hooks: [{ type: "command", command: "~/.claude/hooks/voice-alert-notify.sh", timeout: 10 }],
  });
  data.hooks.Notification = list;
  fs.writeFileSync(file, JSON.stringify(data, null, 2) + "\n");
}
' "${HOME}/.claude/settings.json"
echo "Configured Claude Code skill & hook"

# 2. Codex skill & hook
mkdir -p "${HOME}/.codex/skills/voice-alert" "${HOME}/.codex/hooks-scripts"
cp "${REPO_DIR}/integrations/codex-SKILL.md" "${HOME}/.codex/skills/voice-alert/SKILL.md"
cp "${REPO_DIR}/integrations/codex-hook.sh" "${HOME}/.codex/hooks-scripts/voice-alert-approve.sh"
chmod 755 "${HOME}/.codex/hooks-scripts/voice-alert-approve.sh"

"${NODE_BIN}" -e '
const fs = require("fs");
const file = process.argv[1];
let data = {};
try { data = JSON.parse(fs.readFileSync(file, "utf8")); } catch {}
data.hooks = data.hooks && typeof data.hooks === "object" ? data.hooks : {};
const list = Array.isArray(data.hooks.PermissionRequest) ? data.hooks.PermissionRequest : [];
const exists = JSON.stringify(list).includes("voice-alert-approve.sh");
if (!exists) {
  list.push({
    hooks: [{ type: "command", command: "~/.codex/hooks-scripts/voice-alert-approve.sh", timeout: 10 }],
  });
  data.hooks.PermissionRequest = list;
  fs.writeFileSync(file, JSON.stringify(data, null, 2) + "\n");
}
' "${HOME}/.codex/hooks.json"
echo "Configured Codex skill & hook"

# 3. Antigravity skill & hook
mkdir -p "${HOME}/.gemini/config/skills/voice-alert" "${HOME}/.gemini/config/hooks"
cp "${REPO_DIR}/integrations/antigravity-SKILL.md" "${HOME}/.gemini/config/skills/voice-alert/SKILL.md"
cp "${REPO_DIR}/integrations/antigravity-hook.sh" "${HOME}/.gemini/config/hooks/voice-alert-ask.sh"
chmod 755 "${HOME}/.gemini/config/hooks/voice-alert-ask.sh"

"${NODE_BIN}" -e '
const fs = require("fs");
const file = process.argv[1];
let data = {};
try { data = JSON.parse(fs.readFileSync(file, "utf8")); } catch {}
if (!JSON.stringify(data).includes("voice-alert-ask.sh")) {
  data["voice-alert-ask"] = {
    PreToolUse: [
      {
        matcher: "ask_question",
        hooks: [{ type: "command", command: "~/.gemini/config/hooks/voice-alert-ask.sh", timeout: 5 }],
      },
    ],
  };
  fs.writeFileSync(file, JSON.stringify(data, null, 2) + "\n");
}
' "${HOME}/.gemini/config/hooks.json"
echo "Configured Antigravity skill & hook"

echo ""
echo "Done! Next steps:"
echo "  1. Set your DeepSeek API key: voice-alert config set-key"
echo "  2. Verify setup & connection: voice-alert doctor --test"
echo "  3. Open local Web UI:         voice-alert ui"

import fs from 'node:fs';
import {
  ANTIGRAVITY_HOOKS_FILE,
  ANTIGRAVITY_HOOK_SCRIPT,
  ANTIGRAVITY_SKILL_FILE,
  CLAUDE_HOOK_SCRIPT,
  CLAUDE_SETTINGS_FILE,
  CLAUDE_SKILL_FILE,
  CODEX_HOOKS_FILE,
  CODEX_HOOK_SCRIPT,
  CODEX_SKILL_FILE,
  LOCAL_BIN_SYMLINK,
} from './paths.mjs';

function fileContains(filePath, needle) {
  try {
    return fs.readFileSync(filePath, 'utf8').includes(needle);
  } catch {
    return false;
  }
}

function isExecutable(filePath) {
  try {
    fs.accessSync(filePath, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function getIntegrationStatus() {
  let symlinkOk = false;
  let symlinkTarget = '';
  try {
    const st = fs.lstatSync(LOCAL_BIN_SYMLINK);
    symlinkOk = st.isSymbolicLink() || st.isFile();
    if (st.isSymbolicLink()) symlinkTarget = fs.readlinkSync(LOCAL_BIN_SYMLINK);
  } catch {}

  const claudeSkill = fs.existsSync(CLAUDE_SKILL_FILE);
  const claudeHookScript = isExecutable(CLAUDE_HOOK_SCRIPT);
  const claudeSettingsOk = fileContains(CLAUDE_SETTINGS_FILE, 'voice-alert-notify.sh');
  const claudeUnified = fileContains(CLAUDE_HOOK_SCRIPT, '.local/bin/voice-alert');

  const codexSkill = fs.existsSync(CODEX_SKILL_FILE);
  const codexHookScript = isExecutable(CODEX_HOOK_SCRIPT);
  const codexHooksOk = fileContains(CODEX_HOOKS_FILE, 'voice-alert-approve.sh');
  const codexUnified = fileContains(CODEX_HOOK_SCRIPT, '.local/bin/voice-alert');

  const agySkill = fs.existsSync(ANTIGRAVITY_SKILL_FILE);
  const agyHookScript = isExecutable(ANTIGRAVITY_HOOK_SCRIPT);
  const agyHooksOk = fileContains(ANTIGRAVITY_HOOKS_FILE, 'voice-alert-ask.sh');
  const agyUnified = fileContains(ANTIGRAVITY_HOOK_SCRIPT, '.local/bin/voice-alert');

  return {
    cli: {
      path: LOCAL_BIN_SYMLINK,
      installed: symlinkOk,
      target: symlinkTarget,
    },
    agents: [
      {
        id: 'claude',
        name: 'Claude Code',
        skillPath: CLAUDE_SKILL_FILE,
        skillInstalled: claudeSkill,
        hookPath: CLAUDE_HOOK_SCRIPT,
        hookConfigured: claudeHookScript && claudeSettingsOk && claudeUnified,
        hookEvent: 'Notification (permission_prompt / elicitation_dialog)',
      },
      {
        id: 'codex',
        name: 'Codex',
        skillPath: CODEX_SKILL_FILE,
        skillInstalled: codexSkill,
        hookPath: CODEX_HOOK_SCRIPT,
        hookConfigured: codexHookScript && codexHooksOk && codexUnified,
        hookEvent: 'PermissionRequest',
      },
      {
        id: 'antigravity',
        name: 'Antigravity',
        skillPath: ANTIGRAVITY_SKILL_FILE,
        skillInstalled: agySkill,
        hookPath: ANTIGRAVITY_HOOK_SCRIPT,
        hookConfigured: agyHookScript && agyHooksOk && agyUnified,
        hookEvent: 'PreToolUse (ask_question)',
      },
    ],
  };
}

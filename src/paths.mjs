import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const PROJECT_ROOT = path.resolve(__dirname, '..');
export const UI_DIR = path.join(PROJECT_ROOT, 'ui');
export const WORKER_PATH = path.join(PROJECT_ROOT, 'src', 'worker.mjs');
export const CLI_BIN_PATH = path.join(PROJECT_ROOT, 'bin', 'voice-alert');

export const HOME_DIR = os.homedir();
export const CONFIG_DIR = path.join(HOME_DIR, '.config', 'voice-alert');
export const CONFIG_FILE = path.join(CONFIG_DIR, 'config.json');
export const DEEPSEEK_KEY_FILE = path.join(CONFIG_DIR, 'deepseek.key');
export const CUSTOM_KEY_FILE = path.join(CONFIG_DIR, 'custom.key');
export const CACHE_DIR = path.join(CONFIG_DIR, 'cache');
export const RUNTIME_DIR = path.join(CONFIG_DIR, 'runtime');
export const HISTORY_FILE = path.join(CONFIG_DIR, 'history.jsonl');
export const WATCH_FILE = path.join(CONFIG_DIR, 'watch.json');

export const PLAY_LOCK_DIR = path.join(RUNTIME_DIR, 'play.lock');
export const PLAY_LOCK_PID_FILE = path.join(PLAY_LOCK_DIR, 'pid');
export const NAG_PID_FILE = path.join(RUNTIME_DIR, 'nag.pid');
export const NAG_SRC_FILE = path.join(RUNTIME_DIR, 'nag.src');
export const LOOP_PID_FILE = path.join(RUNTIME_DIR, 'loop.pid');
export const PLAYER_PID_FILE = path.join(RUNTIME_DIR, 'player.pid');
export const STOP_STAMP_FILE = path.join(RUNTIME_DIR, 'stop.stamp');
export const LAST_PLAY_FILE = path.join(RUNTIME_DIR, 'last_play.stamp');
export const ACTIVE_STATUS_FILE = path.join(RUNTIME_DIR, 'status.json');

// Legacy DSH locations for automatic one-time migration (never modified)
export const LEGACY_DSH_KEY_FILE = path.join(HOME_DIR, '.dsh', 'secrets', 'deepseek.key');
export const LEGACY_DSH_ALT_KEY_FILE = path.join(HOME_DIR, '.dsh', 'state', 'voice-alert', 'dsh-deepseek.key');
export const LEGACY_DSH_ENV_FILE = path.join(HOME_DIR, '.dsh', 'state', 'voice-alert', 'config.env');

// Agent integration paths
export const LOCAL_BIN_SYMLINK = path.join(HOME_DIR, '.local', 'bin', 'voice-alert');
export const CLAUDE_SKILL_FILE = path.join(HOME_DIR, '.claude', 'skills', 'voice-alert', 'SKILL.md');
export const CLAUDE_HOOK_SCRIPT = path.join(HOME_DIR, '.claude', 'hooks', 'voice-alert-notify.sh');
export const CLAUDE_SETTINGS_FILE = path.join(HOME_DIR, '.claude', 'settings.json');

export const CODEX_SKILL_FILE = path.join(HOME_DIR, '.codex', 'skills', 'voice-alert', 'SKILL.md');
export const CODEX_HOOK_SCRIPT = path.join(HOME_DIR, '.codex', 'hooks-scripts', 'voice-alert-approve.sh');
export const CODEX_HOOKS_FILE = path.join(HOME_DIR, '.codex', 'hooks.json');

export const ANTIGRAVITY_SKILL_FILE = path.join(HOME_DIR, '.gemini', 'config', 'skills', 'voice-alert', 'SKILL.md');
export const ANTIGRAVITY_HOOK_SCRIPT = path.join(HOME_DIR, '.gemini', 'config', 'hooks', 'voice-alert-ask.sh');
export const ANTIGRAVITY_HOOKS_FILE = path.join(HOME_DIR, '.gemini', 'config', 'hooks.json');

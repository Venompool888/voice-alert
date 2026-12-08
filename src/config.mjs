import fs from 'node:fs';
import path from 'node:path';
import {
  CACHE_DIR,
  CONFIG_DIR,
  CONFIG_FILE,
  CUSTOM_KEY_FILE,
  DEEPSEEK_KEY_FILE,
  LEGACY_DSH_ALT_KEY_FILE,
  LEGACY_DSH_ENV_FILE,
  LEGACY_DSH_KEY_FILE,
  RUNTIME_DIR,
  WATCH_FILE,
} from './paths.mjs';

export const DEFAULT_CONFIG = {
  engine: 'deepseek', // 'deepseek' | 'say'
  provider: 'official', // 'official' | 'custom'
  baseUrl: 'https://api.deepseek.com',
  voiceId: 'stella', // 'stella' | 'tide'
  cloudRate: 1.0, // 0.5 .. 2.5
  trimSilence: true,
  maxPauseMs: 240,
  dspEngine: 'auto', // 'auto' | 'wsola' | 'ffmpeg'
  lang: 'zh', // 'zh' | 'en' | 'ja' | 'ko'
  sayVoice: '',
  sayRate: 185,
  mode: 'smart', // 'smart' | 'direct'
  muted: false,
  autoVolume: true,
  minVolume: 45,
  chime: true,
  banner: true,
  dedupeSec: 20,
  idleAfterSec: 30,
  nagGap1Sec: 30,
  nagGap2Sec: 120,
  nagSwitchCount: 5,
  nagMaxSec: 1200,
  nagPollSec: 2,
  approvalEnabled: true,
  antigravityHookEnabled: true,
  defaultWatchHours: 4,
};

export const VALID_ENGINES = new Set(['deepseek', 'say']);
export const VALID_PROVIDERS = new Set(['official', 'custom']);
export const VALID_VOICES = new Set(['stella', 'tide']);
export const VALID_LANGS = new Set(['zh', 'en', 'ja', 'ko']);
export const VALID_MODES = new Set(['smart', 'direct']);
export const VALID_DSP_ENGINES = new Set(['auto', 'wsola', 'ffmpeg']);

export function ensureDirs() {
  fs.mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 });
  fs.mkdirSync(CACHE_DIR, { recursive: true, mode: 0o755 });
  fs.mkdirSync(RUNTIME_DIR, { recursive: true, mode: 0o755 });
}

export function readFirstNonEmptyLine(filePath) {
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (trimmed && !trimmed.startsWith('#')) return trimmed;
    }
  } catch {
    return null;
  }
  return null;
}

function parseLegacyDshEnv(filePath) {
  const result = {};
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const idx = trimmed.indexOf('=');
      if (idx === -1) continue;
      const k = trimmed.slice(0, idx).trim();
      let v = trimmed.slice(idx + 1).trim();
      if ((v.startsWith("'") && v.endsWith("'")) || (v.startsWith('"') && v.endsWith('"'))) {
        v = v.slice(1, -1);
      }
      result[k] = v;
    }
  } catch {
    return result;
  }
  return result;
}

function clampNumber(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function sanitizeConfig(raw = {}) {
  const merged = { ...DEFAULT_CONFIG, ...raw };
  return {
    engine: VALID_ENGINES.has(merged.engine) ? merged.engine : DEFAULT_CONFIG.engine,
    provider: VALID_PROVIDERS.has(merged.provider) ? merged.provider : DEFAULT_CONFIG.provider,
    baseUrl: typeof merged.baseUrl === 'string' && merged.baseUrl.trim()
      ? merged.baseUrl.trim()
      : DEFAULT_CONFIG.baseUrl,
    voiceId: VALID_VOICES.has(merged.voiceId) ? merged.voiceId : DEFAULT_CONFIG.voiceId,
    cloudRate: clampNumber(merged.cloudRate, 0.5, 2.5, DEFAULT_CONFIG.cloudRate),
    trimSilence: Boolean(merged.trimSilence),
    maxPauseMs: Math.round(clampNumber(merged.maxPauseMs, 80, 1000, DEFAULT_CONFIG.maxPauseMs)),
    dspEngine: VALID_DSP_ENGINES.has(merged.dspEngine) ? merged.dspEngine : DEFAULT_CONFIG.dspEngine,
    lang: VALID_LANGS.has(merged.lang) ? merged.lang : DEFAULT_CONFIG.lang,
    sayVoice: typeof merged.sayVoice === 'string' ? merged.sayVoice.trim() : '',
    sayRate: Math.round(clampNumber(merged.sayRate, 90, 360, DEFAULT_CONFIG.sayRate)),
    mode: VALID_MODES.has(merged.mode) ? merged.mode : DEFAULT_CONFIG.mode,
    muted: Boolean(merged.muted),
    autoVolume: Boolean(merged.autoVolume),
    minVolume: Math.round(clampNumber(merged.minVolume, 0, 100, DEFAULT_CONFIG.minVolume)),
    chime: Boolean(merged.chime),
    banner: Boolean(merged.banner),
    dedupeSec: Math.round(clampNumber(merged.dedupeSec, 0, 600, DEFAULT_CONFIG.dedupeSec)),
    idleAfterSec: Math.round(clampNumber(merged.idleAfterSec, 1, 600, DEFAULT_CONFIG.idleAfterSec)),
    nagGap1Sec: Math.round(clampNumber(merged.nagGap1Sec, 5, 600, DEFAULT_CONFIG.nagGap1Sec)),
    nagGap2Sec: Math.round(clampNumber(merged.nagGap2Sec, 10, 1800, DEFAULT_CONFIG.nagGap2Sec)),
    nagSwitchCount: Math.round(clampNumber(merged.nagSwitchCount, 1, 50, DEFAULT_CONFIG.nagSwitchCount)),
    nagMaxSec: Math.round(clampNumber(merged.nagMaxSec, 30, 7200, DEFAULT_CONFIG.nagMaxSec)),
    nagPollSec: Math.round(clampNumber(merged.nagPollSec, 1, 30, DEFAULT_CONFIG.nagPollSec)),
    approvalEnabled: Boolean(merged.approvalEnabled),
    antigravityHookEnabled: Boolean(merged.antigravityHookEnabled),
    defaultWatchHours: Math.round(clampNumber(merged.defaultWatchHours, 1, 24, DEFAULT_CONFIG.defaultWatchHours)),
  };
}

let migratedOnce = false;

export function runAutoMigration() {
  if (migratedOnce) return;
  migratedOnce = true;
  ensureDirs();

  // Migrate DeepSeek API key from DSH if target file does not exist yet
  if (!fs.existsSync(DEEPSEEK_KEY_FILE)) {
    const legacyKey = readFirstNonEmptyLine(LEGACY_DSH_KEY_FILE) || readFirstNonEmptyLine(LEGACY_DSH_ALT_KEY_FILE);
    if (legacyKey) {
      fs.writeFileSync(DEEPSEEK_KEY_FILE, `${legacyKey}\n`, { mode: 0o600 });
      try {
        fs.chmodSync(DEEPSEEK_KEY_FILE, 0o600);
      } catch {}
    }
  }

  // Migrate legacy voice preferences on initial config creation only
  if (!fs.existsSync(CONFIG_FILE)) {
    const initial = { ...DEFAULT_CONFIG };
    const envCfg = parseLegacyDshEnv(LEGACY_DSH_ENV_FILE);
    if (VALID_VOICES.has(envCfg.VA_CFG_VOICE_ID)) initial.voiceId = envCfg.VA_CFG_VOICE_ID;
    if (VALID_ENGINES.has(envCfg.VA_CFG_ENGINE)) initial.engine = envCfg.VA_CFG_ENGINE;
    if (VALID_LANGS.has(envCfg.VA_CFG_LANG)) initial.lang = envCfg.VA_CFG_LANG;
    if (envCfg.VA_CFG_SAY_VOICE) initial.sayVoice = envCfg.VA_CFG_SAY_VOICE;
    if (envCfg.VA_CFG_CLOUD_RATE) {
      initial.cloudRate = clampNumber(envCfg.VA_CFG_CLOUD_RATE, 0.5, 2.5, DEFAULT_CONFIG.cloudRate);
    }
    if (envCfg.VA_CFG_IDLE_NAG === '0') initial.mode = 'direct';
    saveConfig(initial);
  }
}

export function loadConfig() {
  runAutoMigration();
  try {
    const parsed = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
    return sanitizeConfig(parsed);
  } catch {
    return sanitizeConfig(DEFAULT_CONFIG);
  }
}

export function saveConfig(nextConfig) {
  ensureDirs();
  const clean = sanitizeConfig(nextConfig);
  const tmp = `${CONFIG_FILE}.tmp.${process.pid}`;
  fs.writeFileSync(tmp, `${JSON.stringify(clean, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(tmp, CONFIG_FILE);
  return clean;
}

export function updateConfig(patch) {
  const current = loadConfig();
  return saveConfig({ ...current, ...patch });
}

export function getKeyFilePath(provider = 'official') {
  return provider === 'custom' ? CUSTOM_KEY_FILE : DEEPSEEK_KEY_FILE;
}

export function getApiKey(provider = 'official') {
  runAutoMigration();
  if (provider === 'official' && process.env.DEEPSEEK_API_KEY?.trim()) {
    return process.env.DEEPSEEK_API_KEY.trim();
  }
  const filePath = getKeyFilePath(provider);
  return readFirstNonEmptyLine(filePath);
}

export function setApiKey(provider = 'official', keyValue = '') {
  ensureDirs();
  const filePath = getKeyFilePath(provider);
  const trimmed = String(keyValue || '').trim();
  if (!trimmed) {
    try {
      fs.unlinkSync(filePath);
    } catch {}
    return false;
  }
  const tmp = `${filePath}.tmp.${process.pid}`;
  fs.writeFileSync(tmp, `${trimmed}\n`, { mode: 0o600 });
  fs.chmodSync(tmp, 0o600);
  fs.renameSync(tmp, filePath);
  return true;
}

export function maskApiKey(key) {
  if (!key || typeof key !== 'string') return '';
  const trimmed = key.trim();
  if (trimmed.length <= 8) return '••••';
  return `${trimmed.slice(0, 3)}••••${trimmed.slice(-4)}`;
}

export function getWatchStatus() {
  ensureDirs();
  try {
    const data = JSON.parse(fs.readFileSync(WATCH_FILE, 'utf8'));
    const expiresAt = Number(data?.expiresAt || 0);
    const now = Date.now();
    if (expiresAt > now) {
      return {
        active: true,
        expiresAt,
        remainingMin: Math.max(1, Math.ceil((expiresAt - now) / 60000)),
      };
    }
  } catch {}
  return { active: false, expiresAt: 0, remainingMin: 0 };
}

export function setWatchMode(enabled, hours) {
  ensureDirs();
  if (!enabled) {
    try {
      fs.unlinkSync(WATCH_FILE);
    } catch {}
    return { active: false, expiresAt: 0, remainingMin: 0 };
  }
  const cfg = loadConfig();
  const h = clampNumber(hours ?? cfg.defaultWatchHours, 0.1, 72, cfg.defaultWatchHours);
  const expiresAt = Date.now() + Math.round(h * 3600 * 1000);
  fs.writeFileSync(WATCH_FILE, `${JSON.stringify({ expiresAt, hours: h })}\n`, { mode: 0o644 });
  return getWatchStatus();
}

export function setConfigKeyValue(key, rawValue) {
  const cfg = loadConfig();
  if (!(key in cfg)) {
    throw new Error(`未知配置项: ${key}`);
  }
  const current = cfg[key];
  let parsed = rawValue;
  if (typeof current === 'boolean') {
    if (['true', '1', 'on', 'yes'].includes(String(rawValue).toLowerCase())) parsed = true;
    else if (['false', '0', 'off', 'no'].includes(String(rawValue).toLowerCase())) parsed = false;
    else throw new Error(`${key} 需要布尔值 (true/false/on/off)`);
  } else if (typeof current === 'number') {
    const n = Number(rawValue);
    if (!Number.isFinite(n)) throw new Error(`${key} 需要数字`);
    parsed = n;
  }
  return updateConfig({ [key]: parsed });
}

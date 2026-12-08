import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import { promisify } from 'node:util';
import { PLAYER_PID_FILE } from './paths.mjs';

const execFileAsync = promisify(execFile);

const AFPLAY_BIN = '/usr/bin/afplay';
const SAY_BIN = '/usr/bin/say';
const OSASCRIPT_BIN = '/usr/bin/osascript';
const IOREG_BIN = '/usr/sbin/ioreg';
const SYSTEM_SOUNDS_DIR = '/System/Library/Sounds';

const PREFERRED_ZH_VOICES = [
  'Tingting',
  'Meijia',
  'Sinji',
  'Eddy (Chinese (China mainland))',
  'Flo (Chinese (China mainland))',
  'Sandy (Chinese (China mainland))',
  'Shelley (Chinese (China mainland))',
  'Grandma (Chinese (China mainland))',
];

function escapeAppleScriptString(str) {
  return String(str ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r?\n/g, ' ');
}

function writePlayerPid(pid) {
  try {
    if (pid) fs.writeFileSync(PLAYER_PID_FILE, `${pid}\n`);
  } catch {}
}

function clearPlayerPid() {
  try {
    fs.unlinkSync(PLAYER_PID_FILE);
  } catch {}
}

export async function getVolumeState() {
  try {
    const { stdout } = await execFileAsync(
      OSASCRIPT_BIN,
      ['-e', 'set v to get volume settings', '-e', 'return ((output muted of v) as text) & " " & (output volume of v)'],
      { timeout: 3000 }
    );
    const parts = stdout.trim().split(/\s+/);
    const muted = parts[0] === 'true';
    const volume = Number.parseInt(parts[1], 10);
    return {
      ok: true,
      muted,
      volume: Number.isFinite(volume) ? volume : null,
    };
  } catch {
    return { ok: false, muted: false, volume: null };
  }
}

export async function prepareAudio(minVolume = 45) {
  const saved = await getVolumeState();
  if (!saved.ok) return { touched: false, saved };

  let touched = false;
  if (saved.muted) {
    try {
      await execFileAsync(OSASCRIPT_BIN, ['-e', 'set volume without output muted'], { timeout: 3000 });
      touched = true;
    } catch {}
  }
  const targetMin = Number.isFinite(minVolume) ? minVolume : 45;
  if (saved.volume !== null && saved.volume < targetMin) {
    const raiseTo = Math.max(targetMin, 60);
    try {
      await execFileAsync(OSASCRIPT_BIN, ['-e', `set volume output volume ${raiseTo}`], { timeout: 3000 });
      touched = true;
    } catch {}
  }
  return { touched, saved };
}

export async function restoreAudio(audioState) {
  if (!audioState?.touched || !audioState?.saved?.ok) return;
  const { volume, muted } = audioState.saved;
  if (volume !== null) {
    try {
      await execFileAsync(OSASCRIPT_BIN, ['-e', `set volume output volume ${volume}`], { timeout: 3000 });
    } catch {}
  }
  if (muted) {
    try {
      await execFileAsync(OSASCRIPT_BIN, ['-e', 'set volume with output muted'], { timeout: 3000 });
    } catch {}
  }
}

export function playChime(name = 'Glass') {
  const safeName = String(name || 'Glass').replace(/[^A-Za-z0-9_-]/g, '');
  const soundPath = `${SYSTEM_SOUNDS_DIR}/${safeName}.aiff`;
  if (!fs.existsSync(soundPath)) return Promise.resolve(false);
  return new Promise((resolve) => {
    const child = spawn(AFPLAY_BIN, ['-v', '1.2', '-t', '0.7', soundPath], { stdio: 'ignore' });
    child.on('error', () => resolve(false));
    child.on('exit', (code) => resolve(code === 0));
  });
}

export function playWav(filePath) {
  return new Promise((resolve) => {
    const child = spawn(AFPLAY_BIN, [filePath], { stdio: 'ignore' });
    writePlayerPid(child.pid);
    child.on('error', () => {
      clearPlayerPid();
      resolve({ ok: false, code: -1 });
    });
    child.on('exit', (code, signal) => {
      clearPlayerPid();
      resolve({ ok: code === 0, code: code ?? -1, signal });
    });
  });
}

export async function listMacVoices() {
  try {
    const { stdout } = await execFileAsync(SAY_BIN, ['-v', '?'], { timeout: 5000 });
    const voices = [];
    for (const line of stdout.split(/\r?\n/)) {
      const m = line.match(/^(.+?)\s{2,}([a-z]{2}_[A-Z]{2})\s+#/);
      if (m) {
        voices.push({ name: m[1].trim(), locale: m[2] });
      }
    }
    return voices;
  } catch {
    return [];
  }
}

let cachedZhVoice = undefined;

export async function detectChineseSayVoice() {
  if (cachedZhVoice !== undefined) return cachedZhVoice;
  const voices = await listMacVoices();
  const available = new Set(voices.map((v) => v.name));
  for (const preferred of PREFERRED_ZH_VOICES) {
    if (available.has(preferred)) {
      cachedZhVoice = preferred;
      return cachedZhVoice;
    }
  }
  const anyZh = voices.find((v) => v.locale.startsWith('zh_'));
  cachedZhVoice = anyZh ? anyZh.name : '';
  return cachedZhVoice;
}

export function speakWithSay(text, voice = '', rate = 185) {
  return new Promise((resolve) => {
    const args = [];
    if (voice) args.push('-v', voice);
    if (Number.isFinite(Number(rate))) args.push('-r', String(Math.round(Number(rate))));
    args.push('--', String(text || ''));

    const child = spawn(SAY_BIN, args, { stdio: 'ignore' });
    writePlayerPid(child.pid);
    child.on('error', () => {
      clearPlayerPid();
      resolve({ ok: false, code: -1 });
    });
    child.on('exit', (code, signal) => {
      clearPlayerPid();
      resolve({ ok: code === 0, code: code ?? -1, signal });
    });
  });
}

export async function showBanner(title, subtitle, body, soundName = '') {
  const escBody = escapeAppleScriptString(body);
  const escTitle = escapeAppleScriptString(title);
  const escSub = escapeAppleScriptString(subtitle);

  let script = `display notification "${escBody}" with title "${escTitle}"`;
  if (escSub) script += ` subtitle "${escSub}"`;
  if (soundName) script += ` sound name "${escapeAppleScriptString(soundName)}"`;

  try {
    await execFileAsync(OSASCRIPT_BIN, ['-e', script], { timeout: 3000 });
    return true;
  } catch {
    return false;
  }
}

export async function getHidIdleSeconds() {
  const fakeFile = process.env.VA_FAKE_IDLE_FILE;
  if (fakeFile) {
    try {
      const val = Number.parseFloat(fs.readFileSync(fakeFile, 'utf8').trim());
      return Number.isFinite(val) ? val : 0;
    } catch {
      return 0;
    }
  }
  try {
    const { stdout } = await execFileAsync(IOREG_BIN, ['-c', 'IOHIDSystem', '-d', '4'], { timeout: 3000 });
    const m = stdout.match(/"HIDIdleTime"\s*=\s*(\d+)/);
    if (!m) return 0;
    return Math.floor(Number(m[1]) / 1_000_000_000);
  } catch {
    return 0;
  }
}

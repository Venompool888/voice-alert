import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import {
  detectChineseSayVoice,
  getHidIdleSeconds,
  getVolumeState,
  playChime,
  playWav,
  prepareAudio,
  restoreAudio,
  showBanner,
  speakWithSay,
} from './audio.mjs';
import { ensureDirs, loadConfig } from './config.mjs';
import { clampSpeed, concatPcmWavBuffers, processAudioFile } from './dsp.mjs';
import {
  ACTIVE_STATUS_FILE,
  HISTORY_FILE,
  LAST_PLAY_FILE,
  LOOP_PID_FILE,
  NAG_PID_FILE,
  NAG_SRC_FILE,
  PLAYER_PID_FILE,
  PLAY_LOCK_DIR,
  PLAY_LOCK_PID_FILE,
  RUNTIME_DIR,
  STOP_STAMP_FILE,
  WORKER_PATH,
} from './paths.mjs';
import { buildBannerContent, buildSpeechSegments, getLangStrings } from './phrases.mjs';
import { prewarmDeepSeek, synthesizeDeepSeek } from './tts.mjs';

const MAX_HISTORY_ENTRIES = 200;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function readTimestampFile(filePath) {
  try {
    const val = Number.parseInt(fs.readFileSync(filePath, 'utf8').trim(), 10);
    return Number.isFinite(val) ? val : 0;
  } catch {
    return 0;
  }
}

function writeTimestampFile(filePath, ts = Date.now()) {
  try {
    fs.writeFileSync(filePath, `${ts}\n`);
  } catch {}
}

export function readPidFile(filePath) {
  try {
    const pid = Number.parseInt(fs.readFileSync(filePath, 'utf8').trim(), 10);
    return Number.isInteger(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
}

export function isProcessAlive(pid) {
  if (!pid || !Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

function killPidFile(filePath) {
  const pid = readPidFile(filePath);
  if (pid && pid !== process.pid && isProcessAlive(pid)) {
    try {
      process.kill(pid, 'SIGTERM');
    } catch {}
  }
  try {
    fs.unlinkSync(filePath);
  } catch {}
}

function isStoppedSince(startedMs) {
  return readTimestampFile(STOP_STAMP_FILE) >= startedMs;
}

function setActiveStatus(statusObj) {
  try {
    if (!statusObj) {
      fs.unlinkSync(ACTIVE_STATUS_FILE);
      return;
    }
    fs.writeFileSync(ACTIVE_STATUS_FILE, `${JSON.stringify({ ...statusObj, updatedAt: Date.now() })}\n`);
  } catch {}
}

export function getRuntimeState() {
  ensureDirs();
  const nagPid = readPidFile(NAG_PID_FILE);
  const loopPid = readPidFile(LOOP_PID_FILE);
  const playerPid = readPidFile(PLAYER_PID_FILE);
  const lockPid = readPidFile(PLAY_LOCK_PID_FILE);
  let status = null;
  try {
    status = JSON.parse(fs.readFileSync(ACTIVE_STATUS_FILE, 'utf8'));
  } catch {}

  const nagging = Boolean(nagPid && isProcessAlive(nagPid));
  const playing = Boolean((playerPid && isProcessAlive(playerPid)) || (loopPid && isProcessAlive(loopPid)) || (lockPid && isProcessAlive(lockPid)));

  return {
    playing,
    nagging,
    nagSource: nagging ? (() => { try { return fs.readFileSync(NAG_SRC_FILE, 'utf8').trim(); } catch { return ''; } })() : '',
    status,
  };
}

export function appendHistory(entry) {
  ensureDirs();
  const record = {
    ts: new Date().toISOString(),
    source: entry.source || 'cli',
    project: entry.project || '',
    style: entry.style || 'progress',
    mode: entry.mode || 'direct',
    text: String(entry.text || ''),
    outcome: entry.outcome || 'ok',
    engine: entry.engine || 'none',
    cached: Boolean(entry.cached),
    latencyMs: Number.isFinite(entry.latencyMs) ? entry.latencyMs : 0,
    speed: Number.isFinite(entry.speed) ? entry.speed : undefined,
    dsp: entry.dsp || undefined,
    detail: entry.detail || '',
  };
  let lines = [];
  try {
    lines = fs.readFileSync(HISTORY_FILE, 'utf8').split(/\r?\n/).filter(Boolean);
  } catch {}
  lines.push(JSON.stringify(record));
  if (lines.length > MAX_HISTORY_ENTRIES) {
    lines = lines.slice(-MAX_HISTORY_ENTRIES);
  }
  const tmp = `${HISTORY_FILE}.tmp.${process.pid}`;
  fs.writeFileSync(tmp, `${lines.join('\n')}\n`);
  fs.renameSync(tmp, HISTORY_FILE);
  return record;
}

export function readHistory(limit = 50) {
  ensureDirs();
  try {
    const lines = fs.readFileSync(HISTORY_FILE, 'utf8').split(/\r?\n/).filter(Boolean);
    const parsed = [];
    for (const line of lines) {
      try {
        parsed.push(JSON.parse(line));
      } catch {}
    }
    parsed.reverse();
    return Number.isFinite(limit) && limit > 0 ? parsed.slice(0, limit) : parsed;
  } catch {
    return [];
  }
}

export function clearHistory() {
  ensureDirs();
  try {
    fs.unlinkSync(HISTORY_FILE);
  } catch {}
}

async function acquireLock(startedMs) {
  ensureDirs();
  for (let attempt = 0; attempt < 900; attempt += 1) {
    if (isStoppedSince(startedMs)) return false;
    try {
      fs.mkdirSync(PLAY_LOCK_DIR);
      fs.writeFileSync(PLAY_LOCK_PID_FILE, `${process.pid}\n`);
      return true;
    } catch (err) {
      if (err?.code !== 'EEXIST') return false;
      const lockPid = readPidFile(PLAY_LOCK_PID_FILE);
      if (lockPid && !isProcessAlive(lockPid)) {
        try {
          fs.rmSync(PLAY_LOCK_DIR, { recursive: true, force: true });
        } catch {}
        continue;
      }
      try {
        const st = fs.statSync(PLAY_LOCK_DIR);
        if (Date.now() - st.mtimeMs > 120_000) {
          fs.rmSync(PLAY_LOCK_DIR, { recursive: true, force: true });
          continue;
        }
      } catch {}
      await sleep(200);
    }
  }
  return false;
}

function releaseLock() {
  const lockPid = readPidFile(PLAY_LOCK_PID_FILE);
  if (!lockPid || lockPid === process.pid) {
    try {
      fs.rmSync(PLAY_LOCK_DIR, { recursive: true, force: true });
    } catch {}
  }
}

export function stopAll() {
  ensureDirs();
  writeTimestampFile(STOP_STAMP_FILE, Date.now());
  killPidFile(NAG_PID_FILE);
  try { fs.unlinkSync(NAG_SRC_FILE); } catch {}
  killPidFile(LOOP_PID_FILE);
  killPidFile(PLAYER_PID_FILE);
  setActiveStatus(null);
  return { stopped: true, ts: Date.now() };
}

export function resolveNag(source) {
  ensureDirs();
  try {
    const activeSrc = fs.readFileSync(NAG_SRC_FILE, 'utf8').trim();
    if (!source || activeSrc === source) {
      killPidFile(NAG_PID_FILE);
      fs.unlinkSync(NAG_SRC_FILE);
      return true;
    }
  } catch {}
  return false;
}

async function speakOnce(opts, cfg, startedMs) {
  const locked = await acquireLock(startedMs);
  if (!locked) {
    return { ok: false, outcome: 'stopped', engine: 'none', cached: false, latencyMs: 0, detail: 'cancelled' };
  }

  let audioState = null;
  const plan = buildSpeechSegments({
    style: opts.style,
    text: opts.text,
    source: opts.source,
    project: opts.project,
    lang: cfg.lang,
  });

  // Explicit --voice <macOS voice> overrides DeepSeek unless it's stella/tide
  const explicitVoice = opts.voice || '';
  const isDeepSeekVoice = !explicitVoice || explicitVoice === 'stella' || explicitVoice === 'tide';
  const voiceId = isDeepSeekVoice ? (explicitVoice || cfg.voiceId) : cfg.voiceId;
  const effectiveEngine = opts.engine || (!isDeepSeekVoice ? 'say' : cfg.engine);
  const customSayVoice = !isDeepSeekVoice ? explicitVoice : cfg.sayVoice;
  const sayRate = Number.isFinite(opts.rate) ? opts.rate : cfg.sayRate;
  const effectiveSpeed = opts.speed !== undefined ? clampSpeed(opts.speed) : clampSpeed(cfg.cloudRate);
  const effectiveTrim = opts.trimSilence !== undefined ? opts.trimSilence : cfg.trimSilence;
  const effectiveDsp = opts.dspEngine || cfg.dspEngine || 'auto';

  let usedEngine = effectiveEngine;
  let allCached = true;
  let totalLatency = 0;
  let finalOutcome = 'ok';
  let detail = '';
  let dspUsed = 'none';
  const exportedBuffers = [];
  let prewarmed = null;

  try {
    if (!opts.noPlay && cfg.autoVolume && !opts.keepVolume) {
      audioState = await prepareAudio(cfg.minVolume);
    }

    if (effectiveEngine === 'deepseek') {
      setActiveStatus({ phase: 'synth', source: opts.source, project: opts.project, style: opts.style });
      prewarmed = await prewarmDeepSeek(
        plan.segments.map((s) => s.text),
        { provider: cfg.provider, baseUrl: cfg.baseUrl, voiceId }
      );
    }

    if (isStoppedSince(startedMs)) {
      return { ok: false, outcome: 'stopped', engine: 'none', cached: false, latencyMs: 0, speed: effectiveSpeed, dsp: 'none', detail: 'stopped' };
    }

    if (!opts.noPlay && cfg.chime && !opts.noChime && plan.chime) {
      for (let i = 0; i < (plan.chimeRepeat || 1); i += 1) {
        if (isStoppedSince(startedMs)) break;
        await playChime(plan.chime);
        if (i + 1 < (plan.chimeRepeat || 1)) await sleep(200);
      }
    }

    for (const seg of plan.segments) {
      if (isStoppedSince(startedMs)) {
        finalOutcome = 'stopped';
        break;
      }

      let playedCloud = false;
      if (effectiveEngine === 'deepseek') {
        setActiveStatus({ phase: 'synth', source: opts.source, project: opts.project, style: opts.style });
        const segText = seg.text.trim();
        const ttsRes = prewarmed?.get(segText) || await synthesizeDeepSeek(segText, {
          provider: cfg.provider,
          baseUrl: cfg.baseUrl,
          voiceId,
        });
        totalLatency += ttsRes.latencyMs || 0;
        if (!ttsRes.cached) allCached = false;

        if (ttsRes.ok && ttsRes.filePath && !isStoppedSince(startedMs)) {
          const dspRes = await processAudioFile(ttsRes.filePath, {
            speed: effectiveSpeed,
            trimSilence: effectiveTrim,
            maxPauseMs: cfg.maxPauseMs,
            dspEngine: effectiveDsp,
          });
          dspUsed = dspRes.dspUsed;

          if (opts.output) {
            exportedBuffers.push(fs.readFileSync(dspRes.filePath));
          }

          if (opts.noPlay) {
            playedCloud = true;
          } else {
            setActiveStatus({ phase: 'play', source: opts.source, project: opts.project, style: opts.style });
            const playRes = await playWav(dspRes.filePath);
            if (playRes.ok || isStoppedSince(startedMs)) {
              playedCloud = true;
            } else {
              detail = `afplay exited ${playRes.code}`;
            }
          }
        } else if (!ttsRes.ok) {
          detail = ttsRes.error || 'deepseek_failed';
        }
      }

      if (!playedCloud && !opts.noPlay && !isStoppedSince(startedMs)) {
        usedEngine = effectiveEngine === 'deepseek' ? 'say-fallback' : 'say';
        if (effectiveEngine === 'deepseek') {
          finalOutcome = 'fallback';
          allCached = false;
        }
        setActiveStatus({ phase: 'play', source: opts.source, project: opts.project, style: opts.style });
        let sayVoice = customSayVoice;
        if (!sayVoice && cfg.lang === 'zh') {
          sayVoice = await detectChineseSayVoice();
        }
        const baseSayRate = seg.sayRate || sayRate;
        const scaledSayRate = opts.rate !== undefined
          ? opts.rate
          : (opts.speed !== undefined ? Math.min(360, Math.max(90, Math.round(baseSayRate * effectiveSpeed))) : baseSayRate);
        let sayRes = await speakWithSay(seg.text, sayVoice, scaledSayRate);
        if (!sayRes.ok && sayVoice && !isStoppedSince(startedMs)) {
          sayRes = await speakWithSay(seg.text, '', scaledSayRate);
        }
        if (!sayRes.ok && !isStoppedSince(startedMs)) {
          finalOutcome = 'fail';
        }
      }

      if (!opts.noPlay && seg.pauseAfterMs && !isStoppedSince(startedMs)) {
        await sleep(seg.pauseAfterMs);
      }
    }

    if (opts.output && exportedBuffers.length > 0) {
      const resolvedOut = path.resolve(opts.output);
      fs.mkdirSync(path.dirname(resolvedOut), { recursive: true });
      const combinedBuf = concatPcmWavBuffers(exportedBuffers);
      fs.writeFileSync(resolvedOut, combinedBuf);
    }
  } finally {
    if (audioState) await restoreAudio(audioState);
    setActiveStatus(null);
    releaseLock();
  }

  return {
    ok: finalOutcome !== 'fail',
    outcome: finalOutcome,
    engine: usedEngine,
    cached: usedEngine === 'deepseek' ? allCached : false,
    latencyMs: totalLatency,
    speed: effectiveSpeed,
    dsp: dspUsed,
    output: opts.output ? path.resolve(opts.output) : '',
    detail,
  };
}

async function emitBanner(opts, cfg) {
  if (!cfg.banner || opts.noBanner) return;
  const content = buildBannerContent({
    style: opts.style,
    text: opts.text,
    source: opts.source,
    project: opts.project,
    lang: cfg.lang,
  });
  await showBanner(content.title, content.subtitle, content.body, cfg.chime && !opts.noChime ? 'Glass' : '');
}

async function sleepWithStopCheck(totalMs, startedMs) {
  const endAt = Date.now() + totalMs;
  while (Date.now() < endAt) {
    if (isStoppedSince(startedMs)) return false;
    await sleep(Math.min(500, endAt - Date.now()));
  }
  return !isStoppedSince(startedMs);
}

export function resolveEffectiveMode(opts, cfg) {
  if (opts.wait) return 'direct';
  if (opts.mode === 'direct' || opts.mode === 'smart') return opts.mode;
  if (cfg.mode === 'direct') return 'direct';
  if (['approve', 'code', 'urgent', 'done'].includes(opts.style)) return 'smart';
  return 'direct';
}

export async function runAlertWorker(rawOpts) {
  ensureDirs();
  const cfg = loadConfig();
  const opts = normalizeAlertOptions(rawOpts, cfg);
  const startedMs = opts.startedMs || Date.now();
  const mode = resolveEffectiveMode(opts, cfg);

  if (opts.style === 'approve' && !cfg.approvalEnabled && !opts.force) {
    appendHistory({
      ...opts,
      mode,
      outcome: 'skip_disabled',
      engine: 'none',
      detail: 'approval_disabled',
    });
    return { ok: true, outcome: 'skip_disabled', engine: 'none', cached: false, latencyMs: 0 };
  }

  if (cfg.muted && !opts.force) {
    await emitBanner(opts, cfg);
    appendHistory({
      ...opts,
      mode,
      outcome: 'muted',
      engine: 'none',
      detail: 'global_mute',
    });
    return { ok: true, outcome: 'muted', engine: 'none', cached: false, latencyMs: 0 };
  }

  if (mode === 'smart') {
    await emitBanner(opts, cfg);
    killPidFile(NAG_PID_FILE);
    fs.writeFileSync(NAG_PID_FILE, `${process.pid}\n`);
    fs.writeFileSync(NAG_SRC_FILE, `${opts.source}\n`);

    const t0 = Date.now();
    let spokenRounds = 0;
    let lastStartMs = 0;
    let lastEndMs = 0;
    let lastSpeakResult = null;

    const cleanupNag = () => {
      if (readPidFile(NAG_PID_FILE) === process.pid) {
        try { fs.unlinkSync(NAG_PID_FILE); } catch {}
        try { fs.unlinkSync(NAG_SRC_FILE); } catch {}
      }
    };

    const onTerm = () => {
      cleanupNag();
      process.exit(0);
    };
    process.once('SIGTERM', onTerm);
    process.once('SIGINT', onTerm);

    try {
      while (true) {
        if (isStoppedSince(startedMs)) {
          appendHistory({
            ...opts,
            mode,
            outcome: 'stopped',
            engine: lastSpeakResult?.engine || 'none',
            detail: `stopped_after_${spokenRounds}_rounds`,
          });
          return { ok: true, outcome: 'stopped' };
        }

        const now = Date.now();
        const elapsedSec = Math.floor((now - t0) / 1000);
        if (elapsedSec >= cfg.nagMaxSec) {
          appendHistory({
            ...opts,
            mode,
            outcome: spokenRounds > 0 ? (lastSpeakResult?.outcome || 'ok') : 'nag_timeout',
            engine: lastSpeakResult?.engine || 'none',
            cached: lastSpeakResult?.cached || false,
            latencyMs: lastSpeakResult?.latencyMs || 0,
            detail: `nag_max_${cfg.nagMaxSec}s_rounds_${spokenRounds}`,
          });
          return lastSpeakResult || { ok: true, outcome: 'nag_timeout' };
        }

        const idleSec = await getHidIdleSeconds();
        if (spokenRounds === 0) {
          if (elapsedSec > 2 && idleSec < elapsedSec - 2) {
            appendHistory({
              ...opts,
              mode,
              outcome: 'skip_active',
              engine: 'none',
              detail: `user_active_idle_${idleSec}s`,
            });
            return { ok: true, outcome: 'skip_active', engine: 'none', cached: false, latencyMs: 0 };
          }
          if (idleSec >= cfg.idleAfterSec) {
            lastStartMs = Date.now();
            lastSpeakResult = await speakOnce(opts, cfg, startedMs);
            spokenRounds = 1;
            lastEndMs = Date.now();
          }
        } else {
          const sinceLastStartSec = Math.floor((now - lastStartMs) / 1000);
          if (idleSec < sinceLastStartSec) {
            appendHistory({
              ...opts,
              mode,
              outcome: lastSpeakResult?.outcome || 'ok',
              engine: lastSpeakResult?.engine || 'none',
              cached: lastSpeakResult?.cached || false,
              latencyMs: lastSpeakResult?.latencyMs || 0,
              detail: `user_returned_after_${spokenRounds}_rounds`,
            });
            return { ...(lastSpeakResult || { ok: true }), outcome: 'nag_end_returned' };
          }

          const gapSec = spokenRounds >= cfg.nagSwitchCount ? cfg.nagGap2Sec : cfg.nagGap1Sec;
          if (Math.floor((now - lastEndMs) / 1000) >= gapSec) {
            lastStartMs = Date.now();
            lastSpeakResult = await speakOnce(opts, cfg, startedMs);
            spokenRounds += 1;
            lastEndMs = Date.now();
          }
        }

        await sleep(cfg.nagPollSec * 1000);
      }
    } finally {
      process.removeListener('SIGTERM', onTerm);
      process.removeListener('SIGINT', onTerm);
      cleanupNag();
    }
  }

  // Direct mode
  const repeat = Number.isInteger(opts.repeat) && opts.repeat > 0
    ? opts.repeat
    : (opts.style === 'code' || opts.style === 'urgent' ? 2 : 1);
  const intervalSec = Number.isFinite(opts.interval) ? opts.interval : 20;

  if (!opts.wait) {
    fs.writeFileSync(LOOP_PID_FILE, `${process.pid}\n`);
  }

  if (!opts.noPlay) {
    await emitBanner(opts, cfg);
  }
  let lastResult = { ok: true, outcome: 'ok', engine: cfg.engine, cached: false, latencyMs: 0 };

  try {
    for (let round = 1; round <= repeat; round += 1) {
      if (isStoppedSince(startedMs)) {
        lastResult = { ok: false, outcome: 'stopped', engine: 'none', cached: false, latencyMs: 0 };
        break;
      }
      lastResult = await speakOnce(opts, cfg, startedMs);
      if (round < repeat) {
        const cont = await sleepWithStopCheck(intervalSec * 1000, startedMs);
        if (!cont) break;
      }
    }
  } finally {
    if (!opts.wait && readPidFile(LOOP_PID_FILE) === process.pid) {
      try { fs.unlinkSync(LOOP_PID_FILE); } catch {}
    }
  }

  appendHistory({
    ...opts,
    mode,
    outcome: lastResult.outcome,
    engine: lastResult.engine,
    cached: lastResult.cached,
    latencyMs: lastResult.latencyMs,
    speed: lastResult.speed,
    dsp: lastResult.dsp,
    detail: lastResult.detail || (repeat > 1 ? `repeat_${repeat}` : ''),
  });

  return lastResult;
}

export function normalizeAlertOptions(rawOpts, cfg) {
  const style = rawOpts.style || 'progress';
  const strings = getLangStrings(cfg.lang);
  let text = String(rawOpts.text || '').trim();
  if (!text && style === 'approve') {
    text = strings.pleaseCheck;
  }
  return {
    source: rawOpts.source || process.env.VA_SOURCE || 'cli',
    project: rawOpts.project !== undefined ? String(rawOpts.project || '').trim() : String(process.env.VA_PROJECT || '').trim(),
    style,
    mode: rawOpts.mode || null,
    text,
    voice: rawOpts.voice || '',
    engine: rawOpts.engine || '',
    rate: rawOpts.rate !== undefined ? Number(rawOpts.rate) : undefined,
    speed: rawOpts.speed !== undefined ? clampSpeed(rawOpts.speed) : undefined,
    trimSilence: rawOpts.trimSilence !== undefined ? Boolean(rawOpts.trimSilence) : undefined,
    dspEngine: rawOpts.dspEngine || rawOpts.dsp || undefined,
    output: rawOpts.output ? String(rawOpts.output).trim() : '',
    noPlay: Boolean(rawOpts.noPlay),
    repeat: rawOpts.repeat !== undefined ? Number(rawOpts.repeat) : undefined,
    interval: rawOpts.interval !== undefined ? Number(rawOpts.interval) : undefined,
    noChime: Boolean(rawOpts.noChime),
    noBanner: Boolean(rawOpts.noBanner),
    keepVolume: Boolean(rawOpts.keepVolume),
    force: Boolean(rawOpts.force),
    wait: Boolean(rawOpts.wait),
    startedMs: rawOpts.startedMs || Date.now(),
  };
}

export async function dispatchAlert(rawOpts) {
  ensureDirs();
  const cfg = loadConfig();
  const opts = normalizeAlertOptions(rawOpts, cfg);

  if (!opts.text) {
    throw new Error('缺少要播报的内容');
  }

  const mode = resolveEffectiveMode(opts, cfg);

  if (opts.style === 'approve' && !cfg.approvalEnabled && !opts.force) {
    appendHistory({
      ...opts,
      mode,
      outcome: 'skip_disabled',
      engine: 'none',
      detail: 'approval_disabled',
    });
    return { ok: true, outcome: 'skip_disabled', queued: false, mode };
  }

  // Dedupe window check (skipped for code, approve, raw, or --force)
  if (!opts.force && !['code', 'approve', 'raw'].includes(opts.style) && cfg.dedupeSec > 0) {
    const now = Date.now();
    const lastPlay = readTimestampFile(LAST_PLAY_FILE);
    if (now - lastPlay < cfg.dedupeSec * 1000) {
      appendHistory({
        ...opts,
        mode,
        outcome: 'skip_dedupe',
        engine: 'none',
        detail: `within_${cfg.dedupeSec}s`,
      });
      return { ok: true, outcome: 'skip_dedupe', queued: false, mode };
    }
  }
  writeTimestampFile(LAST_PLAY_FILE, Date.now());

  if (opts.wait) {
    return runAlertWorker(opts);
  }

  const payloadFile = path.join(RUNTIME_DIR, `job-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}.json`);
  fs.writeFileSync(payloadFile, JSON.stringify(opts));

  const child = spawn(process.execPath, [WORKER_PATH, '--payload-file', payloadFile], {
    detached: true,
    stdio: 'ignore',
    env: process.env,
  });
  child.unref();

  return { ok: true, queued: true, mode, pid: child.pid };
}

export async function getDoctorReport(runLiveTest = false) {
  const cfg = loadConfig();
  const vol = await getVolumeState();
  return { cfg, vol, runLiveTest };
}

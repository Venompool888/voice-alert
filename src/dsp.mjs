import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { CACHE_DIR } from './paths.mjs';

const execFileAsync = promisify(execFile);

const MIN_SPEED = 0.5;
const MAX_SPEED = 2.5;

let cachedFfmpegBin;

export function clampSpeed(speed) {
  const n = Number(speed);
  if (!Number.isFinite(n)) return 1.0;
  return Math.min(MAX_SPEED, Math.max(MIN_SPEED, n));
}

export function findFfmpegBin() {
  if (cachedFfmpegBin !== undefined) return cachedFfmpegBin;
  const candidates = [];
  if (process.env.VA_FFMPEG_BIN) candidates.push(process.env.VA_FFMPEG_BIN);
  const pathDirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  for (const dir of pathDirs) {
    candidates.push(path.join(dir, 'ffmpeg'));
  }
  candidates.push(
    path.join(os.homedir(), '.local', 'bin', 'ffmpeg'),
    '/opt/homebrew/bin/ffmpeg',
    '/usr/local/bin/ffmpeg'
  );

  for (const candidate of candidates) {
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      cachedFfmpegBin = candidate;
      return cachedFfmpegBin;
    } catch {}
  }
  cachedFfmpegBin = null;
  return null;
}

export function parsePcmWav(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 44) {
    throw new Error('无效的 WAV 数据：文件过短');
  }
  if (buffer.subarray(0, 4).toString('ascii') !== 'RIFF' || buffer.subarray(8, 12).toString('ascii') !== 'WAVE') {
    throw new Error('无效的 WAV 数据：缺少 RIFF/WAVE 头');
  }

  let audioFormat = 1;
  let numChannels = 1;
  let sampleRate = 24000;
  let bitsPerSample = 16;
  let fmtFound = false;
  let dataChunk = null;

  let pos = 12;
  while (pos + 8 <= buffer.length) {
    const chunkId = buffer.subarray(pos, pos + 4).toString('ascii');
    const chunkSize = buffer.readUInt32LE(pos + 4);
    const dataStart = pos + 8;
    const dataEnd = Math.min(buffer.length, dataStart + chunkSize);

    if (chunkId === 'fmt ' && chunkSize >= 16 && dataEnd - dataStart >= 16) {
      audioFormat = buffer.readUInt16LE(dataStart);
      numChannels = buffer.readUInt16LE(dataStart + 2);
      sampleRate = buffer.readUInt32LE(dataStart + 4);
      bitsPerSample = buffer.readUInt16LE(dataStart + 14);
      fmtFound = true;
    } else if (chunkId === 'data') {
      dataChunk = buffer.subarray(dataStart, dataEnd);
    }

    pos = dataStart + chunkSize + (chunkSize % 2);
  }

  if (!fmtFound || !dataChunk) {
    throw new Error('无效的 WAV 数据：缺少 fmt 或 data 块');
  }
  if (audioFormat !== 1 || bitsPerSample !== 16) {
    throw new Error(`暂不支持的 WAV 格式: format=${audioFormat}, bits=${bitsPerSample}`);
  }
  if (numChannels < 1 || sampleRate < 1000) {
    throw new Error(`无效的音频参数: channels=${numChannels}, rate=${sampleRate}`);
  }

  const bytesPerFrame = numChannels * 2;
  const numFrames = Math.floor(dataChunk.length / bytesPerFrame);
  const samples = new Float32Array(numFrames);

  if (numChannels === 1) {
    for (let i = 0; i < numFrames; i += 1) {
      samples[i] = dataChunk.readInt16LE(i * 2) / 32768;
    }
  } else {
    for (let i = 0; i < numFrames; i += 1) {
      let sum = 0;
      const base = i * bytesPerFrame;
      for (let ch = 0; ch < numChannels; ch += 1) {
        sum += dataChunk.readInt16LE(base + ch * 2) / 32768;
      }
      samples[i] = sum / numChannels;
    }
  }

  return { samples, sampleRate, numChannels: 1, originalChannels: numChannels };
}

export function encodePcmWav(samples, sampleRate = 24000, numChannels = 1) {
  const len = samples.length;
  const dataSize = len * 2;
  const buf = Buffer.allocUnsafe(44 + dataSize);

  buf.write('RIFF', 0, 4, 'ascii');
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8, 4, 'ascii');
  buf.write('fmt ', 12, 4, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(numChannels, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * numChannels * 2, 28);
  buf.writeUInt16LE(numChannels * 2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36, 4, 'ascii');
  buf.writeUInt32LE(dataSize, 40);

  for (let i = 0; i < len; i += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    const int16 = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
    buf.writeInt16LE(Math.max(-32768, Math.min(32767, int16)), 44 + i * 2);
  }

  return buf;
}

function resampleLinear(samples, fromRate, toRate) {
  if (fromRate === toRate || samples.length === 0) return samples;
  const ratio = fromRate / toRate;
  const outLen = Math.max(1, Math.round(samples.length / ratio));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i += 1) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const s0 = samples[Math.min(idx, samples.length - 1)];
    const s1 = samples[Math.min(idx + 1, samples.length - 1)];
    out[i] = s0 + (s1 - s0) * frac;
  }
  return out;
}

export function concatPcmWavBuffers(buffers, gapMs = 90) {
  const valid = buffers.filter((b) => Buffer.isBuffer(b) && b.length >= 44);
  if (valid.length === 0) throw new Error('没有可拼接的 WAV 数据');
  if (valid.length === 1) return valid[0];

  const decoded = valid.map((b) => parsePcmWav(b));
  const targetRate = decoded[0].sampleRate;
  const gapSamples = Math.max(0, Math.round((targetRate * gapMs) / 1000));
  const parts = decoded.map((d) => (d.sampleRate === targetRate ? d.samples : resampleLinear(d.samples, d.sampleRate, targetRate)));

  const totalLen = parts.reduce((acc, s) => acc + s.length, 0) + gapSamples * Math.max(0, parts.length - 1);
  const combined = new Float32Array(totalLen);
  let offset = 0;
  for (let i = 0; i < parts.length; i += 1) {
    combined.set(parts[i], offset);
    offset += parts[i].length;
    if (i + 1 < parts.length) offset += gapSamples;
  }
  return encodePcmWav(combined, targetRate, 1);
}

export function trimSilenceSamples(samples, sampleRate, opts = {}) {
  const thresholdDb = opts.thresholdDb ?? -42;
  const maxPauseMs = Math.max(40, opts.maxPauseMs ?? 240);
  const leadPadMs = Math.max(0, opts.leadPadMs ?? 25);
  const trailPadMs = Math.max(0, opts.trailPadMs ?? 40);

  if (samples.length === 0) return samples;

  const thresh = Math.pow(10, thresholdDb / 20);
  const frameSize = Math.max(1, Math.round(sampleRate * 0.01));
  const numFrames = Math.ceil(samples.length / frameSize);
  const active = new Uint8Array(numFrames);

  let firstActive = -1;
  let lastActive = -1;

  for (let f = 0; f < numFrames; f += 1) {
    const start = f * frameSize;
    const end = Math.min(samples.length, start + frameSize);
    let sumSq = 0;
    for (let i = start; i < end; i += 1) {
      const v = samples[i];
      sumSq += v * v;
    }
    const rms = Math.sqrt(sumSq / Math.max(1, end - start));
    if (rms >= thresh) {
      active[f] = 1;
      if (firstActive === -1) firstActive = f;
      lastActive = f;
    }
  }

  if (firstActive === -1) {
    return samples;
  }

  const leadPadSamples = Math.round((sampleRate * leadPadMs) / 1000);
  const trailPadSamples = Math.round((sampleRate * trailPadMs) / 1000);
  const clipStart = Math.max(0, firstActive * frameSize - leadPadSamples);
  const clipEnd = Math.min(samples.length, (lastActive + 1) * frameSize + trailPadSamples);

  const maxPauseFrames = Math.max(2, Math.round(maxPauseMs / 10));
  const keepRanges = [];
  let rangeStartSample = clipStart;

  let f = firstActive;
  while (f <= lastActive) {
    if (active[f] === 0) {
      const runStart = f;
      while (f <= lastActive && active[f] === 0) f += 1;
      const runLen = f - runStart;
      if (runLen > maxPauseFrames) {
        const keepBefore = Math.floor(maxPauseFrames / 2);
        const keepAfter = maxPauseFrames - keepBefore;
        const cutStart = Math.min(clipEnd, (runStart + keepBefore) * frameSize);
        const cutEnd = Math.max(cutStart, (f - keepAfter) * frameSize);
        if (cutEnd > cutStart) {
          keepRanges.push([rangeStartSample, cutStart]);
          rangeStartSample = cutEnd;
        }
      }
    } else {
      f += 1;
    }
  }
  keepRanges.push([rangeStartSample, clipEnd]);

  const totalOut = keepRanges.reduce((acc, [a, b]) => acc + Math.max(0, b - a), 0);
  if (totalOut === 0) return samples;

  const out = new Float32Array(totalOut);
  const xfadeLen = Math.min(Math.round(sampleRate * 0.008), Math.floor(frameSize * 0.8));
  let writeOffset = 0;

  for (let r = 0; r < keepRanges.length; r += 1) {
    const [a, b] = keepRanges[r];
    const slice = samples.subarray(a, b);
    out.set(slice, writeOffset);

    if (r > 0 && xfadeLen > 1 && writeOffset >= xfadeLen && slice.length >= xfadeLen) {
      for (let i = 0; i < xfadeLen; i += 1) {
        const wIn = 0.5 * (1 - Math.cos((Math.PI * i) / xfadeLen));
        const wOut = 1 - wIn;
        const idx = writeOffset + i;
        const tailPrev = samples[keepRanges[r - 1][1] - xfadeLen + i] ?? 0;
        out[idx] = out[idx] * wIn + tailPrev * wOut;
      }
    }
    writeOffset += slice.length;
  }

  // Smooth fade-in (5ms) & fade-out (10ms) when trimmed
  const fadeInLen = clipStart > 0 ? Math.min(Math.round(sampleRate * 0.005), out.length) : 0;
  for (let i = 0; i < fadeInLen; i += 1) {
    out[i] *= 0.5 * (1 - Math.cos((Math.PI * i) / fadeInLen));
  }
  const fadeOutLen = clipEnd < samples.length ? Math.min(Math.round(sampleRate * 0.010), out.length) : 0;
  for (let i = 0; i < fadeOutLen; i += 1) {
    const idx = out.length - fadeOutLen + i;
    out[idx] *= 0.5 * (1 + Math.cos((Math.PI * i) / fadeOutLen));
  }

  return out;
}

function findBestOverlapOffset(samples, natPos, nomPos, deltaMax, windowLen, matchLen) {
  const sMin = Math.max(0, nomPos - deltaMax);
  const sMax = Math.min(samples.length - windowLen, nomPos + deltaMax);
  if (sMax <= sMin) {
    return Math.max(0, Math.min(samples.length - windowLen, nomPos));
  }
  if (natPos < 0 || natPos + matchLen > samples.length) {
    return Math.max(sMin, Math.min(sMax, nomPos));
  }

  let energyA = 0;
  for (let i = 0; i < matchLen; i += 1) {
    const a = samples[natPos + i];
    energyA += a * a;
  }
  if (energyA < 1e-9) {
    return Math.max(sMin, Math.min(sMax, nomPos));
  }

  const scoreAt = (cand) => {
    let dot = 0;
    let energyB = 0;
    for (let i = 0; i < matchLen; i += 1) {
      const a = samples[natPos + i];
      const b = samples[cand + i];
      dot += a * b;
      energyB += b * b;
    }
    if (energyB < 1e-9) return -2;
    return dot / Math.sqrt(energyA * energyB + 1e-12);
  };

  let bestCand = Math.max(sMin, Math.min(sMax, nomPos));
  let bestScore = -2;

  for (let cand = sMin; cand <= sMax; cand += 3) {
    const score = scoreAt(cand);
    if (score > bestScore) {
      bestScore = score;
      bestCand = cand;
    }
  }

  const fineMin = Math.max(sMin, bestCand - 4);
  const fineMax = Math.min(sMax, bestCand + 4);
  for (let cand = fineMin; cand <= fineMax; cand += 1) {
    const score = scoreAt(cand);
    if (score > bestScore) {
      bestScore = score;
      bestCand = cand;
    }
  }

  return bestCand;
}

/**
 * Pure-JS WSOLA (Waveform Similarity Overlap-Add) time-scale modification.
 * Preserves pitch and formants while scaling speech duration by 1 / speed.
 */
export function wsolaTimeStretch(samples, sampleRate, speed = 1.0) {
  const s = clampSpeed(speed);
  if (Math.abs(s - 1.0) < 0.01) return samples;

  const W = Math.max(64, 2 * Math.round((sampleRate * 0.030) / 2));
  if (samples.length <= W) return samples;

  const Hs = W / 2;
  const deltaMax = Math.round(sampleRate * 0.012);
  const win = new Float32Array(W);
  for (let i = 0; i < W; i += 1) {
    win[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / W));
  }

  const outLen = Math.max(W, Math.round(samples.length / s));
  const out = new Float32Array(outLen);
  const norm = new Float32Array(outLen);

  // Frame 0 starts aligned at sample 0
  let prevBestPos = 0;
  for (let i = 0; i < W && i < outLen; i += 1) {
    out[i] += samples[i] * win[i];
    norm[i] += win[i];
  }

  for (let k = 1; ; k += 1) {
    const outPos = k * Hs;
    if (outPos >= outLen) break;

    const nomPos = Math.round(outPos * s);
    if (nomPos >= samples.length - Hs) break;

    const natPos = prevBestPos + Hs;
    const bestPos = findBestOverlapOffset(samples, natPos, nomPos, deltaMax, W, Hs);

    const limit = Math.min(W, outLen - outPos, samples.length - bestPos);
    for (let i = 0; i < limit; i += 1) {
      const w = win[i];
      out[outPos + i] += samples[bestPos + i] * w;
      norm[outPos + i] += w;
    }
    prevBestPos = bestPos;
  }

  for (let i = 0; i < outLen; i += 1) {
    if (norm[i] > 1e-6) {
      out[i] = Math.max(-1, Math.min(1, out[i] / norm[i]));
    }
  }

  return out;
}

export function buildAtempoChain(speed) {
  let rem = clampSpeed(speed);
  if (Math.abs(rem - 1.0) < 0.01) return '';
  const filters = [];
  while (rem > 2.0 + 1e-6) {
    filters.push('atempo=2.0');
    rem /= 2.0;
  }
  while (rem < 0.5 - 1e-6) {
    filters.push('atempo=0.5');
    rem /= 0.5;
  }
  filters.push(`atempo=${Number(rem.toFixed(4))}`);
  return filters.join(',');
}

export async function processWithFfmpeg(inputPath, outputPath, opts = {}) {
  const ffmpeg = findFfmpegBin();
  if (!ffmpeg) {
    throw new Error('未找到 ffmpeg 可执行文件');
  }

  const speed = clampSpeed(opts.speed ?? 1.0);
  const trimSilence = opts.trimSilence !== false;
  const maxPauseMs = Math.max(40, opts.maxPauseMs ?? 240);
  const filters = [];

  if (trimSilence) {
    const pauseSec = (maxPauseMs / 1000).toFixed(3);
    filters.push(
      `silenceremove=start_periods=1:start_silence=0.025:start_threshold=-42dB:stop_periods=-1:stop_duration=${pauseSec}:stop_threshold=-42dB`,
      'areverse',
      'silenceremove=start_periods=1:start_silence=0.040:start_threshold=-42dB',
      'areverse'
    );
  }
  const atempo = buildAtempoChain(speed);
  if (atempo) {
    filters.push(atempo);
  }

  if (filters.length === 0) {
    fs.copyFileSync(inputPath, outputPath);
    return;
  }

  const partPath = `${outputPath}.part.${process.pid}.${Date.now()}.wav`;
  try {
    await execFileAsync(
      ffmpeg,
      [
        '-y',
        '-hide_banner',
        '-loglevel',
        'error',
        '-i',
        inputPath,
        '-af',
        filters.join(','),
        '-ar',
        '24000',
        '-ac',
        '1',
        '-c:a',
        'pcm_s16le',
        partPath,
      ],
      { timeout: 15000 }
    );
    const st = fs.statSync(partPath);
    if (st.size < 44) {
      throw new Error('ffmpeg 输出音频过短');
    }
    fs.renameSync(partPath, outputPath);
  } catch (err) {
    try {
      fs.unlinkSync(partPath);
    } catch {}
    throw err;
  }
}

export async function processAudioFile(rawWavPath, opts = {}) {
  const speed = clampSpeed(opts.speed ?? 1.0);
  const trimSilence = Boolean(opts.trimSilence);
  const maxPauseMs = Math.max(40, opts.maxPauseMs ?? 240);
  const requestedBackend = opts.dspEngine || 'auto';

  if (Math.abs(speed - 1.0) < 0.01 && !trimSilence) {
    return { filePath: rawWavPath, dspUsed: 'none', cached: true };
  }

  const ffmpegBin = requestedBackend === 'wsola' ? null : findFfmpegBin();
  let backend = requestedBackend === 'ffmpeg' ? 'ffmpeg' : (requestedBackend === 'wsola' ? 'wsola' : (ffmpegBin ? 'ffmpeg' : 'wsola'));

  const cacheKey = `${path.basename(rawWavPath)}|${speed.toFixed(2)}|${trimSilence ? 1 : 0}|${maxPauseMs}|${backend}`;
  const hash = crypto.createHash('sha256').update(cacheKey).digest('hex').slice(0, 28);
  const outPath = path.join(CACHE_DIR, `dsp-${hash}.wav`);

  try {
    const st = fs.statSync(outPath);
    if (st.size >= 44) {
      const now = new Date();
      try {
        fs.utimesSync(outPath, now, now);
      } catch {}
      return { filePath: outPath, dspUsed: backend, cached: true };
    }
  } catch {}

  if (backend === 'ffmpeg') {
    try {
      await processWithFfmpeg(rawWavPath, outPath, { speed, trimSilence, maxPauseMs });
      return { filePath: outPath, dspUsed: 'ffmpeg', cached: false };
    } catch {
      if (requestedBackend === 'ffmpeg') {
        // Still fall back to built-in WSOLA instead of breaking voice alerts
      }
      backend = 'wsola';
    }
  }

  const rawBuf = fs.readFileSync(rawWavPath);
  const parsed = parsePcmWav(rawBuf);
  let samples = parsed.samples;
  if (trimSilence) {
    samples = trimSilenceSamples(samples, parsed.sampleRate, { maxPauseMs });
  }
  if (Math.abs(speed - 1.0) >= 0.01) {
    samples = wsolaTimeStretch(samples, parsed.sampleRate, speed);
  }
  const outBuf = encodePcmWav(samples, parsed.sampleRate, 1);
  const partPath = `${outPath}.part.${process.pid}.${Date.now()}`;
  fs.writeFileSync(partPath, outBuf);
  fs.renameSync(partPath, outPath);

  return { filePath: outPath, dspUsed: 'wsola', cached: false };
}

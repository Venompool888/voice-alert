import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { maskApiKey } from '../src/config.mjs';
import {
  buildAtempoChain,
  concatPcmWavBuffers,
  encodePcmWav,
  findFfmpegBin,
  parsePcmWav,
  processWithFfmpeg,
  trimSilenceSamples,
  wsolaTimeStretch,
} from '../src/dsp.mjs';
import { digitsSpoken } from '../src/phrases.mjs';
import { normalizeTtsEndpoint } from '../src/tts.mjs';

function makeHarmonicSpeechLikeSignal(sampleRate, durationSec, f0 = 220) {
  const len = Math.round(sampleRate * durationSec);
  const out = new Float32Array(len);
  const fade = Math.round(sampleRate * 0.02);
  for (let i = 0; i < len; i += 1) {
    const t = i / sampleRate;
    // Rich periodic waveform (fundamental + harmonics) similar to voiced speech
    let s =
      0.55 * Math.sin(2 * Math.PI * f0 * t) +
      0.28 * Math.sin(2 * Math.PI * (2 * f0) * t + 0.3) +
      0.14 * Math.sin(2 * Math.PI * (3 * f0) * t + 0.7);
    if (i < fade) s *= i / fade;
    if (i > len - fade) s *= (len - i) / fade;
    out[i] = s * 0.6;
  }
  return out;
}

function estimateFundamentalHz(samples, sampleRate, minHz = 140, maxHz = 320) {
  const margin = Math.round(sampleRate * 0.12);
  const start = Math.min(margin, Math.floor(samples.length * 0.2));
  const end = Math.max(start + 1000, samples.length - margin);
  const segmentLen = Math.min(4800, end - start);

  const minLag = Math.floor(sampleRate / maxHz);
  const maxLag = Math.ceil(sampleRate / minHz);

  let bestLag = minLag;
  let bestCorr = -1;

  for (let lag = minLag; lag <= maxLag; lag += 1) {
    let dot = 0;
    let e1 = 0;
    let e2 = 0;
    const count = segmentLen - lag;
    for (let i = 0; i < count; i += 1) {
      const a = samples[start + i];
      const b = samples[start + i + lag];
      dot += a * b;
      e1 += a * a;
      e2 += b * b;
    }
    const corr = dot / Math.sqrt(e1 * e2 + 1e-12);
    if (corr > bestCorr) {
      bestCorr = corr;
      bestLag = lag;
    }
  }
  return sampleRate / bestLag;
}

test('parsePcmWav, encodePcmWav, and concatPcmWavBuffers round-trip cleanly', () => {
  const sr = 24000;
  const sig1 = makeHarmonicSpeechLikeSignal(sr, 0.2, 220);
  const sig2 = makeHarmonicSpeechLikeSignal(sr, 0.15, 220);
  const wav1 = encodePcmWav(sig1, sr, 1);
  const wav2 = encodePcmWav(sig2, sr, 1);

  const parsed1 = parsePcmWav(wav1);
  assert.equal(parsed1.sampleRate, sr);
  assert.equal(parsed1.samples.length, sig1.length);

  const combinedBuf = concatPcmWavBuffers([wav1, wav2], 100);
  const combined = parsePcmWav(combinedBuf);
  const expectedGap = Math.round(sr * 0.1);
  assert.equal(combined.samples.length, sig1.length + sig2.length + expectedGap);
});

test('trimSilenceSamples trims leading/trailing silence and compresses internal 800ms pause', () => {
  const sr = 24000;
  const lead = new Float32Array(Math.round(sr * 0.5));
  const speech1 = makeHarmonicSpeechLikeSignal(sr, 0.35, 220);
  const pause = new Float32Array(Math.round(sr * 0.8));
  const speech2 = makeHarmonicSpeechLikeSignal(sr, 0.35, 220);
  const trail = new Float32Array(Math.round(sr * 0.5));

  const full = new Float32Array(lead.length + speech1.length + pause.length + speech2.length + trail.length);
  let offset = 0;
  for (const part of [lead, speech1, pause, speech2, trail]) {
    full.set(part, offset);
    offset += part.length;
  }

  const trimmed = trimSilenceSamples(full, sr, {
    thresholdDb: -42,
    maxPauseMs: 240,
    leadPadMs: 25,
    trailPadMs: 40,
  });

  // Original = 2.5s; speech = 0.7s + ~0.24s pause + ~0.065s pads ~= 1.0s
  const trimmedSec = trimmed.length / sr;
  assert.ok(trimmedSec < 1.25, `Expected trimmed audio < 1.25s, got ${trimmedSec.toFixed(3)}s`);
  assert.ok(trimmedSec > 0.85, `Expected trimmed audio > 0.85s, got ${trimmedSec.toFixed(3)}s`);

  // Verify speech energy is preserved
  let peak = 0;
  for (let i = 0; i < trimmed.length; i += 1) {
    peak = Math.max(peak, Math.abs(trimmed[i]));
  }
  assert.ok(peak > 0.3, `Expected speech amplitude preserved, got peak=${peak}`);
});

test('wsolaTimeStretch scales duration at 1.5x and 0.75x while preserving 220Hz pitch', () => {
  const sr = 24000;
  const sig = makeHarmonicSpeechLikeSignal(sr, 1.2, 220);

  for (const speed of [1.5, 0.75]) {
    const stretched = wsolaTimeStretch(sig, sr, speed);
    const expectedLen = sig.length / speed;
    const lenErr = Math.abs(stretched.length - expectedLen) / expectedLen;
    assert.ok(lenErr <= 0.06, `speed=${speed} length error ${(lenErr * 100).toFixed(2)}% exceeds 6%`);

    const f0 = estimateFundamentalHz(stretched, sr);
    const pitchErr = Math.abs(f0 - 220) / 220;
    assert.ok(
      pitchErr <= 0.03,
      `speed=${speed} pitch shifted to ${f0.toFixed(2)}Hz (${(pitchErr * 100).toFixed(2)}% error > 3%)`
    );
  }
});

test('buildAtempoChain decomposes speeds outside [0.5, 2.0]', () => {
  assert.equal(buildAtempoChain(1.0), '');
  assert.equal(buildAtempoChain(1.5), 'atempo=1.5');
  assert.equal(buildAtempoChain(2.2), 'atempo=2.0,atempo=1.1');
});

test('processWithFfmpeg processes 1.5x and 2.2x when ffmpeg is installed', async (t) => {
  if (!findFfmpegBin()) {
    t.skip('ffmpeg binary not installed');
    return;
  }
  const sr = 24000;
  const sig = makeHarmonicSpeechLikeSignal(sr, 1.0, 220);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'va-dsp-test-'));
  try {
    const inPath = path.join(tmpDir, 'in.wav');
    fs.writeFileSync(inPath, encodePcmWav(sig, sr, 1));

    for (const speed of [1.5, 2.2]) {
      const outPath = path.join(tmpDir, `out-${speed}.wav`);
      await processWithFfmpeg(inPath, outPath, { speed, trimSilence: false });
      const parsed = parsePcmWav(fs.readFileSync(outPath));
      const expectedLen = sig.length / speed;
      const lenErr = Math.abs(parsed.samples.length - expectedLen) / expectedLen;
      assert.ok(lenErr <= 0.08, `ffmpeg speed=${speed} length error ${(lenErr * 100).toFixed(2)}%`);
      const f0 = estimateFundamentalHz(parsed.samples, parsed.sampleRate);
      assert.ok(Math.abs(f0 - 220) / 220 <= 0.04, `ffmpeg pitch ${f0.toFixed(2)}Hz deviated`);
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('helper utilities normalizeTtsEndpoint, maskApiKey, and digitsSpoken work as expected', () => {
  assert.equal(normalizeTtsEndpoint('https://api.deepseek.com'), 'https://api.deepseek.com/v1/tools/tts');
  assert.equal(normalizeTtsEndpoint('https://proxy.example.com/v1/'), 'https://proxy.example.com/v1/tools/tts');
  assert.equal(maskApiKey('sk-1234567890abcdef'), 'sk-••••cdef');
  assert.equal(maskApiKey('short'), '••••');
  assert.equal(digitsSpoken('480', 'zh'), '四，八，零，');
  assert.equal(digitsSpoken('480', 'en'), '4, 8, 0');
});

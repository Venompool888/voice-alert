import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ensureDirs, getApiKey } from './config.mjs';
import { CACHE_DIR } from './paths.mjs';

const OFFICIAL_BASE_URL = 'https://api.deepseek.com';
const MAX_CACHE_FILES = 120;
const TTS_TIMEOUT_MS = 20000;

export function normalizeTtsEndpoint(baseUrl) {
  const raw = String(baseUrl || OFFICIAL_BASE_URL).trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(raw)) {
    throw new Error(`无效的 Base URL: ${raw}`);
  }
  return /\/v1$/i.test(raw) ? `${raw}/tools/tts` : `${raw}/v1/tools/tts`;
}

export function isValidWavBuffer(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 44) return false;
  return buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WAVE';
}

function cachePathFor(cacheKey) {
  const hash = crypto.createHash('sha256').update(cacheKey).digest('hex').slice(0, 32);
  return path.join(CACHE_DIR, `${hash}.wav`);
}

export function trimCache(maxFiles = MAX_CACHE_FILES) {
  try {
    const entries = fs.readdirSync(CACHE_DIR)
      .filter((name) => name.endsWith('.wav'))
      .map((name) => {
        const full = path.join(CACHE_DIR, name);
        try {
          const st = fs.statSync(full);
          return { full, mtimeMs: st.mtimeMs };
        } catch {
          return null;
        }
      })
      .filter(Boolean)
      .sort((a, b) => b.mtimeMs - a.mtimeMs);

    for (let i = maxFiles; i < entries.length; i += 1) {
      try {
        fs.unlinkSync(entries[i].full);
      } catch {}
    }
  } catch {}
}

export function clearCache() {
  ensureDirs();
  let removed = 0;
  try {
    for (const name of fs.readdirSync(CACHE_DIR)) {
      if (name.endsWith('.wav') || name.includes('.part.')) {
        try {
          fs.unlinkSync(path.join(CACHE_DIR, name));
          removed += 1;
        } catch {}
      }
    }
  } catch {}
  return removed;
}

export function getCacheStats() {
  ensureDirs();
  let files = 0;
  let totalBytes = 0;
  try {
    for (const name of fs.readdirSync(CACHE_DIR)) {
      if (!name.endsWith('.wav')) continue;
      try {
        const st = fs.statSync(path.join(CACHE_DIR, name));
        files += 1;
        totalBytes += st.size;
      } catch {}
    }
  } catch {}
  return { files, totalBytes };
}

export async function synthesizeDeepSeek(text, options = {}) {
  ensureDirs();
  const cleanText = String(text || '').trim();
  if (!cleanText) {
    return { ok: false, error: '空文本无法合成', status: 0, latencyMs: 0, cached: false };
  }

  const provider = options.provider === 'custom' ? 'custom' : 'official';
  const baseUrl = provider === 'custom' ? options.baseUrl : OFFICIAL_BASE_URL;
  const voiceId = options.voiceId === 'tide' ? 'tide' : 'stella';
  const apiKey = options.apiKey || getApiKey(provider);

  if (!apiKey) {
    return { ok: false, error: '未配置 DeepSeek API Key', status: 0, latencyMs: 0, cached: false };
  }

  let endpoint;
  try {
    endpoint = normalizeTtsEndpoint(baseUrl);
  } catch (err) {
    return { ok: false, error: err.message, status: 0, latencyMs: 0, cached: false };
  }

  const useCache = options.useCache !== false;
  const cacheKey = `${provider}|${endpoint}|${voiceId}|${cleanText}`;
  const outPath = cachePathFor(cacheKey);

  if (useCache) {
    try {
      const st = fs.statSync(outPath);
      if (st.size > 44) {
        const head = Buffer.alloc(12);
        const fd = fs.openSync(outPath, 'r');
        try {
          fs.readSync(fd, head, 0, 12, 0);
        } finally {
          fs.closeSync(fd);
        }
        if (head.subarray(0, 4).toString('ascii') === 'RIFF') {
          const now = new Date();
          try {
            fs.utimesSync(outPath, now, now);
          } catch {}
          return { ok: true, filePath: outPath, status: 200, latencyMs: 0, cached: true };
        }
      }
    } catch {}
  }

  const t0 = Date.now();
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      signal: AbortSignal.timeout(options.timeoutMs || TTS_TIMEOUT_MS),
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        text: cleanText,
        voice_id: voiceId,
        format: 'wav',
        filter_markdown: true,
      }),
    });

    const latencyMs = Date.now() - t0;
    if (!res.ok) {
      let detail = '';
      try {
        detail = (await res.text()).slice(0, 240);
      } catch {}
      return {
        ok: false,
        status: res.status,
        latencyMs,
        cached: false,
        error: `HTTP ${res.status}${detail ? `: ${detail}` : ''}`,
      };
    }

    const arrayBuf = await res.arrayBuffer();
    const buf = Buffer.from(arrayBuf);
    if (!isValidWavBuffer(buf)) {
      return {
        ok: false,
        status: res.status,
        latencyMs,
        cached: false,
        error: `返回音频格式无效（长度 ${buf.length} 字节，缺少 RIFF/WAVE 头）`,
      };
    }

    if (useCache) {
      const partPath = `${outPath}.part.${process.pid}.${Date.now()}`;
      fs.writeFileSync(partPath, buf);
      fs.renameSync(partPath, outPath);
      trimCache();
      return { ok: true, filePath: outPath, status: 200, latencyMs, cached: false, bytes: buf.length };
    }

    return { ok: true, buffer: buf, status: 200, latencyMs, cached: false, bytes: buf.length };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      latencyMs: Date.now() - t0,
      cached: false,
      error: err?.name === 'TimeoutError' ? '请求超时 (20s)' : String(err?.message || err),
    };
  }
}

export async function prewarmDeepSeek(texts, options = {}) {
  const unique = [...new Set(texts.map((t) => String(t || '').trim()).filter(Boolean))];
  const map = new Map();
  if (unique.length === 0) return map;
  const results = await Promise.all(
    unique.map(async (t) => [t, await synthesizeDeepSeek(t, options)])
  );
  for (const [t, res] of results) {
    map.set(t, res);
  }
  return map;
}

export async function checkConnection(options = {}) {
  const res = await synthesizeDeepSeek('连通性测试', {
    ...options,
    useCache: false,
  });
  return {
    ok: res.ok,
    status: res.status,
    latencyMs: res.latencyMs,
    bytes: res.bytes || 0,
    error: res.error || '',
  };
}

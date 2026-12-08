import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { getVolumeState, listMacVoices } from './audio.mjs';
import {
  getApiKey,
  getWatchStatus,
  loadConfig,
  maskApiKey,
  setApiKey,
  setWatchMode,
  updateConfig,
} from './config.mjs';
import {
  clearHistory,
  dispatchAlert,
  getRuntimeState,
  readHistory,
  stopAll,
} from './engine.mjs';
import { getIntegrationStatus } from './integrations.mjs';
import { UI_DIR } from './paths.mjs';
import { findFfmpegBin } from './dsp.mjs';
import { checkConnection, clearCache, getCacheStats } from './tts.mjs';

const STATIC_FILES = {
  '/': { file: 'index.html', type: 'text/html; charset=utf-8' },
  '/index.html': { file: 'index.html', type: 'text/html; charset=utf-8' },
  '/styles.css': { file: 'styles.css', type: 'text/css; charset=utf-8' },
  '/app.js': { file: 'app.js', type: 'application/javascript; charset=utf-8' },
};

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readJsonBody(req, maxBytes = 64 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('请求体过大'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('无效的 JSON 格式'));
      }
    });
    req.on('error', reject);
  });
}

function isAllowedHost(hostHeader) {
  if (!hostHeader) return false;
  return /^(127\.0\.0\.1|localhost)(:\d+)?$/i.test(hostHeader.trim());
}

async function buildStatusPayload() {
  const cfg = loadConfig();
  const officialKey = getApiKey('official');
  const customKey = getApiKey('custom');
  const activeKey = cfg.provider === 'custom' ? customKey : officialKey;
  const [volume, macVoices] = await Promise.all([getVolumeState(), listMacVoices()]);
  return {
    config: cfg,
    hasKey: Boolean(activeKey),
    maskedKey: activeKey ? maskApiKey(activeKey) : '',
    hasOfficialKey: Boolean(officialKey),
    maskedOfficialKey: officialKey ? maskApiKey(officialKey) : '',
    hasCustomKey: Boolean(customKey),
    maskedCustomKey: customKey ? maskApiKey(customKey) : '',
    watch: getWatchStatus(),
    active: getRuntimeState(),
    cacheStats: getCacheStats(),
    ffmpegAvailable: Boolean(findFfmpegBin()),
    macVoices,
    volume,
  };
}

async function handleApi(req, res, pathname) {
  if (req.method === 'POST' || req.method === 'DELETE') {
    if (req.headers['x-va-request'] !== '1') {
      sendJson(res, 403, { ok: false, error: '缺少 X-VA-Request 请求头' });
      return;
    }
  }

  if (req.method === 'GET' && pathname === '/api/status') {
    sendJson(res, 200, await buildStatusPayload());
    return;
  }

  if (req.method === 'POST' && pathname === '/api/config') {
    const body = await readJsonBody(req);
    const updated = updateConfig(body);
    sendJson(res, 200, { ok: true, config: updated });
    return;
  }

  if (req.method === 'POST' && pathname === '/api/key') {
    const body = await readJsonBody(req);
    const provider = body.provider === 'custom' ? 'custom' : 'official';
    const saved = setApiKey(provider, body.key || '');
    const current = getApiKey(provider);
    sendJson(res, 200, {
      ok: true,
      provider,
      hasKey: Boolean(current),
      maskedKey: current ? maskApiKey(current) : '',
      cleared: !saved,
    });
    return;
  }

  if (req.method === 'POST' && pathname === '/api/key/test') {
    const body = await readJsonBody(req);
    const cfg = loadConfig();
    const provider = body.provider || cfg.provider;
    const baseUrl = body.baseUrl || cfg.baseUrl;
    const voiceId = body.voiceId || cfg.voiceId;
    const result = await checkConnection({ provider, baseUrl, voiceId });
    sendJson(res, 200, result);
    return;
  }

  if (req.method === 'POST' && pathname === '/api/test') {
    const body = await readJsonBody(req);
    const text = String(body.text || '').trim() || '语音提醒测试，DeepSeek 语音合成工作正常';
    const resAlert = await dispatchAlert({
      source: body.source || 'ui',
      project: body.project || '',
      style: body.style || 'done',
      mode: 'direct',
      voice: body.voice || '',
      speed: body.speed !== undefined ? Number(body.speed) : undefined,
      trimSilence: body.trimSilence !== undefined ? Boolean(body.trimSilence) : undefined,
      dspEngine: body.dsp || undefined,
      text,
      noBanner: Boolean(body.noBanner),
      force: true,
      wait: true,
    });
    sendJson(res, 200, resAlert);
    return;
  }

  if (req.method === 'POST' && pathname === '/api/stop') {
    const stopped = stopAll();
    sendJson(res, 200, { ok: true, ...stopped });
    return;
  }

  if (req.method === 'POST' && pathname === '/api/watch') {
    const body = await readJsonBody(req);
    const enabled = body.action === 'on' || body.enabled === true;
    const watch = setWatchMode(enabled, body.hours);
    sendJson(res, 200, { ok: true, watch });
    return;
  }

  if (req.method === 'POST' && pathname === '/api/cache/clear') {
    const removed = clearCache();
    sendJson(res, 200, { ok: true, removed, cacheStats: getCacheStats() });
    return;
  }

  if (req.method === 'GET' && pathname === '/api/history') {
    const url = new URL(req.url, 'http://127.0.0.1');
    const limit = Number.parseInt(url.searchParams.get('limit') || '60', 10) || 60;
    sendJson(res, 200, { items: readHistory(limit) });
    return;
  }

  if (req.method === 'DELETE' && pathname === '/api/history') {
    clearHistory();
    sendJson(res, 200, { ok: true });
    return;
  }

  if (req.method === 'GET' && pathname === '/api/integrations') {
    sendJson(res, 200, getIntegrationStatus());
    return;
  }

  sendJson(res, 404, { ok: false, error: '未找到接口' });
}

export function createWebServer() {
  return http.createServer(async (req, res) => {
    try {
      if (!isAllowedHost(req.headers.host)) {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Forbidden host');
        return;
      }

      const url = new URL(req.url || '/', 'http://127.0.0.1');
      const pathname = url.pathname;

      if (pathname.startsWith('/api/')) {
        await handleApi(req, res, pathname);
        return;
      }

      const staticEntry = STATIC_FILES[pathname];
      if (req.method === 'GET' && staticEntry) {
        const filePath = path.join(UI_DIR, staticEntry.file);
        const content = fs.readFileSync(filePath);
        res.writeHead(200, {
          'Content-Type': staticEntry.type,
          'Cache-Control': 'no-store',
        });
        res.end(content);
        return;
      }

      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
    } catch (err) {
      sendJson(res, 500, { ok: false, error: String(err?.message || err) });
    }
  });
}

function tryListen(server, port) {
  return new Promise((resolve, reject) => {
    const onError = (err) => {
      server.removeListener('listening', onListening);
      reject(err);
    };
    const onListening = () => {
      server.removeListener('error', onError);
      const addr = server.address();
      resolve(addr.port);
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, '127.0.0.1');
  });
}

export async function startWebServer({ port = 3847 } = {}) {
  const basePort = Number.isInteger(port) && port > 0 ? port : 3847;
  const server = createWebServer();

  for (let offset = 0; offset < 20; offset += 1) {
    const candidate = basePort + offset;
    try {
      const boundPort = await tryListen(server, candidate);
      return {
        server,
        port: boundPort,
        url: `http://127.0.0.1:${boundPort}/`,
      };
    } catch (err) {
      if (err?.code !== 'EADDRINUSE' || offset === 19) {
        throw err;
      }
    }
  }
  throw new Error('无法找到可用的本地端口');
}

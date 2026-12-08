const $ = (id) => document.getElementById(id);

const PRESETS = {
  approve: { style: 'approve', source: 'claude', project: 'voice-alert', text: '需要你确认是否继续部署' },
  code: { style: 'code', source: 'codex', project: 'login', text: '483921' },
  done: { style: 'done', source: 'antigravity', project: 'voice-alert', text: '全部测试通过，请回来验收' },
  urgent: { style: 'urgent', source: 'antigravity', project: 'prod', text: '构建失败，请回来处理' },
};

let toastTimer = null;
let testSpeedTouched = false;

function syncSpeedChips(val) {
  const num = Number(val);
  $('test-speed-val').textContent = `${num.toFixed(2)}x`;
  for (const chip of document.querySelectorAll('.btn-speed')) {
    chip.classList.toggle('active', Math.abs(Number(chip.dataset.speed) - num) < 0.015);
  }
}

function showToast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.hidden = true;
  }, 3200);
}

async function api(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (options.method && options.method !== 'GET') {
    headers['X-VA-Request'] = '1';
    if (options.body && !headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
    }
  }
  const res = await fetch(path, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data;
}

function populateStatus(status) {
  const { config, hasKey, maskedKey, watch, active, cacheStats, ffmpegAvailable, macVoices, volume } = status;

  // Top badges
  const engineBadge = $('engine-badge');
  engineBadge.textContent = config.engine === 'deepseek' ? `DeepSeek TTS (${config.voiceId} · ${Number(config.cloudRate).toFixed(2)}x)` : 'macOS say';
  engineBadge.className = `badge ${config.engine === 'deepseek' ? 'badge-accent' : 'badge-neutral'}`;

  const runtimeBadge = $('runtime-badge');
  if (active.nagging) {
    runtimeBadge.textContent = `离开守望中 (${active.nagSource || 'agent'})`;
    runtimeBadge.className = 'badge badge-warn';
  } else if (active.playing) {
    runtimeBadge.textContent = '正在播报';
    runtimeBadge.className = 'badge badge-ok';
  } else {
    runtimeBadge.textContent = '空闲';
    runtimeBadge.className = 'badge badge-neutral';
  }

  $('volume-badge').textContent = volume?.ok
    ? `音量 ${volume.volume}%${volume.muted ? ' (静音)' : ''}`
    : '音量未知';

  // Quick bar
  $('toggle-muted').checked = Boolean(config.muted);
  $('toggle-watch').checked = Boolean(watch.active);
  $('watch-label').textContent = watch.active
    ? `待命模式：开（剩 ${watch.remainingMin} 分钟）`
    : '待命模式：关';

  $('mode-smart').classList.toggle('active', config.mode === 'smart');
  $('mode-direct').classList.toggle('active', config.mode === 'direct');

  // Key badge
  const keyPill = $('key-status-pill');
  keyPill.textContent = hasKey ? 'Key 已配置' : '未配置 Key';
  keyPill.className = `badge ${hasKey ? 'badge-ok' : 'badge-warn'}`;
  $('key-masked-label').textContent = hasKey ? maskedKey : '未配置';

  // API & Voice form
  $('cfg-engine').value = config.engine;
  $('cfg-provider').value = config.provider;
  $('cfg-baseurl').value = config.baseUrl;
  $('custom-url-wrap').hidden = config.provider !== 'custom';
  $('cfg-voiceid').value = config.voiceId;
  $('cfg-lang').value = config.lang;
  $('cfg-cloudrate').value = String(config.cloudRate);
  $('cloud-rate-val').textContent = `${Number(config.cloudRate).toFixed(2)}x`;
  if (!testSpeedTouched) {
    $('test-speed').value = String(config.cloudRate);
    syncSpeedChips(config.cloudRate);
  }
  $('cfg-dsp').value = config.dspEngine || 'auto';
  $('ffmpeg-hint').textContent = ffmpegAvailable ? '(已检测到 FFmpeg)' : '(未检测到 FFmpeg，使用内置 WSOLA)';
  $('cfg-maxpause').value = String(config.maxPauseMs ?? 240);
  $('cfg-trimsilence').checked = config.trimSilence !== false;
  $('cfg-sayrate').value = String(config.sayRate);
  $('say-rate-val').textContent = String(config.sayRate);

  const saySelect = $('cfg-sayvoice');
  const currentSay = config.sayVoice || '';
  saySelect.innerHTML = '<option value="">自动选择中文音色</option>';
  for (const v of macVoices || []) {
    const opt = document.createElement('option');
    opt.value = v.name;
    opt.textContent = `${v.name} (${v.locale})`;
    saySelect.appendChild(opt);
  }
  saySelect.value = currentSay;

  // Behavior form
  $('cfg-idleafter').value = String(config.idleAfterSec);
  $('cfg-dedupe').value = String(config.dedupeSec);
  $('cfg-naggap1').value = String(config.nagGap1Sec);
  $('cfg-naggap2').value = String(config.nagGap2Sec);
  $('cfg-nagmax').value = String(config.nagMaxSec);
  $('cfg-minvol').value = String(config.minVolume);
  $('min-vol-val').textContent = `${config.minVolume}%`;
  $('cfg-watchhours').value = String(config.defaultWatchHours);

  $('cfg-autovolume').checked = Boolean(config.autoVolume);
  $('cfg-chime').checked = Boolean(config.chime);
  $('cfg-banner').checked = Boolean(config.banner);
  $('cfg-approval').checked = Boolean(config.approvalEnabled);
  $('cfg-agyhook').checked = Boolean(config.antigravityHookEnabled);

  $('cache-info').textContent = `缓存：${cacheStats.files} 个 WAV (${(cacheStats.totalBytes / 1024).toFixed(1)} KB)`;
}

function renderIntegrations(data) {
  const cliBox = $('cli-integ-box');
  cliBox.innerHTML = '';
  const cliText = document.createElement('span');
  cliText.innerHTML = `统一命令入口：<code>${escapeHtml(data.cli.path)}</code>`;
  const cliBadge = document.createElement('span');
  cliBadge.className = `badge ${data.cli.installed ? 'badge-ok' : 'badge-danger'}`;
  cliBadge.textContent = data.cli.installed ? '已安装' : '缺失';
  cliBox.append(cliText, cliBadge);

  const list = $('agents-integ-list');
  list.innerHTML = '';
  for (const agent of data.agents || []) {
    const item = document.createElement('div');
    item.className = 'integ-item';

    const top = document.createElement('div');
    top.className = 'integ-top';
    const title = document.createElement('strong');
    title.textContent = agent.name;
    const pills = document.createElement('div');
    pills.className = 'integ-pills';

    const pSkill = document.createElement('span');
    pSkill.className = `badge ${agent.skillInstalled ? 'badge-ok' : 'badge-danger'}`;
    pSkill.textContent = agent.skillInstalled ? 'Skill 已装' : 'Skill 缺失';

    const pHook = document.createElement('span');
    pHook.className = `badge ${agent.hookConfigured ? 'badge-ok' : 'badge-warn'}`;
    pHook.textContent = agent.hookConfigured ? 'Hook 就绪' : 'Hook 未配';

    pills.append(pSkill, pHook);
    top.append(title, pills);

    const meta = document.createElement('div');
    meta.className = 'integ-meta';
    meta.textContent = `事件: ${agent.hookEvent} · Skill: ${agent.skillPath}`;

    item.append(top, meta);
    list.appendChild(item);
  }
}

function renderHistory(items) {
  const container = $('history-list');
  container.innerHTML = '';
  if (!items || items.length === 0) {
    const p = document.createElement('p');
    p.className = 'meta-text';
    p.textContent = '暂无播报记录';
    container.appendChild(p);
    return;
  }

  for (const item of items) {
    const row = document.createElement('div');
    row.className = 'history-item';

    const main = document.createElement('div');
    main.className = 'history-main';

    const text = document.createElement('div');
    text.className = 'history-text';
    text.textContent = item.text;

    const meta = document.createElement('div');
    meta.className = 'history-meta';
    const d = new Date(item.ts || '');
    const timeStr = Number.isNaN(d.getTime())
      ? String(item.ts || '')
      : d.toLocaleString('zh-CN', { hour12: false });
    const parts = [
      timeStr,
      `${item.source}${item.project ? `/${item.project}` : ''}`,
      item.style,
      item.mode,
      item.engine,
      item.outcome,
    ];
    if (item.speed) parts.push(`${Number(item.speed).toFixed(2)}x`);
    if (item.dsp && item.dsp !== 'none') parts.push(item.dsp);
    if (item.cached) parts.push('命中缓存');
    else if (item.latencyMs > 0) parts.push(`${item.latencyMs}ms`);
    meta.textContent = parts.join(' · ');

    main.append(text, meta);

    const replayBtn = document.createElement('button');
    replayBtn.type = 'button';
    replayBtn.className = 'btn btn-secondary btn-sm';
    replayBtn.textContent = '重播';
    replayBtn.addEventListener('click', async () => {
      replayBtn.disabled = true;
      try {
        const res = await api('/api/test', {
          method: 'POST',
          body: JSON.stringify({
            source: item.source,
            project: item.project,
            style: item.style,
            text: item.text,
            noBanner: true,
          }),
        });
        showToast(`重播完成 (${res.engine}, ${res.cached ? '缓存' : `${res.latencyMs}ms`})`);
        await refreshAll();
      } catch (err) {
        showToast(`重播失败: ${err.message}`);
      } finally {
        replayBtn.disabled = false;
      }
    });

    row.append(main, replayBtn);
    container.appendChild(row);
  }
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[c]));
}

async function refreshStatus() {
  const status = await api('/api/status');
  populateStatus(status);
}

async function refreshIntegrations() {
  const integ = await api('/api/integrations');
  renderIntegrations(integ);
}

async function refreshHistory() {
  const hist = await api('/api/history?limit=50');
  renderHistory(hist.items || []);
}

async function refreshAll() {
  await Promise.all([refreshStatus(), refreshIntegrations(), refreshHistory()]);
}

function bindEvents() {
  $('cfg-provider').addEventListener('change', (e) => {
    $('custom-url-wrap').hidden = e.target.value !== 'custom';
  });

  $('cfg-cloudrate').addEventListener('input', (e) => {
    $('cloud-rate-val').textContent = `${Number(e.target.value).toFixed(2)}x`;
  });

  $('test-speed').addEventListener('input', (e) => {
    testSpeedTouched = true;
    syncSpeedChips(e.target.value);
  });

  for (const chip of document.querySelectorAll('.btn-speed')) {
    chip.addEventListener('click', () => {
      testSpeedTouched = true;
      $('test-speed').value = chip.dataset.speed;
      syncSpeedChips(chip.dataset.speed);
    });
  }

  $('cfg-sayrate').addEventListener('input', (e) => {
    $('say-rate-val').textContent = e.target.value;
  });

  $('cfg-minvol').addEventListener('input', (e) => {
    $('min-vol-val').textContent = `${e.target.value}%`;
  });

  $('btn-stop').addEventListener('click', async () => {
    await api('/api/stop', { method: 'POST', body: '{}' });
    showToast('已停止播报与重复提醒');
    await refreshStatus();
  });

  $('toggle-muted').addEventListener('change', async (e) => {
    await api('/api/config', {
      method: 'POST',
      body: JSON.stringify({ muted: e.target.checked }),
    });
    showToast(e.target.checked ? '已开启全局静音' : '已关闭全局静音');
    await refreshStatus();
  });

  $('toggle-watch').addEventListener('change', async (e) => {
    await api('/api/watch', {
      method: 'POST',
      body: JSON.stringify({ action: e.target.checked ? 'on' : 'off' }),
    });
    showToast(e.target.checked ? '待命模式已开启' : '待命模式已关闭');
    await refreshStatus();
  });

  for (const btn of document.querySelectorAll('.seg-btn')) {
    btn.addEventListener('click', async () => {
      const mode = btn.dataset.mode;
      await api('/api/config', { method: 'POST', body: JSON.stringify({ mode }) });
      showToast(`已切换为 ${mode === 'smart' ? '离开检测 (Smart)' : '极简直出 (Direct)'}`);
      await refreshStatus();
    });
  }

  for (const chip of document.querySelectorAll('[data-preset]')) {
    chip.addEventListener('click', () => {
      const p = PRESETS[chip.dataset.preset];
      if (!p) return;
      $('test-style').value = p.style;
      $('test-source').value = p.source;
      $('test-project').value = p.project;
      $('test-text').value = p.text;
    });
  }

  $('test-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('btn-test-play');
    btn.disabled = true;
    $('test-metrics').textContent = '正在合成与播报...';
    try {
      const res = await api('/api/test', {
        method: 'POST',
        body: JSON.stringify({
          style: $('test-style').value,
          voice: $('test-voice').value,
          source: $('test-source').value,
          project: $('test-project').value.trim(),
          text: $('test-text').value.trim(),
          speed: Number($('test-speed').value),
          trimSilence: $('cfg-trimsilence').checked,
          dsp: $('cfg-dsp').value,
          noBanner: $('test-nobanner').checked,
        }),
      });
      $('test-metrics').textContent = `引擎: ${res.engine} · ${Number(res.speed ?? 1).toFixed(2)}x (${res.dsp || 'none'}) · 结果: ${res.outcome} · ${res.cached ? '命中缓存' : `耗时 ${res.latencyMs}ms`}`;
      showToast('试听播报完成');
      await refreshAll();
    } catch (err) {
      $('test-metrics').textContent = `试听失败: ${err.message}`;
      showToast(`试听失败: ${err.message}`);
    } finally {
      btn.disabled = false;
    }
  });

  $('api-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    await api('/api/config', {
      method: 'POST',
      body: JSON.stringify({
        engine: $('cfg-engine').value,
        provider: $('cfg-provider').value,
        baseUrl: $('cfg-baseurl').value.trim() || 'https://api.deepseek.com',
        voiceId: $('cfg-voiceid').value,
        lang: $('cfg-lang').value,
        cloudRate: Number($('cfg-cloudrate').value),
        dspEngine: $('cfg-dsp').value,
        maxPauseMs: Number($('cfg-maxpause').value),
        trimSilence: $('cfg-trimsilence').checked,
        sayRate: Number($('cfg-sayrate').value),
        sayVoice: $('cfg-sayvoice').value,
      }),
    });
    showToast('语音配置已保存');
    await refreshStatus();
  });

  $('key-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const provider = $('cfg-provider').value;
    const key = $('input-apikey').value.trim();
    if (!key) {
      showToast('请输入 API Key，或点击“清除 Key”');
      return;
    }
    const res = await api('/api/key', {
      method: 'POST',
      body: JSON.stringify({ provider, key }),
    });
    $('input-apikey').value = '';
    showToast(`已保存 API Key (${res.maskedKey})`);
    await refreshStatus();
  });

  $('btn-clear-key').addEventListener('click', async () => {
    const provider = $('cfg-provider').value;
    await api('/api/key', { method: 'POST', body: JSON.stringify({ provider, key: '' }) });
    $('input-apikey').value = '';
    showToast('已清除当前服务商的 API Key');
    await refreshStatus();
  });

  $('btn-test-key').addEventListener('click', async () => {
    const btn = $('btn-test-key');
    btn.disabled = true;
    try {
      const res = await api('/api/key/test', {
        method: 'POST',
        body: JSON.stringify({
          provider: $('cfg-provider').value,
          baseUrl: $('cfg-baseurl').value.trim(),
          voiceId: $('cfg-voiceid').value,
        }),
      });
      if (res.ok) {
        showToast(`连通性正常！HTTP ${res.status} · ${res.latencyMs}ms · ${res.bytes}B`);
      } else {
        showToast(`连通失败: ${res.error}`);
      }
    } catch (err) {
      showToast(`测试异常: ${err.message}`);
    } finally {
      btn.disabled = false;
    }
  });

  $('behavior-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    await api('/api/config', {
      method: 'POST',
      body: JSON.stringify({
        idleAfterSec: Number($('cfg-idleafter').value),
        dedupeSec: Number($('cfg-dedupe').value),
        nagGap1Sec: Number($('cfg-naggap1').value),
        nagGap2Sec: Number($('cfg-naggap2').value),
        nagMaxSec: Number($('cfg-nagmax').value),
        minVolume: Number($('cfg-minvol').value),
        defaultWatchHours: Number($('cfg-watchhours').value),
        autoVolume: $('cfg-autovolume').checked,
        chime: $('cfg-chime').checked,
        banner: $('cfg-banner').checked,
        approvalEnabled: $('cfg-approval').checked,
        antigravityHookEnabled: $('cfg-agyhook').checked,
      }),
    });
    showToast('行为设置已保存');
    await refreshStatus();
  });

  $('btn-clear-cache').addEventListener('click', async () => {
    const res = await api('/api/cache/clear', { method: 'POST', body: '{}' });
    showToast(`已清理 ${res.removed} 个缓存文件`);
    await refreshStatus();
  });

  $('btn-refresh-integ').addEventListener('click', refreshIntegrations);
  $('btn-refresh-history').addEventListener('click', refreshHistory);
  $('btn-clear-history').addEventListener('click', async () => {
    await api('/api/history', { method: 'DELETE' });
    showToast('已清空播报记录');
    await refreshHistory();
  });
}

bindEvents();
refreshAll().catch((err) => showToast(`初始化失败: ${err.message}`));
setInterval(() => {
  refreshStatus().catch(() => {});
}, 5000);

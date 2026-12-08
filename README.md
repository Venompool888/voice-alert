# voice-alert

统一的 macOS 语音提醒工具（CLI + 本地 Web 控制台），基于 **DeepSeek TTS**（`POST https://api.deepseek.com/v1/tools/tts`）合成自然语音，离线或接口异常时自动回退到 macOS 原生 `say`。

专为 **Claude Code**、**Codex**、**Antigravity** 打造统一 Skill 与自动审批/提问 Hook，当 AI 需要确认、验证码或长任务结束时用语音把你喊回电脑前。

---

## 核心特性 / Highlights

- **DeepSeek TTS + 零依赖变速不变调（WSOLA / FFmpeg `atempo`）**
  - DeepSeek 官方 TTS 接口本身不支持语速参数，直接靠播放器压缩采样率会导致变调。
  - `voice-alert` 内置**纯 JS WSOLA（波形相似性重叠相加）**算法，零外部依赖即可在 `0.50x – 2.50x` 之间无变调调速；若本机安装了 `ffmpeg`，`auto` 模式优先调用 `silenceremove + atempo` 链式滤镜并可一键切换对比。
  - **智能静音裁切**：自动裁除首尾空白，并将句间长停顿压缩到设定上限（默认 `240ms`），播报更干练。
  - **本地双层缓存**：原始 DeepSeek WAV 与变速处理后的 WAV 分别缓存于 `~/.config/voice-alert/cache/`，调速试听不重复计费。
- **离开检测（Smart Away）& 极简直出（Direct）**
  - `smart`（默认）：立刻弹出 macOS 通知横幅，并通过 `ioreg` 检测键鼠空闲；人就在电脑前不吵你，离开后才出声提醒，一动键鼠立刻闭嘴。
  - `direct`（`--now`）：直接出声播报，不等待键鼠空闲。
  - 播报时自动临时取消静音并拉高到最低音量，结束后恢复原状；`--code` 支持验证码逐位慢读两遍。
- **本地 Web 控制台（`voice-alert ui`）**
  - 纯静态 + Node 内置 `http` 服务端（仅绑定 `127.0.0.1`，带 `Host` 校验与 `X-VA-Request` CSRF 防护）。
  - 支持一键场景预设、实时倍速滑块（`0.50x – 2.20x`）、API Key 脱敏管理与连通性测试、三端接入状态与历史重播。
- **三端统一接入（Claude Code / Codex / Antigravity）**
  - 一键脚本安装 `~/.local/bin/voice-alert`、三端 `SKILL.md` 与权限/提问自动唤醒 Hook。

---

## 快速安装 / Quick Install

需要 **macOS** 与 **Node.js >= 20**（可选安装 `ffmpeg` 和 `jq`）：

```bash
git clone https://github.com/Venompool888/voice-alert.git
cd voice-alert
chmod +x scripts/install.sh
./scripts/install.sh
```

录入你的 DeepSeek API Key（权限自动设为 `0600`，或通过 `export DEEPSEEK_API_KEY=...` 提供）：

```bash
voice-alert config set-key
voice-alert doctor --test
```

打开本地 Web 控制台：

```bash
voice-alert ui
```

---

## 常用 CLI 命令 / CLI Usage

```bash
# 立即播报并指定来源与项目
voice-alert --from antigravity --project demo --style done --now "全部测试通过"

# 变速不变调播报（支持 0.50 - 2.50，可选 auto / wsola / ffmpeg）
voice-alert --now --speed 1.35 --dsp wsola --style done "一点三五倍速不变调测试"

# 验证码慢读两遍
voice-alert --from codex --project login --code 483921

# 导出处理后的 WAV 音频（不播放）
voice-alert --speed 1.4 --trim-silence --output alert.wav --no-play "导出测试"

# 待命模式与全局静音
voice-alert watch on          # 默认开启 4 小时待命
voice-alert watch off
voice-alert mute on           # 静音但保留通知横幅
voice-alert stop              # 立即停止播放与离开守望

# 切换默认触发模式
voice-alert mode smart        # 离开检测（默认）
voice-alert mode direct       # 极简直出
```

---

## 隐私与安全 / Privacy & Security

- API Key 仅存储在 `~/.config/voice-alert/deepseek.key`（或 `custom.key`），文件权限强制 `0600`，CLI/UI 全程仅展示脱敏片段（如 `sk-••••1234`）。
- 本地 Web 服务仅绑定 `127.0.0.1`，拒绝非本机 `Host` 头与缺少 `X-VA-Request: 1` 的写请求。
- 本仓库不包含任何硬编码个人路径或密钥。

## 测试 / Tests

```bash
npm test
```

## License

[MIT](./LICENSE)

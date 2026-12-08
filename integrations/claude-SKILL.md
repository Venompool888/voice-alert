---
name: voice-alert
description: Speak an audible alert on the user's Mac when they may be away from the screen — a long task finished, you are stuck and need a decision, or a verification code / captcha needs their input. Uses the unified ~/.local/bin/voice-alert CLI (DeepSeek TTS with WSOLA/FFmpeg pitch-preserving speed control and macOS say fallback) and supports the local Web UI (`voice-alert ui`). Not for routine chat replies. Approval prompts are already announced automatically by a hook.
allowed-tools: Bash(voice-alert:*) Bash(~/.local/bin/voice-alert:*)
---

# 语音提醒（Claude Code 版）

用户常常不在屏幕前。需要他注意或确认时，**调用统一命令行工具开口喊他**，不要只发一条静默消息。

每次调用都带 `--from claude` 和 `--project <项目名>`（用用户平时的叫法或工作目录简短名称；在家目录、不属于任何项目时省略 `--project`）。

**等你批准（权限弹窗）不用你手动喊**：`~/.claude/hooks/voice-alert-notify.sh` 钩子会自动播报「来自 Claude Code，某某项目需要你批准」。

## 什么时候喊

三条硬判据，命中一条就喊：

1. **要用户动手才能往下走**：验证码、扫码、去外部页面授权、需要二选一或确认。
2. **等了一阵才有结果的事结束了**：单个任务超过 2 分钟，或后台构建、测试、部署、下载完成或失败。
3. **卡住了，自己解决不了**：关键报错、权限不够、需要用户拍板。

不喊：一问一答一分钟内完成的；中途频繁刷进度（除非超过 10 分钟没动静）；同一件事刚喊过且状态没变；用户说过别出声、静音或在开会。

## 待命模式与静音控制

- 用户说「待命」「我去吃饭了」「帮我盯着」：`voice-alert watch on`（默认 4 小时）。
- 用户说「我回来了」「不用喊了」：`voice-alert watch off`。
- 拿不准当前状态：`voice-alert watch`。
- 用户说「静音」「别出声」「我在开会」：`voice-alert mute on`（只保留通知横幅，恢复用 `voice-alert mute off`）。
- 三家工具（Claude Code、Codex、Antigravity）共用这一套状态和配置。

## 怎么喊

| 情况 | 命令 |
| --- | --- |
| 要验证码 | `voice-alert --from claude --project <项目名> --code 483921` |
| 长任务结束 | `voice-alert --from claude --project <项目名> --style done "测试全部通过"` |
| 卡住/要拍板 | `voice-alert --from claude --project <项目名> --style urgent "部署失败，要不要回滚"` |
| 长任务进度 | `voice-alert --from claude --project <项目名> --style progress "在跑全量测试，约十分钟"` |
| 调语速不变调 | `voice-alert --now --speed 1.35 --from claude --style done "好了"`（支持 `--dsp auto\|wsola\|ffmpeg`、`--trim-silence`） |
| 导出音频不播放 | `voice-alert --speed 1.35 --output alert.wav --no-play "测试内容"` |
| 打开图形设置界面 | `voice-alert ui` |

默认后台异步执行、立即返回，不会阻塞对话或工具调用。

## 规矩

1. 一句话讲清「结果 + 要你做什么」，20 字以内；不要念代码、长路径或 URL。
2. 验证码一律用 `--code`，工具会自动逐位慢读两遍，不要塞进普通句子。
3. 用户回话后如果还在重复提醒，执行 `voice-alert stop`。
4. 需要排查声音、Key 或连通性问题时，运行 `voice-alert doctor --test`。

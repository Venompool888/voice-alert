---
name: voice-alert
description: >-
  Speak an audible alert on the user's Mac when they may be away from the screen —
  a long task finished, you are stuck and need a decision, or a verification code /
  captcha needs their input, or when the user asks to configure voice alert settings,
  watch mode, or mute state (`voice-alert ui`). Uses the unified ~/.local/bin/voice-alert
  CLI (DeepSeek TTS with WSOLA/FFmpeg pitch-preserving speed control and macOS say fallback).
  Interactive `ask_question` prompts are also announced automatically via hook.
---

# 语音提醒（Antigravity 版）

用户经常不在电脑前。当有长任务结束、卡住需要拍板、或者需要验证码/扫码时，主动通过统一的 `voice-alert` CLI 开口喊他，不要只发纯文本。

每次调用都带上 `--from antigravity` 和 `--project <项目名>`（用工作区或项目简短名称；不在具体项目下时省略 `--project`）。

**向用户发起 `ask_question` 提问时通常不用额外手喊**：`~/.gemini/config/hooks.json` 会在 `PreToolUse` (`ask_question`) 时自动触发语音提醒。

## 什么时候喊

1. **需要用户动手才能继续**：验证码、扫码、去第三方页面登录/授权。
2. **等待较久的任务结束了**：耗时超过 2 分钟的构建、测试、部署、下载完成或失败。
3. **遇到无法自行绕过的阻塞**：报错需要拍板、权限受阻、缺少关键信息。

不喊：日常短问答（1 分钟内完成）；无实质进展的中途刷屏；同一事件刚播报过且状态没变；用户明确要求静音或正在开会。

## 常用控制命令

- 开启/关闭待命模式：`voice-alert watch on` / `voice-alert watch off` / `voice-alert watch`
- 全局静音开关：`voice-alert mute on` / `voice-alert mute off`
- 停止当前重复提醒：`voice-alert stop`
- 打开图形设置与试听界面：`voice-alert ui`
- 排查语音与 API 连通性：`voice-alert doctor --test`

## 播报示例

| 场景 | 命令 |
| --- | --- |
| 验证码/动态口令 | `voice-alert --from antigravity --project <项目名> --code 483921` |
| 长任务完成 | `voice-alert --from antigravity --project <项目名> --style done "构建与测试全部通过"` |
| 卡住求助/拍板 | `voice-alert --from antigravity --project <项目名> --style urgent "发布失败，需要确认是否回滚"` |
| 进度通知 | `voice-alert --from antigravity --project <项目名> --style progress "正在跑全量回归测试"` |
| 变速不变调直出 | `voice-alert --now --speed 1.35 --from antigravity --style done "已完成"`（支持 `--dsp auto\|wsola\|ffmpeg`、`--trim-silence`） |
| 导出 WAV 文件 | `voice-alert --speed 1.35 --output alert.wav --no-play "导出测试"` |

## 规矩

1. 文案控制在 20 字以内，一句话说清「结果 + 要做什么」，不要念代码、路径或 URL。
2. 验证码一律使用 `--code`，由工具逐位慢读两遍。
3. 默认后台运行、立即返回，不会卡住工具调用。
4. Claude Code、Codex 与 Antigravity 共用 `~/.config/voice-alert/` 配置和 API Key。

const SOURCE_NAMES = {
  claude: 'Claude Code',
  'claude-code': 'Claude Code',
  codex: 'Codex',
  antigravity: 'Antigravity',
  agy: 'Antigravity',
  dsh: 'DSH',
  cli: '终端',
  ui: '控制台',
};

const SOURCE_NAMES_EN = {
  cli: 'Terminal',
  ui: 'Dashboard',
};

const STRINGS = {
  zh: {
    fromPrefix: (src, proj) => `来自 ${src}${proj ? `，${proj} 项目` : ''}`,
    projLabel: (proj) => (proj ? `${proj} 项目` : ''),
    needCode: '，需要验证码。',
    codeIs: '验证码是，',
    again: '再说一遍，',
    sendCode: '请把验证码发给我。',
    done: '，完成了。',
    approve: '，需要你批准。',
    sep: '：',
    pleaseCheck: '请回来看一下。',
    tCode: '需要验证码',
    tDone: '任务完成',
    tApprove: '需要你批准',
    tUrgent: '需要你处理',
    tProgress: '进度提醒',
    tOther: '提醒',
  },
  en: {
    fromPrefix: (src, proj) => `From ${src}${proj ? `, project ${proj}` : ''}`,
    projLabel: (proj) => (proj ? `Project ${proj}` : ''),
    needCode: ' needs a verification code.',
    codeIs: 'The code is, ',
    again: 'Once more, ',
    sendCode: 'Please send me the code.',
    done: ' is done. ',
    approve: ' needs your approval. ',
    sep: ': ',
    pleaseCheck: 'Please come back and check.',
    tCode: 'Verification code',
    tDone: 'Task done',
    tApprove: 'Needs approval',
    tUrgent: 'Needs attention',
    tProgress: 'Progress update',
    tOther: 'Alert',
  },
  ja: {
    fromPrefix: (src, proj) => `${src} から${proj ? `、${proj} プロジェクト` : ''}`,
    projLabel: (proj) => (proj ? `${proj} プロジェクト` : ''),
    needCode: '、確認コードが必要です。',
    codeIs: 'コードは、',
    again: 'もう一度、',
    sendCode: 'コードを送ってください。',
    done: '、完了しました。',
    approve: '、承認が必要です。',
    sep: '：',
    pleaseCheck: '確認しに戻ってください。',
    tCode: '確認コード',
    tDone: '完了',
    tApprove: '承認が必要',
    tUrgent: '対応が必要',
    tProgress: '進捗',
    tOther: '通知',
  },
  ko: {
    fromPrefix: (src, proj) => `${src}에서${proj ? `, ${proj} 프로젝트` : ''}`,
    projLabel: (proj) => (proj ? `${proj} 프로젝트` : ''),
    needCode: ' 인증 코드가 필요합니다.',
    codeIs: '코드는, ',
    again: '다시 한 번, ',
    sendCode: '코드를 보내 주세요.',
    done: ' 작업이 끝났습니다. ',
    approve: ' 승인이 필요합니다. ',
    sep: ': ',
    pleaseCheck: '돌아와서 확인해 주세요.',
    tCode: '인증 코드',
    tDone: '작업 완료',
    tApprove: '승인 필요',
    tUrgent: '확인 필요',
    tProgress: '진행 알림',
    tOther: '알림',
  },
};

const ZH_DIGITS = {
  0: '零',
  1: '一',
  2: '二',
  3: '三',
  4: '四',
  5: '五',
  6: '六',
  7: '七',
  8: '八',
  9: '九',
};

export function sourceLabel(source = 'cli', lang = 'zh') {
  const key = String(source || 'cli').toLowerCase();
  if (lang !== 'zh' && SOURCE_NAMES_EN[key]) return SOURCE_NAMES_EN[key];
  return SOURCE_NAMES[key] || source || 'CLI';
}

export function getLangStrings(lang = 'zh') {
  return STRINGS[lang] || STRINGS.zh;
}

export function digitsSpoken(code, lang = 'zh') {
  const raw = String(code || '').trim();
  if (lang === 'zh') {
    return raw
      .split('')
      .map((ch) => (ZH_DIGITS[ch] ? `${ZH_DIGITS[ch]}，` : `${ch}，`))
      .join('');
  }
  return raw.split('').join(', ');
}

export function buildSpeechSegments({ style = 'progress', text = '', source = 'cli', project = '', lang = 'zh' }) {
  const s = getLangStrings(lang);
  const src = sourceLabel(source, lang);
  const lead = s.fromPrefix(src, project);
  const body = String(text || '').trim();

  switch (style) {
    case 'code': {
      const spokenDigits = digitsSpoken(body, lang);
      return {
        chime: 'Sosumi',
        chimeRepeat: 2,
        segments: [
          { text: `${lead}${s.needCode}`, sayRate: 180 },
          { text: `${s.codeIs}${spokenDigits}`, sayRate: 135, pauseAfterMs: 650 },
          { text: `${s.again}${spokenDigits}`, sayRate: 125 },
          { text: s.sendCode, sayRate: 180 },
        ],
      };
    }
    case 'approve':
      return {
        chime: 'Frog',
        chimeRepeat: 1,
        segments: [{ text: `${lead}${s.approve}${body || s.pleaseCheck}`, sayRate: 190 }],
      };
    case 'done':
      return {
        chime: 'Glass',
        chimeRepeat: 1,
        segments: [{ text: `${lead}${s.done}${body}`, sayRate: 185 }],
      };
    case 'urgent':
      return {
        chime: 'Frog',
        chimeRepeat: 1,
        segments: [{ text: `${lead}${s.sep}${body}`, sayRate: 190 }],
      };
    case 'raw':
      return {
        chime: null,
        chimeRepeat: 0,
        segments: [{ text: body, sayRate: 185 }],
      };
    case 'plain':
      return {
        chime: null,
        chimeRepeat: 0,
        segments: [{ text: `${lead}${s.sep}${body}`, sayRate: 185 }],
      };
    case 'progress':
    default:
      return {
        chime: 'Tink',
        chimeRepeat: 1,
        segments: [{ text: `${lead}${s.sep}${body}`, sayRate: 185 }],
      };
  }
}

export function buildBannerContent({ style = 'progress', text = '', source = 'cli', project = '', lang = 'zh' }) {
  const s = getLangStrings(lang);
  const src = sourceLabel(source, lang);
  let what = s.tOther;
  if (style === 'code') what = s.tCode;
  else if (style === 'done') what = s.tDone;
  else if (style === 'approve') what = s.tApprove;
  else if (style === 'urgent') what = s.tUrgent;
  else if (style === 'progress') what = s.tProgress;

  return {
    title: `${src} · ${what}`,
    subtitle: s.projLabel(project),
    body: String(text || '').trim() || what,
  };
}

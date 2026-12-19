/**
 * Core Learning Engine for LiuXiaoyan Action (Jiangsu Yilin Edition)
 *
 * Implements:
 * - Grade/Book/Unit synchronous progress tracking
 * - 6 Deep Learning question types:
 *     1) spelling        (熟悉 -> 遮挡独立拼写)
 *     2) choice_meaning  (词义/短语四选一，优先同单元/易混干扰)
 *     3) phrase_cloze    (重点短语填空 -> 全拼进阶)
 *     4) context_cloze   (语境完形填空：短语/词形变化实战)
 *     5) grammar_choice  (语法与中高考考点四选一)
 *     6) pattern_build   (核心句型词块重组 / 拼写)
 * - Ebbinghaus 6-Stage Forgetting Curve Mastery Queue:
 *     E0 (入池) -> E1 (5m) -> E2 (30m) -> E3 (18h/次日) -> E4 (2d) -> E5 (4d) -> E6 (7d) -> Mastered
 *     With automatic regression + stubborn (🔥 顽固错题) tagging on relapse
 * - Feynman Technique ("小老师讲堂" 4-step closed loop):
 *     Step 1 Diagnose error cause -> Step 2 Deep knowledge comparison ->
 *     Step 3 Teach in your own plain words + own sentence -> Step 4 Variant verification check
 */

export const EBBINGHAUS_STAGES = [
  { stage: 1, key: 'E1', label: '5分', delayMs: 5 * 60 * 1000, desc: '当轮 5 分钟短期强化' },
  { stage: 2, key: 'E2', label: '30分', delayMs: 30 * 60 * 1000, desc: '30 分钟二次巩固' },
  { stage: 3, key: 'E3', label: '1天', delayMs: 18 * 60 * 60 * 1000, desc: '跨夜 / 次日独立检验' },
  { stage: 4, key: 'E4', label: '2天', delayMs: 48 * 60 * 60 * 1000, desc: '第 2 天变式应用巩固' },
  { stage: 5, key: 'E5', label: '4天', delayMs: 96 * 60 * 60 * 1000, desc: '第 4 天深层记忆强化' },
  { stage: 6, key: 'E6', label: '7天', delayMs: 168 * 60 * 60 * 1000, desc: '第 7 天终极通关验证' },
];

export const FEYNMAN_CAUSES = [
  { id: 'spelling', label: '字母拼写 / 词形变化记错' },
  { id: 'collocation', label: '介词 / 固定短语搭配记混' },
  { id: 'meaning', label: '词义或一词多义混淆' },
  { id: 'grammar', label: '语法规则 / 时态语态没理清' },
  { id: 'confusable', label: '和形近词 / 近义短语搞混了' },
];

export const MODE_LABELS = {
  mixed: '智能综合（词+短语+语法）',
  spelling: '单词 / 短语拼写',
  choice_meaning: '词义四选一',
  context_cloze: '语境填空 / 词形变化',
  grammar_choice: '语法考点特训',
  pattern_build: '句型词块重组',
};

export function localDayKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function normalizeAnswer(val) {
  return String(val || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[’‘`]/g, "'")
    .replace(/[.,!?;:"()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function formatCountdown(dueIso, nowMs = Date.now()) {
  if (!dueIso) return '立即复测';
  const diff = new Date(dueIso).getTime() - nowMs;
  if (diff <= 0) return '已到期 · 立即复测';
  const mins = Math.ceil(diff / 60000);
  if (mins < 60) return `${mins} 分钟后`;
  const hrs = Math.ceil(mins / 60);
  if (hrs < 24) return `${hrs} 小时后`;
  const days = Math.ceil(hrs / 24);
  return `${days} 天后`;
}

function shuffle(arr) {
  const out = [...arr];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export function ensureStateShape(raw, profile) {
  const base = raw && typeof raw === 'object' ? raw : {};
  return {
    version: 2,
    profileId: profile.id,
    selectedBookId: base.selectedBookId || profile.defaultBookId || 'yl_2024_7a',
    currentUnits: base.currentUnits || {},
    settings: {
      batchSize: 8,
      dailyGoal: profile.dailyGoal || 15,
      speechRate: 0.95,
      speechAccent: 'en-GB',
      preferredMode: 'mixed',
      ...(base.settings || {}),
    },
    items: base.items || {},
    mistakes: base.mistakes || {},
    feynmanNotes: base.feynmanNotes || {},
    favorites: Array.isArray(base.favorites) ? base.favorites : [],
    days: base.days || {},
    stats: {
      xp: 0,
      coins: 0,
      level: 1,
      totalCorrect: 0,
      totalAttempts: 0,
      bestCombo: 0,
      masteredMistakes: 0,
      feynmanCount: 0,
      ...(base.stats || {}),
    },
    updatedAt: base.updatedAt || new Date().toISOString(),
  };
}

export function computeLevel(xp) {
  // Progressive leveling: 100, 140, 180...
  let level = 1;
  let rem = Math.max(0, xp || 0);
  while (true) {
    const req = 100 + (level - 1) * 40;
    if (rem < req) return { level, progress: rem, required: req };
    rem -= req;
    level++;
  }
}

export function getTodayRecord(state, date = new Date()) {
  const key = localDayKey(date);
  if (!state.days[key]) {
    state.days[key] = {
      items: [],
      attempts: 0,
      correct: 0,
      feynmanDone: 0,
      mistakesCleared: 0,
      checkedIn: false,
      goal: state.settings.dailyGoal || 15,
    };
  }
  return state.days[key];
}

export function getStreakDays(state, now = new Date()) {
  let streak = 0;
  const cursor = new Date(now);
  const today = state.days[localDayKey(cursor)];
  if (!today?.checkedIn) cursor.setDate(cursor.getDate() - 1);
  for (let i = 0; i < 3650; i++) {
    const k = localDayKey(cursor);
    if (!state.days[k]?.checkedIn) break;
    streak++;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

/**
 * Generates a concrete interactive question object for an item in a given mode.
 */
export function buildQuestion(item, bookItems, requestedMode = 'mixed', options = {}) {
  const mode = resolveModeForItem(item, requestedMode, options);

  if (mode === 'grammar_choice' && item.quiz) {
    return {
      mode: 'grammar_choice',
      modeLabel: '语法考点四选一',
      item,
      prompt: item.quiz.question,
      subPrompt: `${item.unit} · ${item.word}`,
      options: shuffle(item.quiz.options),
      answer: item.quiz.answer,
      explanation: item.quiz.explanation,
      speakSource: item.example || '',
    };
  }

  if (mode === 'pattern_build' && (item.chunks?.length || item.word.split(' ').length >= 4)) {
    const tokens = item.chunks?.length ? [...item.chunks] : item.word.split(/\s+/);
    return {
      mode: 'pattern_build',
      modeLabel: '核心句型词块重组',
      item,
      prompt: item.meaning,
      subPrompt: item.translation && item.translation !== item.meaning ? `语境参考：${item.translation}` : `${item.unit} 核心句型`,
      tokens: shuffle(tokens.map((t, idx) => ({ id: `${idx}_${t}`, text: t }))),
      answer: tokens.join(' '),
      speakSource: tokens.join(' '),
    };
  }

  if (mode === 'context_cloze' && item.cloze) {
    const choices = shuffle([item.cloze.answer, ...(item.cloze.distractors || []).slice(0, 3)]);
    return {
      mode: 'context_cloze',
      modeLabel: item.entryType === 'phrase' ? '重点短语语境填空' : '语境完形 / 词形实战',
      item,
      prompt: item.cloze.sentence,
      subPrompt: `中文提示：${item.meaning}${item.translation ? `（例句参考：${item.translation}）` : ''}`,
      options: choices.length >= 2 ? choices : null,
      answer: item.cloze.answer,
      allowTyping: true,
      speakSource: item.cloze.sentence.replace(/___+/g, item.cloze.answer),
    };
  }

  if (mode === 'choice_meaning') {
    const distractors = pickMeaningDistractors(item, bookItems, 3);
    const shortM = s => String(s || '').split(/[；;]/)[0].trim();
    const correctLabel = shortM(item.meaning);
    const opts = shuffle([correctLabel, ...distractors.map(d => shortM(d.meaning))]);
    return {
      mode: 'choice_meaning',
      modeLabel: item.entryType === 'phrase' ? '短语词义四选一' : '词义四选一',
      item,
      prompt: item.word,
      phonetic: item.phonetic || '',
      subPrompt: item.example ? `语境：${item.example}` : `${item.unit} · ${item.pos}`,
      options: opts,
      answer: correctLabel,
      speakSource: item.word,
    };
  }

  // Default: spelling (supports learn preview -> recall hidden spelling)
  const isPhrase = item.entryType === 'phrase';
  return {
    mode: 'spelling',
    modeLabel: options.recall
      ? (isPhrase ? '重点短语独立默写' : '独立拼写回忆')
      : (isPhrase ? '短语精学跟写' : '音形义熟悉拼写'),
    item,
    recall: !!options.recall,
    prompt: item.meaning,
    phonetic: item.phonetic || '',
    targetWord: item.word,
    subPrompt: item.example
      ? (options.recall ? item.translation || '根据中文释义独立拼出英文' : `${item.example}（${item.translation || ''}）`)
      : `${item.unit} · ${item.pos}`,
    answer: item.word,
    speakSource: item.word,
  };
}

function resolveModeForItem(item, requestedMode, options = {}) {
  if (options.forceVariant) {
    // Feynman Step 4: pick a different verification angle than original spelling!
    if (item.quiz) return 'grammar_choice';
    if (item.cloze) return 'context_cloze';
    if (item.chunks?.length) return 'pattern_build';
    return 'choice_meaning';
  }
  if (requestedMode === 'grammar_choice') {
    if (item.quiz) return 'grammar_choice';
    if (item.cloze) return 'context_cloze';
    return 'choice_meaning';
  }
  if (requestedMode === 'context_cloze') {
    if (item.cloze) return 'context_cloze';
    if (item.quiz) return 'grammar_choice';
    return 'spelling';
  }
  if (requestedMode === 'pattern_build') {
    if (item.chunks?.length || item.entryType === 'pattern') return 'pattern_build';
    if (item.cloze) return 'context_cloze';
    return 'spelling';
  }
  if (requestedMode === 'choice_meaning') {
    if (item.quiz) return 'grammar_choice';
    return 'choice_meaning';
  }
  if (requestedMode === 'spelling') {
    if (item.quiz && item.entryType === 'grammar') return 'grammar_choice';
    return 'spelling';
  }
  // Mixed intelligent routing based on entryType
  if (item.entryType === 'grammar' && item.quiz) return 'grammar_choice';
  if (item.entryType === 'pattern' && item.chunks?.length) return 'pattern_build';
  if (item.entryType === 'phrase' && item.cloze && !options.recall) return 'context_cloze';
  if (item.entryType === 'word' && item.cloze && options.preferCloze) return 'context_cloze';
  return 'spelling';
}

function pickMeaningDistractors(target, pool, count = 3) {
  const shortM = s => String(s || '').split(/[；;]/)[0].trim();
  const used = new Set([shortM(target.meaning)]);
  const sameUnit = pool.filter(x => x.id !== target.id && x.unit === target.unit);
  const others = pool.filter(x => x.id !== target.id && x.unit !== target.unit);
  const candidates = [...shuffle(sameUnit), ...shuffle(others)];
  const out = [];
  for (const c of candidates) {
    const m = shortM(c.meaning);
    if (!m || used.has(m)) continue;
    used.add(m);
    out.push(c);
    if (out.length >= count) break;
  }
  const fallbacks = [
    { meaning: '保持沉默；暂时放弃' },
    { meaning: '日常事务；普通习惯' },
    { meaning: '偶然发生；意外发现' },
  ];
  for (const fb of fallbacks) {
    if (out.length >= count) break;
    if (!used.has(fb.meaning)) { used.add(fb.meaning); out.push(fb); }
  }
  return out;
}

export function checkAnswer(question, userInput) {
  const expected = normalizeAnswer(question.answer);
  const actual = normalizeAnswer(userInput);
  if (!actual) return false;
  if (actual === expected) return true;
  // Accept minor British/American spelling variants common in Jiangsu textbooks
  const equivalences = [
    ['practise', 'practice'],
    ['colour', 'color'],
    ['honour', 'honor'],
    ['organise', 'organize'],
    ['favourite', 'favorite'],
    ['neighbour', 'neighbor'],
    ['centre', 'center'],
  ];
  for (const [uk, us] of equivalences) {
    if (expected.replaceAll(uk, us) === actual.replaceAll(uk, us)) return true;
  }
  return false;
}

/**
 * Records an attempt and updates BOTH regular item progress AND the Ebbinghaus 6-Stage Mastery Queue.
 */
export function recordAttempt(state, item, { correct, assisted = false, mode = 'spelling', isMistakeReview = false }, now = new Date()) {
  const nowMs = now.getTime();
  const nowIso = now.toISOString();
  const today = getTodayRecord(state, now);

  state.stats.totalAttempts = (state.stats.totalAttempts || 0) + 1;
  today.attempts++;

  const rec = state.items[item.id] || {
    id: item.id,
    bookId: item.pack,
    unit: item.unit,
    entryType: item.entryType,
    word: item.word,
    meaning: item.meaning,
    attempts: 0,
    correct: 0,
    streak: 0,
    mastered: false,
    lastSeenAt: nowIso,
    nextReviewAt: nowIso,
  };
  rec.attempts++;
  rec.lastSeenAt = nowIso;
  rec.bookId = item.pack;
  rec.unit = item.unit;
  rec.word = item.word;
  rec.meaning = item.meaning;
  rec.entryType = item.entryType;

  const independent = correct && !assisted;
  let rewardXp = 0;
  let rewardCoins = 0;
  let ebbinghausEvent = null;

  if (correct) {
    state.stats.totalCorrect = (state.stats.totalCorrect || 0) + 1;
    today.correct++;
    rec.correct++;
    if (!today.items.includes(item.id)) today.items.push(item.id);

    if (independent) {
      rec.streak = (rec.streak || 0) + 1;
      const intervalDays = rec.streak === 1 ? 1 : rec.streak === 2 ? 3 : rec.streak === 3 ? 7 : Math.min(30, rec.streak * 5);
      rec.nextReviewAt = new Date(nowMs + intervalDays * 86400000).toISOString();
      if (rec.streak >= 3 && (!state.mistakes[item.id] || state.mistakes[item.id].mastered)) {
        rec.mastered = true;
      }
      rewardXp = 12;
      rewardCoins = 8;
    } else {
      rewardXp = 5;
      rewardCoins = 3;
    }

    // Advance Ebbinghaus stage if this item is in the active mistake queue
    const m = state.mistakes[item.id];
    if (m && !m.mastered && independent) {
      const nextStage = Math.min(EBBINGHAUS_STAGES.length, (m.stage || 0) + 1);
      m.stage = nextStage;
      m.lastReviewedAt = nowIso;
      m.history = [...(m.history || []), { at: nowIso, result: 'pass', stage: nextStage, mode }].slice(-20);

      if (nextStage >= EBBINGHAUS_STAGES.length && m.feynmanVerified) {
        // Completed E6 + Feynman verified -> Truly Mastered!
        m.mastered = true;
        m.masteredAt = nowIso;
        m.nextDueAt = null;
        rec.mastered = true;
        state.stats.masteredMistakes = (state.stats.masteredMistakes || 0) + 1;
        today.mistakesCleared = (today.mistakesCleared || 0) + 1;
        rewardXp += m.stubborn ? 30 : 20;
        rewardCoins += m.stubborn ? 25 : 15;
        ebbinghausEvent = { type: 'mastered', stage: nextStage, message: '完成艾宾浩斯第 7 天通关验证，该错题已彻底掌握！' };
      } else {
        const cfg = EBBINGHAUS_STAGES[Math.min(nextStage - 1, EBBINGHAUS_STAGES.length - 1)];
        const nextDelay = nextStage >= EBBINGHAUS_STAGES.length
          ? 24 * 60 * 60 * 1000
          : EBBINGHAUS_STAGES[nextStage].delayMs;
        m.nextDueAt = new Date(nowMs + (isMistakeReview ? nextDelay : cfg.delayMs)).toISOString();
        rewardXp += m.stubborn ? 12 : 6;
        rewardCoins += m.stubborn ? 10 : 5;
        ebbinghausEvent = {
          type: 'advanced',
          stage: nextStage,
          nextDueAt: m.nextDueAt,
          needsFeynman: !m.feynmanVerified,
          message: `艾宾浩斯进度推进至 E${nextStage}/6（下次复测：${formatCountdown(m.nextDueAt, nowMs)}）`,
        };
      }
    }
  } else {
    // Wrong answer -> enter or regress in Ebbinghaus Mistake Queue!
    rec.streak = 0;
    rec.mastered = false;
    rec.nextReviewAt = new Date(nowMs + 5 * 60 * 1000).toISOString();

    const prev = state.mistakes[item.id];
    const wrongCount = (prev?.wrongCount || 0) + 1;
    const prevStage = prev?.stage || 0;
    const regressedStage = prevStage >= 4 ? prevStage - 2 : 0;
    const isStubborn = wrongCount >= 2 || (prev && prevStage >= 2);

    state.mistakes[item.id] = {
      id: item.id,
      bookId: item.pack,
      unit: item.unit,
      unitTitle: item.unitTitle || item.unit,
      entryType: item.entryType,
      word: item.word,
      meaning: item.meaning,
      phonetic: item.phonetic || '',
      stage: regressedStage,
      wrongCount,
      stubborn: isStubborn,
      mastered: false,
      feynmanVerified: prev?.feynmanVerified && !isStubborn ? true : false,
      firstWrongAt: prev?.firstWrongAt || nowIso,
      lastWrongAt: nowIso,
      nextDueAt: new Date(nowMs + EBBINGHAUS_STAGES[0].delayMs).toISOString(),
      history: [...(prev?.history || []), { at: nowIso, result: 'wrong', stage: regressedStage, mode }].slice(-20),
    };
    ebbinghausEvent = {
      type: 'entered',
      stage: regressedStage,
      stubborn: isStubborn,
      needsFeynman: true,
      message: isStubborn
        ? '已标记为🔥顽固错题，艾宾浩斯节点回退并进入费曼小老师讲堂！'
        : '已加入艾宾浩斯错题攻坚池，请先完成费曼小老师讲堂！',
    };
  }

  state.items[item.id] = rec;
  state.stats.xp = (state.stats.xp || 0) + rewardXp;
  state.stats.coins = (state.stats.coins || 0) + rewardCoins;
  state.stats.level = computeLevel(state.stats.xp).level;
  state.updatedAt = nowIso;

  return { rewardXp, rewardCoins, ebbinghausEvent };
}

/**
 * Saves the child's Feynman "Small Teacher" explanation & marks step 4 verification passed.
 */
export function saveFeynmanNote(state, item, { cause, explanation, ownSentence, verified }, now = new Date()) {
  const nowIso = now.toISOString();
  const nowMs = now.getTime();
  const isNew = !state.feynmanNotes[item.id];
  state.feynmanNotes[item.id] = {
    id: item.id,
    bookId: item.pack,
    unit: item.unit,
    word: item.word,
    meaning: item.meaning,
    cause: cause || 'meaning',
    explanation: String(explanation || '').trim(),
    ownSentence: String(ownSentence || '').trim(),
    verified: !!verified,
    updatedAt: nowIso,
  };
  if (isNew) {
    state.stats.feynmanCount = (state.stats.feynmanCount || 0) + 1;
  }
  const today = getTodayRecord(state, now);
  today.feynmanDone = (today.feynmanDone || 0) + 1;

  // Reward & advance mistake E0 -> E1 when Feynman verification passes
  let rewardXp = 0;
  let rewardCoins = 0;
  const m = state.mistakes[item.id];
  if (m && !m.mastered && verified) {
    m.feynmanVerified = true;
    if ((m.stage || 0) < 1) {
      m.stage = 1;
      m.nextDueAt = new Date(nowMs + EBBINGHAUS_STAGES[0].delayMs).toISOString();
    }
    rewardXp = 20;
    rewardCoins = 16;
    state.stats.xp = (state.stats.xp || 0) + rewardXp;
    state.stats.coins = (state.stats.coins || 0) + rewardCoins;
    state.stats.level = computeLevel(state.stats.xp).level;
  }
  state.updatedAt = nowIso;
  return { rewardXp, rewardCoins };
}

/**
 * Returns active mistakes sorted by Ebbinghaus urgency:
 * 1) Due now + Stubborn 🔥
 * 2) Due now
 * 3) Pending Feynman lecture
 * 4) Earliest upcoming due time
 */
export function getSortedMistakes(state, filter = {}) {
  const nowMs = Date.now();
  return Object.values(state.mistakes || {})
    .filter(m => {
      if (!filter.includeMastered && m.mastered) return false;
      if (filter.bookId && m.bookId !== filter.bookId) return false;
      if (filter.unit && m.unit !== filter.unit) return false;
      if (filter.entryType && filter.entryType !== 'all' && m.entryType !== filter.entryType) return false;
      if (filter.onlyDue && m.nextDueAt && new Date(m.nextDueAt).getTime() > nowMs) return false;
      if (filter.onlyStubborn && !m.stubborn) return false;
      return true;
    })
    .sort((a, b) => {
      const aDue = !a.nextDueAt || new Date(a.nextDueAt).getTime() <= nowMs ? 0 : 1;
      const bDue = !b.nextDueAt || new Date(b.nextDueAt).getTime() <= nowMs ? 0 : 1;
      if (aDue !== bDue) return aDue - bDue;
      if (!!a.stubborn !== !!b.stubborn) return a.stubborn ? -1 : 1;
      if (!!a.feynmanVerified !== !!b.feynmanVerified) return a.feynmanVerified ? 1 : -1;
      return (new Date(a.nextDueAt || 0).getTime()) - (new Date(b.nextDueAt || 0).getTime());
    });
}

/**
 * Builds an intelligent mission queue for a book/unit with Mistake-First priority:
 * 1) Due Ebbinghaus mistakes in scope
 * 2) Unseen items in selected unit(s)
 * 3) Review items in selected unit(s)
 */
export function buildMissionPool(state, bookItems, { units = [], entryTypes = [], batchSize = 8, includeMistakesFirst = true, mode = 'mixed' } = {}) {
  const nowMs = Date.now();
  const unitSet = new Set(units);
  const typeSet = new Set(entryTypes);

  const scoped = bookItems.filter(it => {
    if (unitSet.size && !unitSet.has(it.unit)) return false;
    if (typeSet.size && !typeSet.has(it.entryType)) return false;
    return true;
  });

  if (!scoped.length) return [];

  const byId = new Map(scoped.map(x => [x.id, x]));
  const picked = [];
  const used = new Set();

  if (includeMistakesFirst) {
    const dueMistakes = getSortedMistakes(state, { onlyDue: false }).filter(m => byId.has(m.id));
    for (const m of dueMistakes) {
      if (picked.length >= Math.max(3, Math.ceil(batchSize / 2))) break;
      const isDue = !m.nextDueAt || new Date(m.nextDueAt).getTime() <= nowMs;
      if (isDue || m.stubborn) {
        picked.push({ item: byId.get(m.id), reason: m.stubborn ? '🔥 顽固错题' : '⏰ 艾宾浩斯到期', isMistakeReview: true });
        used.add(m.id);
      }
    }
  }

  // Unseen items next
  for (const it of scoped) {
    if (picked.length >= batchSize) break;
    if (used.has(it.id)) continue;
    if (!state.items[it.id]) {
      picked.push({ item: it, reason: '🆕 单元新知', isMistakeReview: false });
      used.add(it.id);
    }
  }

  // Remaining items sorted by oldest review / lowest streak
  const rest = scoped
    .filter(it => !used.has(it.id))
    .sort((a, b) => (state.items[a.id]?.streak || 0) - (state.items[b.id]?.streak || 0));
  for (const it of rest) {
    if (picked.length >= batchSize) break;
    picked.push({ item: it, reason: '🔁 单元巩固', isMistakeReview: false });
    used.add(it.id);
  }

  // Build steps: for word/phrase spelling in learn mode, add recall pass when not a mistake review
  const steps = [];
  for (const entry of picked) {
    const q1 = buildQuestion(entry.item, bookItems, mode, { recall: entry.isMistakeReview });
    steps.push({ ...entry, question: q1, retries: 0 });
    // If spelling learn mode on a new word/phrase, also schedule an in-session blind recall step
    if (q1.mode === 'spelling' && !q1.recall) {
      const q2 = buildQuestion(entry.item, bookItems, 'spelling', { recall: true });
      steps.push({ ...entry, question: q2, reason: '🧠 遮挡独立回忆', retries: 0 });
    }
  }
  return steps;
}

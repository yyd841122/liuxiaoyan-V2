/**
 * Main Interactive Learning Console UI for LiuXiaoyan Action (Jiangsu Yilin Edition).
 * Visual Hierarchy & Cognitive Focus Edition:
 * - 3-Tier Visual Hierarchy (Focus Hero -> Contextual Anchor -> Subdued Metadata)
 * - Semantic Color Coding (Gold = Exam Key & Prepositions, Red = Confusable Traps & Stubborn Mistakes,
 *   Green = Target Headword & Active Node, Blue = Grammar Rules, Purple = Child's Feynman Notes)
 * - Progressive Disclosure in Handbook so key phrases/grammar/traps pop unmistakably over ordinary words
 */

import { StorageClient } from './storage-client.js';
import { configureSpeech, speakText, stopSpeaking } from './speech-engine.js';
import {
  EBBINGHAUS_STAGES,
  FEYNMAN_CAUSES,
  MODE_LABELS,
  buildMissionPool,
  buildQuestion,
  checkAnswer,
  computeLevel,
  ensureStateShape,
  formatCountdown,
  getSortedMistakes,
  getStreakDays,
  getTodayRecord,
  localDayKey,
  recordAttempt,
  saveFeynmanNote,
} from './learning-engine.js';

const ENTRY_TYPE_META = {
  word: { label: '单词', cls: 'tag-blue' },
  phrase: { label: '重点短语', cls: 'tag-green' },
  pattern: { label: '核心句型', cls: 'tag-purple' },
  grammar: { label: '必考语法', cls: 'tag-amber' },
};

const AVATARS = ['🦊', '🦅', '🐼', '🦁', '🐯', '🦉', '🚀', '🎓'];

const PREP_GLUE_RE = /\b(at|in|on|of|to|for|with|from|off|up|out|down|through|apart|around|over|into|about|after|away|by)\b/gi;

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Semantic Color Coding: highlights prepositions / particles inside English phrases
 * in warm amber so kids notice the exact exam-tested structural glue.
 */
function highlightPhraseGlue(text) {
  const safe = esc(text);
  // Only apply preposition highlighting to multi-word phrases/collocations
  if (!/\s/.test(String(text || '').trim())) return safe;
  return safe.replace(PREP_GLUE_RE, m => `<span class="hl-prep">${m}</span>`);
}

/**
 * Highlights the target word or phrase inside an example sentence in bright green pill.
 */
function highlightExampleSentence(sentence, item) {
  let safe = esc(sentence || '');
  if (!safe || !item?.word) return safe;
  const rawTarget = String(item.word)
    .replace(/\b(sb\.|sth\.|one's|doing)\b/gi, '')
    .replace(/\(.*?\)/g, '')
    .replace(/\/.*$/, '')
    .trim();
  if (rawTarget.length >= 3) {
    const exactRe = new RegExp(`(${escapeRegExp(esc(rawTarget))}\\w*)`, 'gi');
    if (exactRe.test(safe)) {
      return safe.replace(exactRe, '<span class="hl-target">$1</span>');
    }
    // Try highlighting main words of phrase or stem (e.g. apologize -> apologizing / apology)
    const words = rawTarget.split(/\s+/).filter(w => w.length >= 3);
    if (words.length === 1 && words[0].length >= 5) {
      const stem = words[0].slice(0, Math.max(4, words[0].length - 2));
      const stemRe = new RegExp(`\\b(${escapeRegExp(esc(stem))}[a-z]*)\\b`, 'gi');
      return safe.replace(stemRe, '<span class="hl-target">$1</span>');
    }
  }
  return safe;
}

/**
 * Renders cloze blanks ("___") as visually striking interactive slots (Gestalt Closure Effect).
 */
function formatClozePrompt(sentence, { answered = false, isCorrect = false, answer = '' } = {}) {
  const safe = esc(sentence || '').replace(/\n/g, '<br>');
  if (!/___+/.test(safe)) return safe;
  const cls = answered ? (isCorrect ? 'hl-blank filled-ok' : 'hl-blank filled-bad') : 'hl-blank';
  const inner = answered ? esc(answer) : '？';
  return safe.replace(/___+/g, `<span class="${cls}">${inner}</span>`);
}

/**
 * Classifies an item's visual priority tier so key points stand out dramatically from ordinary words.
 */
function classifyItemPriority(item, state) {
  const m = state?.mistakes?.[item.id];
  if (m && !m.mastered && m.stubborn) {
    return { tier: 'stubborn', stars: '★★★', label: '🔥 顽固必攻', cardCls: 'hb-card-stubborn', isKey: true };
  }
  if (item.entryType === 'grammar') {
    return { tier: 'grammar', stars: '★★★', label: '📘 必考语法', cardCls: 'hb-card-grammar', isKey: true };
  }
  if (item.entryType === 'phrase' || item.entryType === 'pattern') {
    return { tier: 'key', stars: '★★★', label: item.entryType === 'phrase' ? '⭐ 必背短语' : '⭐ 核心句型', cardCls: 'hb-card-key', isKey: true };
  }
  if ((item.confusables && item.confusables.length) || /必考|高频|陷阱|辨析/.test(item.examTip || '')) {
    return { tier: 'key', stars: '★★☆', label: '🎯 考点核心词', cardCls: 'hb-card-key', isKey: true };
  }
  return { tier: 'normal', stars: '★☆☆', label: '基础词汇', cardCls: 'hb-card-normal', isKey: false };
}

class YilinLearningApp {
  constructor() {
    this.storage = new StorageClient();
    this.catalog = null;
    this.optionGlossary = {};
    this.bookCache = new Map();
    this.profiles = [];
    this.activeProfile = null;
    this.state = null;

    this.activeTab = 'hub'; // hub | battle | handbook | mistakes | parent | godot
    this.selectedStage = 'junior_new';
    this.selectedUnits = new Set();
    this.selectedEntryTypes = new Set();
    this.selectedMode = 'mixed';
    this.handbookSearch = '';
    this.handbookType = 'all';
    this.handbookOnlyKey = false;
    this.mistakeFilter = 'all';
    this.mistakeTypeFilter = 'all';

    this.battle = null;
    this.feynmanModal = null;
    this.profileModal = null;
    this.parentReports = [];
    this.printTargetProfileId = null;

    this.rootEl = document.getElementById('console-root');
    this.topbarEl = document.getElementById('app-topbar');
    this.godotEl = document.getElementById('godot-shell');
    this.modalEl = document.getElementById('modal-root');
    this.toastEl = document.getElementById('toast-box');
    this.toastTimer = null;
  }

  toast(msg) {
    if (!this.toastEl) return;
    this.toastEl.textContent = msg;
    this.toastEl.hidden = false;
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => { this.toastEl.hidden = true; }, 3200);
  }

  async boot() {
    await this.storage.init();
    await this.loadCatalog();

    const doc = await this.storage.listProfiles();
    this.profiles = doc.profiles;
    const urlPid = this.storage.getProfileIdFromUrl();

    const targetPid = urlPid || doc.activeId || this.profiles[0]?.id;
    const found = this.profiles.find(p => p.id === targetPid) || this.profiles[0];

    if (this.storage.serverOnline && !urlPid && found) {
      const alreadyPicked = sessionStorage.getItem('lxy_profile_picked');
      if (alreadyPicked === found.id) {
        location.replace(`/p/${found.id}/`);
        return;
      }
      await this.bindProfile(found, false);
      this.profileModal = { mode: 'launch' };
      this.render();
      return;
    }

    await this.bindProfile(found, true);

    setInterval(() => {
      if (this.activeProfile) this.storage.backupGodotStorageToDisk(this.activeProfile.id);
    }, 30000);

    window.addEventListener('beforeunload', () => {
      if (this.activeProfile) this.storage.backupGodotStorageToDisk(this.activeProfile.id);
    });

    this.render();
  }

  async loadCatalog() {
    const [catRes, glRes] = await Promise.all([
      fetch('books/catalog.json', { cache: 'no-cache' }),
      fetch('books/option-glossary.json', { cache: 'no-cache' }).catch(() => null),
    ]);
    this.catalog = await catRes.json();
    if (glRes && glRes.ok) {
      try { this.optionGlossary = await glRes.json(); } catch {}
    }
  }

  /**
   * Resolves a clear Chinese meaning / grammar note for any choice option so kids
   * understand every distractor when they pick a wrong answer.
   */
  resolveOptionMeaning(opt, question) {
    const raw = String(opt || '').trim();
    const key = raw.toLowerCase();

    // If options are Chinese meanings (choice_meaning mode), reverse-lookup the English word!
    if (question?.mode === 'choice_meaning') {
      const shortM = s => String(s || '').split(/[；;]/)[0].trim();
      for (const items of this.bookCache.values()) {
        const hit = items.find(it => shortM(it.meaning) === raw || it.meaning === raw);
        if (hit) {
          return `对应英文：${hit.word}${hit.phonetic ? ` ${hit.phonetic}` : ''}（${hit.meaning}）`;
        }
      }
      return '干扰中文释义（非本词含义）';
    }

    // 1. Curated 100%-coverage glossary
    if (this.optionGlossary[key]) return this.optionGlossary[key];

    // 2. Loaded textbook items lookup (exact or simple stem)
    for (const items of this.bookCache.values()) {
      const exact = items.find(it => it.word.toLowerCase() === key);
      if (exact) return exact.meaning;
    }

    // 3. Compound options separated by ';'
    if (raw.includes(';')) {
      const parts = raw.split(';').map(s => s.trim());
      const resolved = parts.map(p => this.optionGlossary[p.toLowerCase()] || p);
      return resolved.join(' ｜ ');
    }

    return '请结合语境与词性辨析该选项用法';
  }

  renderOptionBreakdownHtml(question, pickedAnswer) {
    if (!question?.options?.length) return '';
    return `
      <div class="opt-breakdown">
        <div class="opt-breakdown-title">📖 逐个选项词义解析（看懂每个词的意思与区别，再选一次！）</div>
        <div class="opt-breakdown-list">
          ${question.options.map((opt, idx) => {
            const isCorrect = checkAnswer(question, opt);
            const isPickedWrong = !isCorrect && pickedAnswer === opt;
            const rowCls = isCorrect ? 'opt-row is-correct' : isPickedWrong ? 'opt-row is-picked-wrong' : 'opt-row';
            const badge = isCorrect
              ? '<span class="tag tag-green">✅ 正确</span>'
              : isPickedWrong
                ? '<span class="tag tag-red">❌ 你选的</span>'
                : '<span class="tag">干扰项</span>';
            const meaning = this.resolveOptionMeaning(opt, question);
            const canSpeak = /[a-zA-Z]/.test(opt) && !opt.includes(';') && !/\(.\)/.test(opt);
            return `
              <div class="${rowCls}">
                <div class="opt-word">
                  <span>${String.fromCharCode(65 + idx)}. ${esc(opt)}</span>
                  ${canSpeak ? `<button class="btn btn-sm btn-ghost" style="padding:1px 6px;font-size:11px" data-opt-say="${esc(opt)}" title="朗读这个词">🔊</button>` : ''}
                  ${badge}
                </div>
                <div class="opt-meaning">${esc(meaning)}</div>
              </div>
            `;
          }).join('')}
        </div>
      </div>
    `;
  }

  async loadBookItems(bookId) {
    if (this.bookCache.has(bookId)) return this.bookCache.get(bookId);
    const meta = this.catalog.books.find(b => b.id === bookId);
    if (!meta) return [];
    const res = await fetch(meta.path, { cache: 'no-cache' });
    const rows = await res.json();
    this.bookCache.set(bookId, rows);
    return rows;
  }

  async bindProfile(profile, restoreGodot = true) {
    this.activeProfile = profile;
    if (restoreGodot) {
      await this.storage.restoreGodotStorageFromDisk(profile.id);
    }
    const raw = await this.storage.loadState(profile.id);
    this.state = ensureStateShape(raw, profile);
    configureSpeech({
      accent: this.state.settings.speechAccent,
      rate: this.state.settings.speechRate,
    });

    const bookMeta = this.catalog.books.find(b => b.id === this.state.selectedBookId)
      || this.catalog.books.find(b => b.id === profile.defaultBookId)
      || this.catalog.books[0];
    this.state.selectedBookId = bookMeta.id;
    this.selectedStage = bookMeta.stage;
    this.selectedMode = this.state.settings.preferredMode || 'mixed';

    await this.loadBookItems(bookMeta.id);

    const savedUnit = this.state.currentUnits[bookMeta.id];
    const firstUnit = bookMeta.units?.[0]?.unit;
    this.selectedUnits = new Set(savedUnit ? [savedUnit] : firstUnit ? [firstUnit] : []);
  }

  async persistState() {
    if (!this.activeProfile || !this.state) return;
    await this.storage.saveState(this.activeProfile.id, this.state);
  }

  async switchToProfile(profileId) {
    if (this.activeProfile) {
      await this.persistState();
      await this.storage.backupGodotStorageToDisk(this.activeProfile.id);
    }
    await this.storage.setActiveProfile(profileId);
    sessionStorage.setItem('lxy_profile_picked', profileId);
    if (this.storage.serverOnline) {
      location.href = `/p/${encodeURIComponent(profileId)}/`;
      return;
    }
    const doc = await this.storage.listProfiles();
    this.profiles = doc.profiles;
    const target = this.profiles.find(p => p.id === profileId);
    if (target) {
      this.battle = null;
      this.feynmanModal = null;
      this.profileModal = null;
      await this.bindProfile(target, true);
      this.activeTab = 'hub';
      this.toast(`已切换至：${target.avatar} ${target.name}`);
      this.render();
    }
  }

  currentBookMeta() {
    return this.catalog.books.find(b => b.id === this.state.selectedBookId) || this.catalog.books[0];
  }

  currentBookItems() {
    return this.bookCache.get(this.state.selectedBookId) || [];
  }

  async selectBook(bookId) {
    const meta = this.catalog.books.find(b => b.id === bookId);
    if (!meta) return;
    this.state.selectedBookId = bookId;
    this.selectedStage = meta.stage;
    await this.loadBookItems(bookId);
    const savedUnit = this.state.currentUnits[bookId] || meta.units?.[0]?.unit;
    this.selectedUnits = new Set(savedUnit ? [savedUnit] : []);
    await this.persistState();
    this.render();
  }

  // ==================== BATTLE & MISSION ENGINE ====================

  async startUnitBattle({ units = null, mode = null, onlyMistakes = false, singleItem = null, bookId = null } = {}) {
    if (bookId && bookId !== this.state.selectedBookId) {
      await this.loadBookItems(bookId);
    }
    const targetBookId = bookId || this.state.selectedBookId;
    const bookItems = await this.loadBookItems(targetBookId);
    const chosenMode = mode || this.selectedMode || 'mixed';
    let steps = [];

    if (singleItem) {
      const q = buildQuestion(singleItem, bookItems, chosenMode, { recall: true });
      steps = [{ item: singleItem, reason: '🎯 定点攻坚', isMistakeReview: true, question: q, retries: 0 }];
    } else if (onlyMistakes) {
      const mistakes = getSortedMistakes(this.state, {
        bookId: bookId || undefined,
        entryType: this.mistakeTypeFilter,
      });
      const neededBooks = new Set(mistakes.map(m => m.bookId).filter(Boolean));
      for (const bid of neededBooks) await this.loadBookItems(bid);

      const allLoaded = new Map();
      for (const items of this.bookCache.values()) {
        for (const it of items) allLoaded.set(it.id, it);
      }

      const poolItems = mistakes
        .map(m => ({ m, it: allLoaded.get(m.id) }))
        .filter(x => x.it)
        .slice(0, this.state.settings.batchSize || 8);

      if (!poolItems.length) {
        this.toast('当前没有待攻坚的错题，太棒了！');
        return;
      }
      steps = poolItems.map(({ m, it }) => {
        const refBook = this.bookCache.get(it.pack) || bookItems;
        const qMode = m.stage >= 3 && it.cloze ? 'context_cloze' : (it.quiz ? 'grammar_choice' : chosenMode);
        return {
          item: it,
          reason: m.stubborn ? `🔥 顽固错题 · E${m.stage}/6` : `⏰ 艾宾浩斯 · E${m.stage}/6`,
          isMistakeReview: true,
          question: buildQuestion(it, refBook, qMode, { recall: true }),
          retries: 0,
        };
      });
    } else {
      const unitList = units ? [...units] : [...this.selectedUnits];
      steps = buildMissionPool(this.state, bookItems, {
        units: unitList,
        entryTypes: [...this.selectedEntryTypes],
        batchSize: this.state.settings.batchSize || 8,
        includeMistakesFirst: true,
        mode: chosenMode,
      });
    }

    if (!steps.length) {
      this.toast('当前筛选范围暂无题目，请勾选至少一个单元或切换题型。');
      return;
    }

    this.battle = {
      title: onlyMistakes
        ? '🔥 错题清零攻坚战'
        : singleItem
          ? `🎯 单题复测 · ${singleItem.word}`
          : `${this.currentBookMeta().name} · ${[...(units || this.selectedUnits)].join(' / ') || '全册'}`,
      onlyMistakes,
      steps,
      index: 0,
      playerHp: 100,
      enemyHp: 100,
      combo: 0,
      maxCombo: 0,
      earnedXp: 0,
      earnedCoins: 0,
      correctCount: 0,
      wrongCount: 0,
      answered: false,
      lastCorrect: false,
      lastUserAnswer: '',
      lastEbbinghaus: null,
      assisted: false,
      hintRevealed: false,
      selectedChunks: [],
      finished: false,
      bookItems,
    };

    this.activeTab = 'battle';
    this.render();
    this.speakCurrentQuestion();
  }

  speakCurrentQuestion() {
    if (!this.battle || this.battle.finished) return;
    const step = this.battle.steps[this.battle.index];
    if (!step) return;
    const q = step.question;
    if ((q.mode === 'spelling' && !q.recall && q.speakSource) || (q.mode === 'choice_meaning' && q.speakSource)) {
      speakText(q.speakSource);
    }
  }

  async submitBattleAnswer(rawAnswer) {
    const b = this.battle;
    if (!b || b.answered || b.finished) return;
    const step = b.steps[b.index];
    const q = step.question;
    const isCorrect = checkAnswer(q, rawAnswer);

    b.answered = true;
    b.lastCorrect = isCorrect;
    b.lastUserAnswer = rawAnswer;

    const res = recordAttempt(this.state, step.item, {
      correct: isCorrect,
      assisted: b.assisted,
      mode: q.mode,
      isMistakeReview: step.isMistakeReview,
    });
    b.lastEbbinghaus = res.ebbinghausEvent;
    b.earnedXp += res.rewardXp;
    b.earnedCoins += res.rewardCoins;

    if (isCorrect) {
      b.correctCount++;
      b.combo++;
      if (b.combo > b.maxCombo) b.maxCombo = b.combo;
      if (b.combo > (this.state.stats.bestCombo || 0)) this.state.stats.bestCombo = b.combo;
      const dmg = Math.max(8, Math.ceil(100 / Math.max(1, b.steps.length)));
      b.enemyHp = Math.max(0, b.enemyHp - dmg);
      if (q.speakSource) speakText(q.speakSource);
    } else {
      b.wrongCount++;
      b.combo = 0;
      b.playerHp = Math.max(10, b.playerHp - 14);
      if ((step.retries || 0) < 3) {
        const refBook = this.bookCache.get(step.item.pack) || b.bookItems;
        const retryQ = buildQuestion(step.item, refBook, q.mode, { recall: true });
        const insertAt = Math.min(b.steps.length, b.index + 3);
        b.steps.splice(insertAt, 0, {
          item: step.item,
          reason: `🔁 本轮必过复测 (${(step.retries || 0) + 1}/3)`,
          isMistakeReview: true,
          question: retryQ,
          retries: (step.retries || 0) + 1,
        });
      }
    }

    await this.persistState();
    this.render();
  }

  nextBattleStep() {
    const b = this.battle;
    if (!b) return;
    stopSpeaking();
    if (b.index + 1 >= b.steps.length) {
      b.finished = true;
      b.enemyHp = 0;
      this.render();
      return;
    }
    b.index++;
    b.answered = false;
    b.lastCorrect = false;
    b.lastUserAnswer = '';
    b.lastEbbinghaus = null;
    b.assisted = false;
    b.hintRevealed = false;
    b.selectedChunks = [];
    this.render();
    this.speakCurrentQuestion();
    setTimeout(() => document.getElementById('battle-answer-input')?.focus(), 40);
  }

  // ==================== FEYNMAN 4-STEP LECTURE HALL ====================

  async openFeynmanModal(item, fromBattle = false) {
    const refBook = await this.loadBookItems(item.pack);
    const existing = this.state.feynmanNotes[item.id];
    const variantQ = buildQuestion(item, refBook, 'mixed', { forceVariant: true });
    this.feynmanModal = {
      item,
      fromBattle,
      cause: existing?.cause || 'collocation',
      explanation: existing?.explanation || '',
      ownSentence: existing?.ownSentence || '',
      variantQ,
      variantAnswered: false,
      variantPassed: false,
      variantSelected: '',
    };
    this.renderModal();
  }

  async finishFeynmanModal() {
    const fm = this.feynmanModal;
    if (!fm) return;
    if ((fm.explanation || '').trim().length < 4) {
      this.toast('请先用自己的大白话写下至少 4 个字的“小老师讲解”哦！');
      return;
    }
    if (!fm.variantPassed) {
      this.toast('请先通过第 4 步「小考官变式反问」验证，证明真的讲明白啦！');
      return;
    }
    const { rewardXp, rewardCoins } = saveFeynmanNote(this.state, fm.item, {
      cause: fm.cause,
      explanation: fm.explanation,
      ownSentence: fm.ownSentence,
      verified: true,
    });
    await this.persistState();
    this.feynmanModal = null;
    this.toast(`🧑‍🏫 费曼讲堂通关！+${rewardXp} XP，+${rewardCoins} 哈弗币，艾宾浩斯已推进至 E1！`);
    this.render();
  }

  // ==================== DAILY CHECK-IN & EXPORT/IMPORT ====================

  async doCheckIn() {
    const today = getTodayRecord(this.state);
    if (today.checkedIn) return;
    if (today.items.length < today.goal) {
      this.toast(`今天还差 ${today.goal - today.items.length} 个词条即可打卡，加油！`);
      return;
    }
    today.checkedIn = true;
    this.state.stats.xp += 30;
    this.state.stats.coins += 25;
    this.state.stats.level = computeLevel(this.state.stats.xp).level;
    await this.persistState();
    this.toast('🎉 今日打卡成功！+30 XP，+25 哈弗币！');
    this.render();
  }

  async downloadJson(data, filename) {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  async handleImportFile(file) {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const res = await this.storage.importBackup(parsed);
      this.toast(`✅ 成功导入 ${res.imported.length} 份学习档案，正在刷新...`);
      setTimeout(() => location.reload(), 900);
    } catch (err) {
      this.toast('❌ 导入失败：' + err.message);
    }
  }

  // ==================== RENDERING ====================

  render() {
    if (!this.activeProfile || !this.state || !this.catalog) return;
    this.renderTopbar();

    if (this.activeTab === 'godot') {
      this.rootEl.hidden = true;
      this.godotEl.hidden = false;
      window.dispatchEvent(new Event('resize'));
    } else {
      this.godotEl.hidden = true;
      this.rootEl.hidden = false;
      if (this.activeTab === 'hub') this.renderHub();
      else if (this.activeTab === 'battle') this.renderBattle();
      else if (this.activeTab === 'handbook') this.renderHandbook();
      else if (this.activeTab === 'mistakes') this.renderMistakes();
      else if (this.activeTab === 'parent') this.renderParent();
    }

    this.renderModal();
  }

  renderTopbar() {
    const activeMistakes = getSortedMistakes(this.state);
    const dueCount = activeMistakes.filter(m => !m.nextDueAt || new Date(m.nextDueAt).getTime() <= Date.now()).length;
    const lvl = computeLevel(this.state.stats.xp);

    this.topbarEl.innerHTML = `
      <div class="brand-pill">
        ⚔️ 刘晓艳行动 <small>江苏译林同步版</small>
      </div>
      <div class="nav-tabs">
        <button class="nav-btn ${this.activeTab === 'hub' ? 'active' : ''}" data-tab="hub">📚 同步学堂</button>
        <button class="nav-btn ${this.activeTab === 'battle' ? 'active' : ''}" data-tab="battle">🎯 深度学习战</button>
        <button class="nav-btn ${this.activeTab === 'handbook' ? 'active' : ''}" data-tab="handbook">📖 重点手册</button>
        <button class="nav-btn ${this.activeTab === 'mistakes' ? 'active' : ''}" data-tab="mistakes">
          🔥 错题攻坚 ${activeMistakes.length ? `<span class="badge-count">${dueCount || activeMistakes.length}</span>` : ''}
        </button>
        <button class="nav-btn ${this.activeTab === 'parent' ? 'active' : ''}" data-tab="parent">👨‍👩‍👧‍👦 家长学情</button>
        <button class="nav-btn ${this.activeTab === 'godot' ? 'active' : ''}" data-tab="godot">🎮 原版战场</button>
      </div>
      <div class="topbar-right">
        <span class="tag tag-green" title="当前学习等级与哈弗币">Lv.${lvl.level} · 💰${this.state.stats.coins || 0}</span>
        <button class="profile-chip" id="btn-switch-profile" title="切换初一/高一孩子身份，进度完全独立">
          <span class="storage-dot ${this.storage.serverOnline ? '' : 'offline'}"></span>
          <span>${esc(this.activeProfile.avatar)} ${esc(this.activeProfile.name)}</span>
          <span style="color:var(--green);font-size:11px">切换身份 ▾</span>
        </button>
      </div>
    `;

    this.topbarEl.querySelectorAll('[data-tab]').forEach(btn => {
      btn.onclick = async () => {
        const next = btn.dataset.tab;
        if (next === 'battle' && !this.battle) {
          await this.startUnitBattle();
          return;
        }
        if (next === 'parent') {
          this.parentReports = await this.storage.loadParentReports();
        }
        if (this.activeTab === 'godot' && next !== 'godot') {
          await this.storage.backupGodotStorageToDisk(this.activeProfile.id);
        }
        this.activeTab = next;
        this.render();
      };
    });

    document.getElementById('btn-switch-profile').onclick = async () => {
      const doc = await this.storage.listProfiles();
      this.profiles = doc.profiles;
      this.profileModal = { mode: 'switch' };
      this.renderModal();
    };
  }

  /**
   * 4-Zone Semantic Deep-Dive Knowledge Board (Replaces flat text rows!)
   * Zone 1 (Gold): Exam Spotlight
   * Zone 2 (Red):  Confusable Trap Alert
   * Zone 3 (2-Col): Highlighted Example Sentence + Collocation Pills / Word-Form Chain
   * Zone 4 (Blue): Grammar Note
   */
  renderKnowledgeCardHtml(item, opts = {}) {
    const hasRich = item.example || item.collocations?.length || item.wordForms?.length || item.confusables?.length || item.grammarNote || item.examTip;
    if (!hasRich) return '';
    const compact = !!opts.compact;

    return `
      <div class="k-board">
        ${item.examTip ? `
          <div class="k-spotlight">
            <div class="k-spotlight-title">🎯 江苏考情必抓重点</div>
            <div class="k-spotlight-body">${esc(item.examTip)}</div>
          </div>
        ` : ''}

        ${item.confusables?.length ? `
          <div class="k-trap">
            <div class="k-trap-title">⚠️ 易混陷阱 · 避坑警报</div>
            <div class="k-trap-body">${item.confusables.map(c => highlightPhraseGlue(c)).join('<br>')}</div>
          </div>
        ` : ''}

        ${!compact && (item.example || item.collocations?.length || item.wordForms?.length) ? `
          <div class="k-grid">
            ${item.example ? `
              <div class="k-box">
                <div class="k-box-label">
                  <span>📖 教材语境原句</span>
                  <button class="btn btn-sm btn-ghost" style="padding:2px 7px;font-size:11px" data-k-say="${esc(item.example)}">🔊 朗读</button>
                </div>
                <div class="k-example-en">${highlightExampleSentence(item.example, item)}</div>
                ${item.translation ? `<div class="k-example-cn">${esc(item.translation)}</div>` : ''}
              </div>
            ` : ''}

            ${(item.collocations?.length || item.wordForms?.length) ? `
              <div class="k-box">
                ${item.collocations?.length ? `
                  <div class="k-box-label"><span>🔗 高频固定搭配（金标=介词胶水）</span></div>
                  <div class="colloc-chips">
                    ${item.collocations.map(c => `<span class="colloc-chip">${highlightPhraseGlue(c)}</span>`).join('')}
                  </div>
                ` : ''}
                ${item.wordForms?.length ? `
                  <div class="k-box-label" style="margin-top:${item.collocations?.length ? '10px' : '0'}"><span>🧬 词形变化与派生</span></div>
                  <div class="form-chain">${item.wordForms.map(f => esc(f)).join(' &nbsp;｜&nbsp; ')}</div>
                ` : ''}
              </div>
            ` : ''}
          </div>
        ` : ''}

        ${!compact && item.grammarNote ? `
          <div class="k-grammar">
            <b>🧩 语法深层拆解：</b>${esc(item.grammarNote)}
          </div>
        ` : ''}
      </div>
    `;
  }

  bindKnowledgeSayButtons(container) {
    container.querySelectorAll('[data-k-say]').forEach(btn => {
      btn.onclick = e => {
        e.stopPropagation();
        speakText(btn.dataset.kSay, { forceTTS: true });
      };
    });
    container.querySelectorAll('[data-opt-say]').forEach(btn => {
      btn.onclick = e => {
        e.stopPropagation();
        speakText(btn.dataset.optSay);
      };
    });
  }

  renderHub() {
    const today = getTodayRecord(this.state);
    const streak = getStreakDays(this.state);
    const mistakes = getSortedMistakes(this.state);
    const dueMistakes = mistakes.filter(m => !m.nextDueAt || new Date(m.nextDueAt).getTime() <= Date.now());
    const stubbornCount = mistakes.filter(m => m.stubborn).length;
    const book = this.currentBookMeta();
    const bookItems = this.currentBookItems();
    const stageBooks = this.catalog.books.filter(b => b.stage === this.selectedStage);

    const unitStats = (book.units || []).map(u => {
      const rows = bookItems.filter(it => it.unit === u.unit);
      const seen = rows.filter(it => !!this.state.items[it.id]).length;
      const mastered = rows.filter(it => this.state.items[it.id]?.mastered).length;
      const errCount = rows.filter(it => this.state.mistakes[it.id] && !this.state.mistakes[it.id].mastered).length;
      const keyCount = rows.filter(it => classifyItemPriority(it, this.state).isKey).length;
      return { ...u, seen, mastered, errCount, keyCount, pct: rows.length ? Math.round((mastered / rows.length) * 100) : 0 };
    });

    const syncedUnit = this.state.currentUnits[book.id] || unitStats[0]?.unit || '';
    const syncedMeta = unitStats.find(u => u.unit === syncedUnit) || unitStats[0];
    const goalReady = today.items.length >= today.goal;
    const hasUrgentMistakes = dueMistakes.length > 0 || stubbornCount > 0;

    this.rootEl.innerHTML = `
      <!-- L1 Focus Hero: Single unmistakably dominant daily mission (Duolingo-inspired Active Focus) -->
      <section class="focus-hero ${hasUrgentMistakes ? 'urgent' : ''}">
        <div>
          <div class="hero-eyebrow ${hasUrgentMistakes ? 'red' : 'green'}">
            ${hasUrgentMistakes
              ? `🔥 今日最高优先 · 有 ${dueMistakes.length || stubbornCount} 道艾宾浩斯到期/顽固错题等待清零`
              : `🎯 今日校内主线 · ${esc(book.name)} · ${esc(syncedUnit)}`}
          </div>
          <h1 class="hero-title">
            ${hasUrgentMistakes
              ? '先把错题讲透练熟，再推进新课！'
              : `${esc(syncedUnit)} ${esc(syncedMeta?.title || '')}`}
          </h1>
          <p class="hero-desc">
            ${hasUrgentMistakes
              ? `艾宾浩斯遗忘曲线提醒：趁遗忘临界点前完成独立复测与费曼小老师讲解，消灭顽固错题享 <b>2 倍经验与哈弗币</b>！`
              : `本单元包含 <b>${syncedMeta?.keyCount || 0} 个必考重点</b>（短语 / 语法 / 易混辨析）与基础词汇，建议先看重点手册再一键开战。`}
          </p>
          <div class="hero-cta-row">
            ${hasUrgentMistakes
              ? `<button class="btn btn-glow-gold btn-lg" id="btn-hero-mistakes">🔥 立即清零到期错题 (${dueMistakes.length || mistakes.length})</button>
                 <button class="btn btn-primary" id="btn-hero-unit">⚔️ 继续同步单元 (${esc(syncedUnit)})</button>`
              : `<button class="btn btn-primary btn-lg" id="btn-hero-unit">⚔️ 开始今日同步行动</button>
                 <button class="btn btn-amber" id="btn-hero-handbook">⭐ 先看本单元必考重点</button>`}
            ${today.checkedIn
              ? '<span class="tag tag-green" style="padding:6px 12px;font-size:12px">今日已打卡 ✓</span>'
              : `<button class="btn btn-sm ${goalReady ? 'btn-primary' : 'btn-ghost'}" id="btn-checkin" ${goalReady ? '' : 'disabled'}>${goalReady ? '🎉 点击完成今日打卡 (+30XP)' : `距打卡还差 ${today.goal - today.items.length} 条`}</button>`}
          </div>
        </div>

        <div class="hero-metrics">
          <div class="mini-metric">
            <div class="mk">今日目标进度</div>
            <div class="mv green">${today.items.length} / ${today.goal}</div>
          </div>
          <div class="mini-metric">
            <div class="mk">连续打卡</div>
            <div class="mv">${streak} 天</div>
          </div>
          <div class="mini-metric">
            <div class="mk">艾宾浩斯待攻坚</div>
            <div class="mv ${mistakes.length ? 'red' : 'green'}">${mistakes.length} <small style="font-size:12px;color:var(--gold)">(🔥${stubbornCount})</small></div>
          </div>
          <div class="mini-metric">
            <div class="mk">费曼小老师笔记</div>
            <div class="mv gold">${Object.keys(this.state.feynmanNotes).length} 篇</div>
          </div>
        </div>
      </section>

      <!-- Step 1: Book Picker with clear featured vs skeleton contrast -->
      <div class="panel">
        <div class="panel-head">
          <div>
            <h2>1. 学段与教材分册</h2>
            <div style="font-size:12px;color:var(--muted);margin-top:2px">金边「一期精编」分册含全单元词/短语/句型/语法考点深度精讲</div>
          </div>
          <span class="tag tag-green">${esc(this.activeProfile.avatar)} ${esc(this.activeProfile.name)} · ${esc(this.activeProfile.gradeLabel)}</span>
        </div>
        <div class="stage-tabs">
          ${this.catalog.stages.map(st => `
            <button class="stage-tab ${this.selectedStage === st.id ? 'active' : ''}" data-stage="${st.id}">
              ${esc(st.name)}
            </button>
          `).join('')}
        </div>
        <div class="grid-3">
          ${stageBooks.map(b => {
            const isFeatured = b.status === 'curated' || b.status === 'complete';
            return `
              <div class="book-card ${b.id === book.id ? 'selected' : isFeatured ? 'featured' : 'dimmed'}" data-book="${b.id}">
                <div class="book-code">
                  <span>${esc(b.code)}</span>
                  <span class="tag ${b.status === 'curated' ? 'tag-amber' : b.status === 'complete' ? 'tag-blue' : ''}">${b.status === 'curated' ? '⭐ 一期精编' : esc(b.badge)}</span>
                </div>
                <div style="font-size:16px;font-weight:800;color:${isFeatured ? 'var(--text)' : 'var(--muted)'}">${esc(b.name)}</div>
                <div style="font-size:12px;color:var(--muted);line-height:1.45">${esc(b.description)}</div>
                <div style="font-size:12px;color:${isFeatured ? 'var(--green)' : 'var(--dim)'};margin-top:auto;padding-top:6px;font-weight:600">
                  ${b.count} 条内容 · ${b.units.length} 个单元${b.godotCompatible ? ' · 原版战场' : ''}
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </div>

      <!-- Step 2: Unit Sync with Duolingo Active-Node Glow -->
      <div class="panel">
        <div class="panel-head">
          <div>
            <h2>2. 同步校内单元（${esc(book.name)}）</h2>
            <div style="font-size:12px;color:var(--muted);margin-top:3px">
              亮绿发光卡片为「当前校内进度单元」，红顶线表示该单元存在未掌握错题
            </div>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
            <button class="btn btn-sm btn-ghost" id="btn-select-all-units">全选本册</button>
            <button class="btn btn-sm btn-ghost" id="btn-select-first-unit">仅选校内进度单元</button>
            ${book.godotCompatible ? '<button class="btn btn-amber btn-sm" id="btn-open-godot">🎮 进入原版 Godot 战场</button>' : ''}
          </div>
        </div>

        <div class="grid-4" style="margin-bottom:16px">
          ${unitStats.slice(0, 48).map(u => {
            const checked = this.selectedUnits.has(u.unit);
            const isSynced = syncedUnit === u.unit;
            return `
              <div class="unit-card ${isSynced ? 'synced-node' : checked ? 'current' : ''} ${u.errCount ? 'has-errors' : ''}">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:6px">
                  <label style="display:flex;align-items:center;gap:6px;cursor:pointer;font-weight:800;font-size:14px">
                    <input type="checkbox" class="unit-check" value="${esc(u.unit)}" ${checked ? 'checked' : ''}>
                    ${esc(u.unit)}
                  </label>
                  ${isSynced
                    ? '<span class="tag tag-green">📍 校内进度</span>'
                    : `<button class="btn btn-sm btn-ghost" style="padding:2px 6px;font-size:11px" data-sync-unit="${esc(u.unit)}">设为进度</button>`}
                </div>
                <div style="font-size:14px;color:${isSynced ? 'var(--green)' : 'var(--text)'};font-weight:700">${esc(u.title)}</div>
                <div style="display:flex;gap:5px;flex-wrap:wrap;font-size:11px">
                  ${u.keyCount ? `<span class="tag tag-amber">⭐ 重点 ${u.keyCount}</span>` : ''}
                  ${u.phrases ? `<span style="color:var(--muted)">短语 ${u.phrases}</span>` : ''}
                  ${u.grammar ? `<span style="color:var(--blue)">语法 ${u.grammar}</span>` : ''}
                  ${u.errCount ? `<span class="tag tag-red">错题 ${u.errCount}</span>` : ''}
                </div>
                <div class="progress-track"><div class="progress-fill" style="width:${u.pct}%"></div></div>
                <div style="display:flex;justify-content:space-between;font-size:11px;color:var(--dim)">
                  <span>已学 ${u.seen}/${u.total}</span>
                  <span>掌握 ${u.pct}%</span>
                </div>
              </div>
            `;
          }).join('')}
        </div>

        <div style="border-top:1px solid var(--border);padding-top:14px;display:flex;flex-wrap:wrap;gap:12px;align-items:center;justify-content:space-between">
          <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center">
            <label style="font-size:13px;color:var(--muted)">
              训练题型：
              <select class="field-select" id="sel-mode" style="width:auto;display:inline-block;margin-left:4px">
                ${Object.entries(MODE_LABELS).map(([k, v]) => `<option value="${k}" ${this.selectedMode === k ? 'selected' : ''}>${v}</option>`).join('')}
              </select>
            </label>
            <label style="font-size:13px;color:var(--muted)">
              每轮题量：
              <select class="field-select" id="sel-batch" style="width:auto;display:inline-block;margin-left:4px">
                ${[5, 8, 10, 15].map(n => `<option value="${n}" ${(this.state.settings.batchSize || 8) === n ? 'selected' : ''}>${n} 条</option>`).join('')}
              </select>
            </label>
            <div style="display:flex;gap:8px;align-items:center;font-size:12px;color:var(--muted)">
              内容聚焦：
              ${['word', 'phrase', 'pattern', 'grammar'].map(t => `
                <label style="cursor:pointer;display:inline-flex;align-items:center;gap:3px">
                  <input type="checkbox" class="type-filter" value="${t}" ${this.selectedEntryTypes.has(t) ? 'checked' : ''}>
                  ${ENTRY_TYPE_META[t].label}
                </label>
              `).join('')}
            </div>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button class="btn" id="btn-go-handbook">📖 先看本单元重点手册</button>
            <button class="btn btn-primary" id="btn-start-battle">⚔️ 启动深度学习行动</button>
          </div>
        </div>
      </div>
    `;

    // Events
    document.getElementById('btn-checkin')?.addEventListener('click', () => this.doCheckIn());
    document.getElementById('btn-hero-unit')?.addEventListener('click', () => this.startUnitBattle());
    document.getElementById('btn-hero-mistakes')?.addEventListener('click', () => this.startUnitBattle({ onlyMistakes: true }));
    document.getElementById('btn-hero-handbook')?.addEventListener('click', () => { this.handbookOnlyKey = true; this.activeTab = 'handbook'; this.render(); });
    document.getElementById('btn-go-handbook')?.addEventListener('click', () => { this.activeTab = 'handbook'; this.render(); });
    document.getElementById('btn-open-godot')?.addEventListener('click', () => { this.activeTab = 'godot'; this.render(); });
    document.getElementById('btn-start-battle')?.addEventListener('click', () => this.startUnitBattle());

    this.rootEl.querySelectorAll('[data-stage]').forEach(btn => {
      btn.onclick = () => { this.selectedStage = btn.dataset.stage; this.renderHub(); };
    });
    this.rootEl.querySelectorAll('[data-book]').forEach(card => {
      card.onclick = () => this.selectBook(card.dataset.book);
    });
    this.rootEl.querySelectorAll('.unit-check').forEach(cb => {
      cb.onchange = () => {
        if (cb.checked) this.selectedUnits.add(cb.value);
        else this.selectedUnits.delete(cb.value);
        this.renderHub();
      };
    });
    this.rootEl.querySelectorAll('[data-sync-unit]').forEach(btn => {
      btn.onclick = async () => {
        this.state.currentUnits[book.id] = btn.dataset.syncUnit;
        this.selectedUnits = new Set([btn.dataset.syncUnit]);
        await this.persistState();
        this.toast(`已将 ${btn.dataset.syncUnit} 设为校内当前同步进度`);
        this.renderHub();
      };
    });
    document.getElementById('btn-select-all-units').onclick = () => {
      this.selectedUnits = new Set(book.units.map(u => u.unit));
      this.renderHub();
    };
    document.getElementById('btn-select-first-unit').onclick = () => {
      const u = this.state.currentUnits[book.id] || book.units[0]?.unit;
      this.selectedUnits = new Set(u ? [u] : []);
      this.renderHub();
    };
    document.getElementById('sel-mode').onchange = async e => {
      this.selectedMode = e.target.value;
      this.state.settings.preferredMode = this.selectedMode;
      await this.persistState();
    };
    document.getElementById('sel-batch').onchange = async e => {
      this.state.settings.batchSize = Number(e.target.value);
      await this.persistState();
    };
    this.rootEl.querySelectorAll('.type-filter').forEach(cb => {
      cb.onchange = () => {
        if (cb.checked) this.selectedEntryTypes.add(cb.value);
        else this.selectedEntryTypes.delete(cb.value);
      };
    });
  }

  renderBattle() {
    const b = this.battle;
    if (!b) { this.activeTab = 'hub'; this.renderHub(); return; }

    if (b.finished) {
      const acc = b.correctCount + b.wrongCount ? Math.round((b.correctCount / (b.correctCount + b.wrongCount)) * 100) : 100;
      const pendingMistakes = getSortedMistakes(this.state);
      this.rootEl.innerHTML = `
        <div class="battle-shell">
          <div class="panel" style="text-align:center;padding:32px 22px">
            <div style="font-size:48px">🏆</div>
            <h2 style="margin:10px 0 6px;color:var(--green);font-size:24px">行动结算 · ${esc(b.title)}</h2>
            <p style="color:var(--muted)">本轮深度学习与艾宾浩斯/费曼数据已实时落盘保存。</p>
            <div class="stat-strip" style="margin:22px 0">
              <div class="stat-card"><div class="k">本轮正确率</div><div class="v">${acc}%</div></div>
              <div class="stat-card"><div class="k">最高连击</div><div class="v">${b.maxCombo} 连击</div></div>
              <div class="stat-card"><div class="k">获得经验</div><div class="v">+${b.earnedXp} XP</div></div>
              <div class="stat-card"><div class="k">获得哈弗币</div><div class="v warn">+${b.earnedCoins} 💰</div></div>
            </div>
            <div style="display:flex;justify-content:center;gap:10px;flex-wrap:wrap">
              <button class="btn" id="btn-back-hub">📚 返回同步学堂</button>
              ${pendingMistakes.length ? `<button class="btn btn-glow-gold" id="btn-go-mistakes">🔥 去错题攻坚中心 (${pendingMistakes.length})</button>` : ''}
              <button class="btn btn-primary" id="btn-next-round">⚔️ 再来一轮训练</button>
            </div>
          </div>
        </div>
      `;
      document.getElementById('btn-back-hub').onclick = () => { this.battle = null; this.activeTab = 'hub'; this.render(); };
      document.getElementById('btn-go-mistakes')?.addEventListener('click', () => { this.battle = null; this.activeTab = 'mistakes'; this.render(); });
      document.getElementById('btn-next-round').onclick = () => this.startUnitBattle({ onlyMistakes: b.onlyMistakes });
      return;
    }

    const step = b.steps[b.index];
    const q = step.question;
    const item = step.item;
    const typeMeta = ENTRY_TYPE_META[item.entryType] || ENTRY_TYPE_META.word;
    const prio = classifyItemPriority(item, this.state);
    const existingNote = this.state.feynmanNotes[item.id];
    const mistakeRec = this.state.mistakes[item.id];

    // Format prompt with semantic highlighting!
    let renderedPrompt = esc(q.prompt).replace(/\n/g, '<br>');
    let isEnglishHero = false;
    if (q.mode === 'context_cloze' || q.mode === 'grammar_choice') {
      renderedPrompt = formatClozePrompt(q.prompt, {
        answered: b.answered,
        isCorrect: b.lastCorrect,
        answer: q.answer,
      });
    } else if (q.mode === 'choice_meaning') {
      isEnglishHero = true;
      renderedPrompt = highlightPhraseGlue(q.prompt);
    }

    const renderInteraction = () => {
      if (q.mode === 'grammar_choice' || q.mode === 'choice_meaning') {
        return `
          <div class="choice-grid">
            ${q.options.map((opt, idx) => {
              let cls = 'choice-btn';
              if (b.answered) {
                if (checkAnswer(q, opt)) cls += ' correct';
                else if (b.lastUserAnswer === opt) cls += ' wrong';
              }
              return `<button class="${cls}" data-choice="${esc(opt)}" ${b.answered ? 'disabled' : ''}><b>${String.fromCharCode(65 + idx)}.</b> ${esc(opt)}</button>`;
            }).join('')}
          </div>
        `;
      }

      if (q.mode === 'context_cloze') {
        return `
          ${q.options ? `
            <div class="choice-grid">
              ${q.options.map((opt, idx) => {
                let cls = 'choice-btn';
                if (b.answered) {
                  if (checkAnswer(q, opt)) cls += ' correct';
                  else if (b.lastUserAnswer === opt) cls += ' wrong';
                }
                return `<button class="${cls}" data-choice="${esc(opt)}" ${b.answered ? 'disabled' : ''}><b>${String.fromCharCode(65 + idx)}.</b> ${esc(opt)}</button>`;
              }).join('')}
            </div>
          ` : ''}
          <div class="input-row">
            <input id="battle-answer-input" class="answer-input" placeholder="也可直接手打填入空格答案，按 Enter 提交..." value="${esc(b.answered ? b.lastUserAnswer : '')}" ${b.answered ? 'disabled' : ''} autocomplete="off" spellcheck="false">
            <button class="btn btn-primary" id="btn-submit-text" ${b.answered ? 'disabled' : ''}>开火提交 (Enter)</button>
          </div>
        `;
      }

      if (q.mode === 'pattern_build') {
        const built = b.selectedChunks.map(c => c.text).join(' ');
        const usedIds = new Set(b.selectedChunks.map(c => c.id));
        return `
          <div style="font-size:12px;color:var(--muted);margin-top:12px">点击下方词块按正确语序拼出句型（点击已选词块可撤回）：</div>
          <div class="chunk-zone" id="chunk-selected">
            ${b.selectedChunks.length
              ? b.selectedChunks.map((c, idx) => `<button class="chunk-pill" data-unpick="${idx}" ${b.answered ? 'disabled' : ''}>${esc(c.text)}</button>`).join('')
              : '<span style="color:var(--dim);font-size:13px;align-self:center">请点选下方英文词块组成完整句子...</span>'}
          </div>
          <div class="chunk-zone" style="border-style:solid;background:var(--bg-card)">
            ${q.tokens.map(tok => `
              <button class="chunk-pill ${usedIds.has(tok.id) ? 'used' : ''}" data-pick="${esc(tok.id)}" ${usedIds.has(tok.id) || b.answered ? 'disabled' : ''}>${esc(tok.text)}</button>
            `).join('')}
          </div>
          <div class="input-row">
            <button class="btn btn-ghost" id="btn-clear-chunks" ${b.answered ? 'disabled' : ''}>清空重排</button>
            <button class="btn btn-primary" id="btn-submit-chunks" ${b.answered || !built ? 'disabled' : ''}>开火验证句型</button>
          </div>
        `;
      }

      // Spelling mode
      const hintMask = q.targetWord
        .split(' ')
        .map(w => w.length <= 2 ? w : w[0] + '_'.repeat(w.length - 2) + w[w.length - 1])
        .join(' ');
      return `
        ${!q.recall
          ? `<div class="learn-target-banner">
               <div>
                 <div style="font-size:11px;color:var(--muted);margin-bottom:3px">先看清结构与介词胶水，再跟写一遍：</div>
                 <div class="learn-target-word">${highlightPhraseGlue(q.targetWord)}</div>
               </div>
               <span class="tag tag-amber">本轮稍后将遮挡英文独立回忆</span>
             </div>`
          : `<div style="margin-top:12px;display:flex;align-items:center;gap:10px;flex-wrap:wrap">
               <span class="tag tag-amber">🧠 独立回忆阶段（已遮挡英文）</span>
               ${b.hintRevealed
                 ? `<span style="font-family:ui-monospace,monospace;color:var(--gold);font-size:16px;font-weight:800">提示：${esc(hintMask)}</span>`
                 : `<button class="btn btn-sm btn-ghost" id="btn-reveal-hint" ${b.answered ? 'disabled' : ''}>💡 首尾字母提示</button>`}
             </div>`}
        <div class="input-row">
          <input id="battle-answer-input" class="answer-input" placeholder="输入英文单词或短语，按 Enter 开火..." value="${esc(b.answered ? b.lastUserAnswer : '')}" ${b.answered ? 'disabled' : ''} autocomplete="off" spellcheck="false">
          <button class="btn btn-primary btn-lg" id="btn-submit-text" ${b.answered ? 'disabled' : ''}>开火 (Enter)</button>
        </div>
      `;
    };

    const flashCls = b.answered ? (b.lastCorrect ? 'flash-ok' : 'flash-bad') : '';

    this.rootEl.innerHTML = `
      <div class="battle-shell">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;flex-wrap:wrap;gap:8px">
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
            <b style="font-size:14px">${esc(b.title)}</b>
            <span class="tag">进度 ${b.index + 1} / ${b.steps.length}</span>
            <span class="tag ${step.isMistakeReview ? 'tag-red' : 'tag-green'}">${esc(step.reason)}</span>
          </div>
          <button class="btn btn-sm btn-ghost" id="btn-exit-battle">返回学堂</button>
        </div>

        <div class="battle-hud">
          <div>
            <div style="font-size:12px;display:flex;justify-content:space-between">
              <span>${esc(this.activeProfile.avatar)} ${esc(this.activeProfile.name)}</span>
              <span style="color:var(--green);font-weight:700">连击 ×${b.combo}</span>
            </div>
            <div class="hp-bar"><div class="hp-fill-player" style="width:${b.playerHp}%"></div></div>
          </div>
          <div style="text-align:center;font-size:12px;color:var(--gold);font-weight:800">
            +${b.earnedXp} XP · +${b.earnedCoins} 💰
          </div>
          <div>
            <div style="font-size:12px;display:flex;justify-content:space-between">
              <span>👾 考点守卫</span>
              <span style="color:var(--trap)">HP ${b.enemyHp}%</span>
            </div>
            <div class="hp-bar"><div class="hp-fill-enemy" style="width:${b.enemyHp}%"></div></div>
          </div>
        </div>

        <div class="question-box ${flashCls}">
          <div class="q-meta-bar">
            <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">
              ${prio.isKey ? `<span class="tag ${prio.tier === 'stubborn' ? 'tag-red' : prio.tier === 'grammar' ? 'tag-blue' : 'tag-amber'}">${prio.label}</span>` : `<span class="tag ${typeMeta.cls}">${typeMeta.label}</span>`}
              <span class="tag">${esc(q.modeLabel)}</span>
              <span style="font-size:12px;color:var(--dim)">${esc(item.unit)}</span>
              ${mistakeRec && !mistakeRec.mastered ? `<span class="tag tag-red">艾宾浩斯 E${mistakeRec.stage}/6</span>` : ''}
            </div>
            <div style="display:flex;gap:6px">
              ${q.speakSource ? `<button class="btn btn-sm" id="btn-speak-q">🔊 听读音</button>` : ''}
              ${item.example ? `<button class="btn btn-sm btn-ghost" id="btn-speak-ex">🔊 读例句</button>` : ''}
            </div>
          </div>

          <div class="q-stage-area">
            <div class="q-word ${isEnglishHero ? 'english-hero' : ''}">${renderedPrompt}</div>
            ${q.phonetic ? `<span class="q-phonetic">${esc(q.phonetic)}</span>` : ''}
            ${q.subPrompt ? `<div class="q-sub">${q.mode === 'choice_meaning' && item.example ? `语境：${highlightExampleSentence(item.example, item)}` : esc(q.subPrompt)}</div>` : ''}
          </div>

          ${existingNote ? `
            <div class="feynman-quote">
              <div class="fq-head">🧑‍🏫 你之前写下的费曼小老师笔记</div>
              <div>${esc(existingNote.explanation)}</div>
              ${existingNote.ownSentence ? `<div style="color:var(--muted);font-size:12px;margin-top:3px">自造例句：${esc(existingNote.ownSentence)}</div>` : ''}
            </div>
          ` : ''}

          ${renderInteraction()}

          ${b.answered ? `
            <div style="margin-top:18px;padding:14px 16px;border-radius:12px;border:1px solid ${b.lastCorrect ? 'var(--green)' : 'var(--trap)'};background:${b.lastCorrect ? 'rgba(125,255,170,0.09)' : 'rgba(255,107,122,0.1)'}">
              <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
                <div style="font-size:16px;font-weight:900;color:${b.lastCorrect ? 'var(--green)' : '#ff9aa4'}">
                  ${b.lastCorrect ? '✅ 命中目标！回答正确' : `❌ 未命中！正确答案：${highlightPhraseGlue(q.answer)}`}
                </div>
                ${b.lastEbbinghaus ? `<span class="tag tag-amber">📈 ${esc(b.lastEbbinghaus.message)}</span>` : ''}
              </div>
              ${q.explanation ? `<div style="font-size:14px;margin-top:8px;line-height:1.6;color:var(--text)"><b>解析：</b>${esc(q.explanation)}</div>` : ''}
              ${!b.lastCorrect && q.options?.length ? this.renderOptionBreakdownHtml(q, b.lastUserAnswer) : ''}
              <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:14px;align-items:center">
                ${!b.lastCorrect
                  ? `<button class="btn btn-glow-gold" id="btn-open-feynman">🧑‍🏫 立刻进入费曼小老师讲堂（讲透 +20XP）</button>`
                  : `<button class="btn btn-sm btn-ghost" id="btn-open-feynman">🧑‍🏫 记一条费曼笔记</button>`}
                <button class="btn btn-primary" id="btn-next-q">${b.index + 1 >= b.steps.length ? '查看行动结算 →' : '下一题 (Enter) →'}</button>
              </div>
            </div>
            ${this.renderKnowledgeCardHtml(item)}
          ` : ''}
        </div>
      </div>
    `;

    this.bindKnowledgeSayButtons(this.rootEl);
    document.getElementById('btn-exit-battle').onclick = () => { stopSpeaking(); this.activeTab = 'hub'; this.render(); };
    document.getElementById('btn-speak-q')?.addEventListener('click', () => speakText(q.speakSource));
    document.getElementById('btn-speak-ex')?.addEventListener('click', () => speakText(item.example, { forceTTS: true }));
    document.getElementById('btn-reveal-hint')?.addEventListener('click', () => { b.hintRevealed = true; b.assisted = true; this.renderBattle(); });

    this.rootEl.querySelectorAll('[data-choice]').forEach(btn => {
      btn.onclick = () => this.submitBattleAnswer(btn.dataset.choice);
    });

    const inputEl = document.getElementById('battle-answer-input');
    const submitText = () => {
      const val = inputEl?.value?.trim();
      if (!val) return;
      this.submitBattleAnswer(val);
    };
    document.getElementById('btn-submit-text')?.addEventListener('click', submitText);
    inputEl?.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); submitText(); }
    });
    if (inputEl && !b.answered) inputEl.focus();

    this.rootEl.querySelectorAll('[data-pick]').forEach(btn => {
      btn.onclick = () => {
        const tok = q.tokens.find(t => t.id === btn.dataset.pick);
        if (tok) { b.selectedChunks.push(tok); this.renderBattle(); }
      };
    });
    this.rootEl.querySelectorAll('[data-unpick]').forEach(btn => {
      btn.onclick = () => {
        b.selectedChunks.splice(Number(btn.dataset.unpick), 1);
        this.renderBattle();
      };
    });
    document.getElementById('btn-clear-chunks')?.addEventListener('click', () => { b.selectedChunks = []; this.renderBattle(); });
    document.getElementById('btn-submit-chunks')?.addEventListener('click', () => {
      this.submitBattleAnswer(b.selectedChunks.map(c => c.text).join(' '));
    });

    document.getElementById('btn-open-feynman')?.addEventListener('click', () => this.openFeynmanModal(item, true));
    document.getElementById('btn-next-q')?.addEventListener('click', () => this.nextBattleStep());

    if (b.answered && !this.feynmanModal) {
      const onKey = e => {
        if (e.key === 'Enter' && !this.feynmanModal && this.activeTab === 'battle' && this.battle?.answered) {
          window.removeEventListener('keydown', onKey);
          this.nextBattleStep();
        }
      };
      window.addEventListener('keydown', onKey, { once: true });
    }
  }

  renderHandbook() {
    const book = this.currentBookMeta();
    const items = this.currentBookItems();
    const kw = this.handbookSearch.trim().toLowerCase();

    const scoped = items.filter(it => {
      if (this.selectedUnits.size && !this.selectedUnits.has(it.unit)) return false;
      if (this.handbookType !== 'all' && it.entryType !== this.handbookType) return false;
      if (this.handbookOnlyKey && !classifyItemPriority(it, this.state).isKey) return false;
      if (kw && !(`${it.word} ${it.meaning} ${it.example} ${it.grammarNote} ${it.examTip}`.toLowerCase().includes(kw))) return false;
      return true;
    });

    // Sort key exam items first so kids see high-value points before ordinary entries!
    const weight = it => {
      const t = classifyItemPriority(it, this.state).tier;
      return t === 'stubborn' ? 0 : t === 'grammar' ? 1 : t === 'key' ? 2 : 3;
    };
    const filtered = [...scoped].sort((a, b) => weight(a) - weight(b)).slice(0, 120);
    const keyTotal = scoped.filter(it => classifyItemPriority(it, this.state).isKey).length;

    this.rootEl.innerHTML = `
      <div class="panel">
        <div class="panel-head">
          <div>
            <h2>📖 单元重点手册 · ${esc(book.name)}</h2>
            <div style="font-size:12px;color:var(--muted);margin-top:3px">
              已按重要度自动分层：<span style="color:var(--trap)">红边=顽固错题</span> · <span style="color:var(--blue)">蓝边=必考语法</span> · <span style="color:var(--gold)">金边=必背短语/易混考点</span> · 普通词折叠精讲减少干扰
            </div>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button class="btn btn-sm ${this.handbookOnlyKey ? 'btn-amber' : 'btn-ghost'}" id="btn-hb-only-key">
              ✨ ${this.handbookOnlyKey ? '已开启：只看必考重点' : `只看必考重点 (${keyTotal})`}
            </button>
            <button class="btn btn-primary btn-sm" id="btn-hb-practice">⚔️ 开练当前单元</button>
          </div>
        </div>

        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:16px">
          <input class="field-input" id="hb-search" style="max-width:280px" placeholder="搜索单词、短语、语法或易混点..." value="${esc(this.handbookSearch)}">
          ${[['all', '全部'], ['phrase', '⭐ 重点短语'], ['grammar', '📘 语法考点'], ['pattern', '💜 核心句型'], ['word', '基础词汇']].map(([k, v]) => `
            <button class="btn btn-sm ${this.handbookType === k ? 'btn-primary' : 'btn-ghost'}" data-hb-type="${k}">${v}</button>
          `).join('')}
        </div>

        ${filtered.length ? `
          <div style="display:flex;flex-direction:column;gap:12px">
            ${filtered.map(it => {
              const prio = classifyItemPriority(it, this.state);
              const note = this.state.feynmanNotes[it.id];
              return `
                <div class="hb-card ${prio.cardCls}">
                  <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;flex-wrap:wrap">
                    <div>
                      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                        <span class="stars" title="重要度星级">${prio.stars}</span>
                        <span class="tag ${prio.tier === 'stubborn' ? 'tag-red' : prio.tier === 'grammar' ? 'tag-blue' : prio.isKey ? 'tag-amber' : ''}">${prio.label}</span>
                        <span style="font-size:11px;color:var(--dim)">${esc(it.unit)}</span>
                      </div>
                      <div style="margin-top:6px;display:flex;align-items:baseline;gap:8px;flex-wrap:wrap">
                        <b style="font-size:${prio.isKey ? '22px' : '18px'};color:${prio.isKey ? 'var(--green)' : 'var(--text)'}">${highlightPhraseGlue(it.word)}</b>
                        ${it.phonetic ? `<span class="q-phonetic">${esc(it.phonetic)}</span>` : ''}
                      </div>
                      <div style="font-size:${prio.isKey ? '15px' : '13.5px'};color:var(--text-soft);margin-top:4px;font-weight:${prio.isKey ? '600' : '400'}">${esc(it.meaning)}</div>
                    </div>
                    <div style="display:flex;gap:6px;flex-wrap:wrap">
                      <button class="btn btn-sm" data-say="${esc(it.word)}">🔊 读音</button>
                      <button class="btn btn-sm btn-ghost" data-feynman-id="${esc(it.id)}">🧑‍🏫 ${note ? '看/改费曼' : '写费曼'}</button>
                      <button class="btn btn-amber btn-sm" data-drill-id="${esc(it.id)}">🎯 单题测验</button>
                    </div>
                  </div>

                  ${prio.isKey
                    ? this.renderKnowledgeCardHtml(it)
                    : `<details>
                         <summary>展开例句、词形与精讲详情 ▾</summary>
                         ${this.renderKnowledgeCardHtml(it)}
                       </details>`}

                  ${note ? `
                    <div class="feynman-quote">
                      <div class="fq-head">🧑‍🏫 我的费曼小老师笔记</div>
                      <div>${esc(note.explanation)}</div>
                    </div>
                  ` : ''}
                </div>
              `;
            }).join('')}
          </div>
        ` : '<p style="color:var(--muted)">当前筛选条件下没有词条，可以调整单元勾选或取消“只看必考重点”。</p>'}
      </div>
    `;

    this.bindKnowledgeSayButtons(this.rootEl);
    document.getElementById('btn-hb-practice').onclick = () => this.startUnitBattle();
    document.getElementById('btn-hb-only-key').onclick = () => { this.handbookOnlyKey = !this.handbookOnlyKey; this.renderHandbook(); };
    const searchEl = document.getElementById('hb-search');
    searchEl.oninput = () => { this.handbookSearch = searchEl.value; this.renderHandbook(); };
    this.rootEl.querySelectorAll('[data-hb-type]').forEach(btn => {
      btn.onclick = () => { this.handbookType = btn.dataset.hbType; this.renderHandbook(); };
    });
    this.rootEl.querySelectorAll('[data-say]').forEach(btn => {
      btn.onclick = () => speakText(btn.dataset.say);
    });
    this.rootEl.querySelectorAll('[data-feynman-id]').forEach(btn => {
      btn.onclick = () => {
        const it = items.find(x => x.id === btn.dataset.feynmanId);
        if (it) this.openFeynmanModal(it, false);
      };
    });
    this.rootEl.querySelectorAll('[data-drill-id]').forEach(btn => {
      btn.onclick = () => {
        const it = items.find(x => x.id === btn.dataset.drillId);
        if (it) this.startUnitBattle({ singleItem: it });
      };
    });
  }

  renderMistakeCardHtml(m, nowMs) {
    const note = this.state.feynmanNotes[m.id];
    const tm = ENTRY_TYPE_META[m.entryType] || ENTRY_TYPE_META.word;
    const isDue = !m.mastered && (!m.nextDueAt || new Date(m.nextDueAt).getTime() <= nowMs);
    const cardCls = m.mastered ? 'hb-card hb-card-normal' : m.stubborn ? 'hb-card hb-card-stubborn' : 'hb-card hb-card-key';

    return `
      <div class="${cardCls}" style="${m.mastered ? 'opacity:0.75' : ''}">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px">
          <div>
            <span class="tag ${tm.cls}">${tm.label}</span>
            <span class="tag">${esc(m.unit)}</span>
            ${m.stubborn && !m.mastered ? '<span class="tag tag-red">🔥 顽固必攻</span>' : ''}
            ${m.mastered ? '<span class="tag tag-green">✅ E6 彻底掌握</span>' : isDue ? '<span class="tag tag-amber">⏰ 已到期</span>' : ''}
            <div style="font-size:21px;font-weight:900;color:var(--text);margin-top:6px">${highlightPhraseGlue(m.word)}</div>
            <div style="font-size:13.5px;color:var(--text-soft)">${esc(m.meaning)}</div>
          </div>
          <div style="text-align:right;font-size:11px;color:var(--muted)">
            <b style="color:${m.stubborn ? 'var(--trap)' : 'var(--gold)'}">错 ${m.wrongCount} 次</b><br>
            ${m.mastered ? '已移出攻坚池' : formatCountdown(m.nextDueAt, nowMs)}
          </div>
        </div>

        <div class="ebb-track" title="艾宾浩斯 6 节点遗忘曲线进度">
          ${EBBINGHAUS_STAGES.map(st => {
            const done = m.mastered || (m.stage || 0) >= st.stage;
            const next = !m.mastered && (m.stage || 0) + 1 === st.stage;
            return `<span class="ebb-dot ${done ? 'done' : next ? 'next' : ''}">${st.key} ${st.label}</span>`;
          }).join('')}
        </div>

        ${note ? `
          <div class="feynman-quote">
            <div class="fq-head">🧑‍🏫 孩子自己的费曼小老师笔记</div>
            <div>${esc(note.explanation)}</div>
            ${note.ownSentence ? `<div style="color:var(--muted);font-size:12px;margin-top:2px">造句：${esc(note.ownSentence)}</div>` : ''}
          </div>
        ` : `<div style="margin-top:8px;padding:7px 10px;border-radius:8px;background:var(--gold-bg);border:1px dashed var(--gold-border);font-size:12px;color:var(--gold)">⚠️ 还未完成费曼“小老师讲堂”，先用自己的话讲明白再复测！</div>`}

        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">
          <button class="btn btn-sm btn-ghost" data-m-say="${esc(m.word)}">🔊 读音</button>
          <button class="btn ${!note && !m.mastered ? 'btn-glow-gold' : 'btn-amber'} btn-sm" data-m-feynman="${esc(m.id)}" data-m-book="${esc(m.bookId)}">🧑‍🏫 ${note ? '完善费曼笔记' : '开启费曼讲堂'}</button>
          ${!m.mastered ? `<button class="btn btn-primary btn-sm" data-m-drill="${esc(m.id)}" data-m-book="${esc(m.bookId)}">⚔️ 立即复测推进</button>` : ''}
        </div>
      </div>
    `;
  }

  renderMistakes() {
    const allActive = getSortedMistakes(this.state);
    const allIncludingMastered = getSortedMistakes(this.state, { includeMastered: true });
    const masteredList = allIncludingMastered.filter(m => m.mastered);
    const nowMs = Date.now();
    const dueList = allActive.filter(m => !m.nextDueAt || new Date(m.nextDueAt).getTime() <= nowMs);
    const stubbornList = allActive.filter(m => m.stubborn);
    const noFeynmanList = allActive.filter(m => !m.feynmanVerified);

    let list = this.mistakeFilter === 'mastered' ? masteredList : allActive;
    if (this.mistakeFilter === 'due') list = dueList;
    else if (this.mistakeFilter === 'stubborn') list = stubbornList;
    else if (this.mistakeFilter === 'no_feynman') list = noFeynmanList;
    if (this.mistakeTypeFilter !== 'all') {
      list = list.filter(m => m.entryType === this.mistakeTypeFilter);
    }

    const showSplit = this.mistakeFilter === 'all' && stubbornList.length > 0;
    const topStubborn = showSplit ? list.filter(m => m.stubborn) : [];
    const normalList = showSplit ? list.filter(m => !m.stubborn) : list;

    this.rootEl.innerHTML = `
      <div class="stat-strip">
        <div class="stat-card"><div class="k">待彻底掌握错题</div><div class="v danger">${allActive.length}</div></div>
        <div class="stat-card"><div class="k">⏰ 艾宾浩斯已到期</div><div class="v warn">${dueList.length}</div></div>
        <div class="stat-card"><div class="k">🔥 顽固错题红警</div><div class="v danger">${stubbornList.length}</div></div>
        <div class="stat-card"><div class="k">🧑‍🏫 费曼讲堂笔记</div><div class="v">${Object.keys(this.state.feynmanNotes).length}</div></div>
        <div class="stat-card"><div class="k">✅ 已通过 E6 彻底掌握</div><div class="v">${masteredList.length}</div></div>
      </div>

      <div class="panel">
        <div class="panel-head">
          <div>
            <h2>🔥 错题攻坚中心（费曼学习法 + 艾宾浩斯 6 节点曲线）</h2>
            <div style="font-size:12px;color:var(--muted);margin-top:4px">
              每道错题必须完成<b>费曼小老师讲堂</b>并连续通过 <b>E1(5分) → E2(30分) → E3(1天) → E4(2天) → E5(4天) → E6(7天)</b>，才算真正掌握！
            </div>
          </div>
          <button class="btn ${allActive.length ? 'btn-glow-gold' : 'btn-primary'}" id="btn-clear-mistakes" ${allActive.length ? '' : 'disabled'}>🔥 启动错题清零行动（2x 奖励）</button>
        </div>

        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:16px">
          ${[
            ['all', `待攻坚 (${allActive.length})`],
            ['due', `⏰ 已到期 (${dueList.length})`],
            ['stubborn', `🔥 顽固错题 (${stubbornList.length})`],
            ['no_feynman', `🧑‍🏫 待做费曼讲堂 (${noFeynmanList.length})`],
            ['mastered', `✅ 已彻底掌握 (${masteredList.length})`],
          ].map(([k, v]) => `<button class="btn btn-sm ${this.mistakeFilter === k ? 'btn-primary' : 'btn-ghost'}" data-mf="${k}">${v}</button>`).join('')}
          <select class="field-select" id="sel-mtype" style="width:auto;margin-left:auto">
            <option value="all" ${this.mistakeTypeFilter === 'all' ? 'selected' : ''}>全部题型</option>
            <option value="word" ${this.mistakeTypeFilter === 'word' ? 'selected' : ''}>仅错词</option>
            <option value="phrase" ${this.mistakeTypeFilter === 'phrase' ? 'selected' : ''}>仅错短语</option>
            <option value="pattern" ${this.mistakeTypeFilter === 'pattern' ? 'selected' : ''}>仅错句型</option>
            <option value="grammar" ${this.mistakeTypeFilter === 'grammar' ? 'selected' : ''}>仅错语法</option>
          </select>
        </div>

        ${topStubborn.length ? `
          <div class="stubborn-zone">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px">
              <b style="color:#ff9aa4;font-size:15px">🚨 顽固错题红警专区（反复出错，优先消灭！）</b>
              <span class="tag tag-red">双倍经验与哈弗币</span>
            </div>
            <div class="grid-2">
              ${topStubborn.map(m => this.renderMistakeCardHtml(m, nowMs)).join('')}
            </div>
          </div>
        ` : ''}

        ${normalList.length ? `
          <div class="grid-2">
            ${normalList.map(m => this.renderMistakeCardHtml(m, nowMs)).join('')}
          </div>
        ` : !topStubborn.length ? `<div style="padding:32px;text-align:center;color:var(--muted)">🎉 当前分类暂无错题！去同步学堂挑战新单元吧。</div>` : ''}
      </div>
    `;

    document.getElementById('btn-clear-mistakes')?.addEventListener('click', () => this.startUnitBattle({ onlyMistakes: true }));
    this.rootEl.querySelectorAll('[data-mf]').forEach(btn => {
      btn.onclick = () => { this.mistakeFilter = btn.dataset.mf; this.renderMistakes(); };
    });
    document.getElementById('sel-mtype').onchange = e => { this.mistakeTypeFilter = e.target.value; this.renderMistakes(); };
    this.rootEl.querySelectorAll('[data-m-say]').forEach(btn => {
      btn.onclick = () => speakText(btn.dataset.mSay);
    });
    this.rootEl.querySelectorAll('[data-m-feynman]').forEach(btn => {
      btn.onclick = async () => {
        const rows = await this.loadBookItems(btn.dataset.mBook);
        const it = rows.find(x => x.id === btn.dataset.mFeynman);
        if (it) this.openFeynmanModal(it, false);
      };
    });
    this.rootEl.querySelectorAll('[data-m-drill]').forEach(btn => {
      btn.onclick = async () => {
        const rows = await this.loadBookItems(btn.dataset.mBook);
        const it = rows.find(x => x.id === btn.dataset.mDrill);
        if (it) this.startUnitBattle({ singleItem: it, bookId: btn.dataset.mBook });
      };
    });
  }

  renderParent() {
    const reports = this.parentReports.length ? this.parentReports : [{ profile: this.activeProfile, state: this.state }];
    const targetReport = reports.find(r => r.profile.id === this.printTargetProfileId) || reports[0];
    const targetMistakes = getSortedMistakes(targetReport.state || {});

    this.rootEl.innerHTML = `
      <div class="panel no-print">
        <div class="panel-head">
          <div>
            <h2>👨‍👩‍👧‍👦 家长学情总览（双孩独立进度对比）</h2>
            <div style="font-size:12px;color:var(--muted);margin-top:4px">
              实时同步本机 <code>local_data/profiles/</code> 存档 · 查看孩子亲手写的费曼笔记、导出全家备份与打印纸面默写单
            </div>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button class="btn btn-sm" id="btn-export-family">📦 导出全家备份</button>
            <label class="btn btn-sm" style="cursor:pointer">📥 导入恢复备份<input type="file" id="inp-import-json" accept="application/json" hidden></label>
          </div>
        </div>

        <div class="grid-2">
          ${reports.map(({ profile, state }) => {
            const st = ensureStateShape(state, profile);
            const today = getTodayRecord(st);
            const streak = getStreakDays(st);
            const activeM = getSortedMistakes(st);
            const stubbornM = activeM.filter(m => m.stubborn);
            const notes = Object.values(st.feynmanNotes || {}).slice(-5).reverse();
            const bookName = this.catalog.books.find(b => b.id === st.selectedBookId)?.name || st.selectedBookId;
            return `
              <div class="hb-card ${stubbornM.length ? 'hb-card-stubborn' : 'hb-card-key'}" style="padding:18px">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
                  <div style="font-size:19px;font-weight:900">${esc(profile.avatar)} ${esc(profile.name)}</div>
                  <span class="tag tag-green">${esc(profile.gradeLabel)}</span>
                </div>
                <div style="font-size:12px;color:var(--muted);margin-top:4px">当前教材：<b>${esc(bookName)}</b> · 校内同步：${esc(st.currentUnits[st.selectedBookId] || 'Unit 1')}</div>
                <div class="stat-strip" style="margin:12px 0">
                  <div class="stat-card"><div class="k">今日完成</div><div class="v">${today.items.length}/${today.goal}</div></div>
                  <div class="stat-card"><div class="k">连续打卡</div><div class="v">${streak} 天</div></div>
                  <div class="stat-card"><div class="k">待攻坚 / 顽固</div><div class="v ${activeM.length ? 'danger' : ''}">${activeM.length} / ${stubbornM.length}</div></div>
                </div>

                <div style="font-size:13px;font-weight:800;color:var(--purple);margin-top:6px">🧑‍🏫 孩子最近写的费曼讲解 (${Object.keys(st.feynmanNotes || {}).length} 篇)</div>
                ${notes.length ? notes.map(n => `
                  <div class="feynman-quote" style="margin-top:6px;padding:8px 10px">
                    <b style="color:var(--green)">${esc(n.word)}</b>（${esc(n.unit)}）：${esc(n.explanation)}
                  </div>
                `).join('') : '<div style="font-size:12px;color:var(--dim);margin-top:4px">暂无费曼笔记，鼓励孩子答错时用自己的话讲一遍！</div>'}

                <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px">
                  <button class="btn btn-amber btn-sm" data-print-pid="${esc(profile.id)}">🖨️ 打印错题默写单 (A4)</button>
                  <button class="btn btn-sm btn-ghost" data-export-pid="${esc(profile.id)}">💾 导出个人备份</button>
                  ${profile.id !== this.activeProfile.id ? `<button class="btn btn-primary btn-sm" data-enter-pid="${esc(profile.id)}">切换至该生</button>` : ''}
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </div>

      <div class="print-only print-sheet">
        <h2>${esc(targetReport.profile.name)}（${esc(targetReport.profile.gradeLabel)}）—— 错题与核心考点默写单</h2>
        <p>生成日期：${localDayKey()} ｜ 艾宾浩斯待掌握错题共 ${targetMistakes.length} 条</p>
        <table>
          <thead>
            <tr><th style="width:8%">序号</th><th style="width:14%">单元</th><th style="width:36%">中文释义 / 考点提示</th><th style="width:30%">手写英文默写</th><th style="width:12%">核对</th></tr>
          </thead>
          <tbody>
            ${targetMistakes.length
              ? targetMistakes.map((m, idx) => `
                  <tr>
                    <td>${idx + 1}${m.stubborn ? ' ★' : ''}</td>
                    <td>${esc(m.unit)}</td>
                    <td>${esc(m.meaning)}</td>
                    <td></td>
                    <td>□ 对 □ 错</td>
                  </tr>
                `).join('')
              : '<tr><td colspan="5">当前暂无待攻坚错题，表现非常棒！</td></tr>'}
          </tbody>
        </table>
      </div>
    `;

    document.getElementById('btn-export-family').onclick = async () => {
      const data = await this.storage.exportAllProfiles();
      this.downloadJson(data, `刘晓艳行动_全家学习备份_${localDayKey()}.json`);
    };
    document.getElementById('inp-import-json').onchange = e => {
      const f = e.target.files?.[0];
      if (f) this.handleImportFile(f);
    };
    this.rootEl.querySelectorAll('[data-print-pid]').forEach(btn => {
      btn.onclick = () => {
        this.printTargetProfileId = btn.dataset.printPid;
        this.renderParent();
        setTimeout(() => window.print(), 100);
      };
    });
    this.rootEl.querySelectorAll('[data-export-pid]').forEach(btn => {
      btn.onclick = async () => {
        const data = await this.storage.exportSingleProfile(btn.dataset.exportPid);
        this.downloadJson(data, `刘晓艳行动_${btn.dataset.exportPid}_${localDayKey()}.json`);
      };
    });
    this.rootEl.querySelectorAll('[data-enter-pid]').forEach(btn => {
      btn.onclick = () => this.switchToProfile(btn.dataset.enterPid);
    });
  }

  renderModal() {
    if (this.feynmanModal) { this.renderFeynmanModal(); return; }
    if (this.profileModal) { this.renderProfileModal(); return; }
    this.modalEl.innerHTML = '';
  }

  renderFeynmanStep4Html(fm) {
    const vq = fm.variantQ;
    return `
      <h4>第 4 步 · 小考官变式反问（换个题型验证是否真讲透）</h4>
      <div style="font-size:16px;font-weight:800;margin-bottom:6px;line-height:1.5">${formatClozePrompt(vq.prompt, { answered: fm.variantAnswered, isCorrect: fm.variantPassed, answer: vq.answer })}</div>
      <div style="font-size:12px;color:var(--muted);margin-bottom:8px">${esc(vq.subPrompt || '')}</div>
      ${vq.options ? `
        <div class="choice-grid" style="margin-top:8px">
          ${vq.options.map((opt, idx) => {
            let cls = 'choice-btn';
            if (fm.variantAnswered) {
              if (checkAnswer(vq, opt)) cls += ' correct';
              else if (fm.variantSelected === opt) cls += ' wrong';
            }
            return `<button class="${cls}" data-vq="${esc(opt)}"><b>${String.fromCharCode(65 + idx)}.</b> ${esc(opt)}</button>`;
          }).join('')}
        </div>
      ` : `
        <div class="input-row" style="margin-top:8px">
          <input class="field-input" id="fm-vq-input" placeholder="输入变式题答案..." value="${esc(fm.variantSelected)}">
          <button class="btn btn-sm btn-primary" id="btn-fm-vq-check">验证</button>
        </div>
      `}
      ${fm.variantAnswered ? `
        <div style="margin-top:10px;font-size:13.5px;font-weight:800;color:${fm.variantPassed ? 'var(--green)' : '#ff9aa4'}">
          ${fm.variantPassed
            ? '✅ 变式反问通过！看来你真的讲透啦，现在可以点击下方保存！'
            : `❌ 你选的「${esc(fm.variantSelected)}」不太对，正确答案是「${esc(vq.answer)}」。先看看下面每个选项的意思，理解后再点选正确答案继续！`}
        </div>
        ${!fm.variantPassed && vq.options?.length ? this.renderOptionBreakdownHtml(vq, fm.variantSelected) : ''}
        ${!fm.variantPassed && vq.explanation ? `<div class="k-grammar" style="margin-top:8px"><b>🧩 本题解析：</b>${esc(vq.explanation)}</div>` : ''}
      ` : ''}
    `;
  }

  bindFeynmanStep4Events(fm) {
    const step4El = document.getElementById('feynman-step4');
    if (!step4El) return;
    const vq = fm.variantQ;
    const syncInputs = () => {
      fm.explanation = document.getElementById('fm-explain')?.value || '';
      fm.ownSentence = document.getElementById('fm-sentence')?.value || '';
    };
    const updateStep4InPlace = () => {
      // Update ONLY Step 4 in place — zero scroll jump, stays right where the child is looking!
      step4El.innerHTML = this.renderFeynmanStep4Html(fm);
      this.bindFeynmanStep4Events(fm);
      this.bindKnowledgeSayButtons(step4El);
    };

    step4El.querySelectorAll('[data-vq]').forEach(btn => {
      btn.onclick = () => {
        syncInputs();
        fm.variantSelected = btn.dataset.vq;
        fm.variantAnswered = true;
        fm.variantPassed = checkAnswer(vq, btn.dataset.vq);
        updateStep4InPlace();
      };
    });
    step4El.querySelector('#btn-fm-vq-check')?.addEventListener('click', () => {
      syncInputs();
      const val = step4El.querySelector('#fm-vq-input')?.value || '';
      fm.variantSelected = val;
      fm.variantAnswered = true;
      fm.variantPassed = checkAnswer(vq, val);
      updateStep4InPlace();
    });
  }

  renderFeynmanModal() {
    const fm = this.feynmanModal;
    const it = fm.item;
    const prevScroll = this.modalEl.querySelector('.modal-box')?.scrollTop ?? null;

    this.modalEl.innerHTML = `
      <div class="modal-backdrop" id="feynman-backdrop">
        <div class="modal-box">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px">
            <div>
              <h3 style="margin:0;color:var(--gold);font-size:18px">🧑‍🏫 费曼小老师讲堂 · 攻克「${highlightPhraseGlue(it.word)}」</h3>
              <div style="font-size:12px;color:var(--muted);margin-top:4px">费曼核心：用自己的话讲明白 + 变式反问通过，彻底破除“假懂”！</div>
            </div>
            <button class="btn btn-sm btn-ghost" id="btn-close-feynman">关闭</button>
          </div>

          <div class="feynman-step">
            <h4>第 1 步 · 定位卡点：这次主要是哪里卡住了？</h4>
            <div class="cause-chips" id="feynman-causes">
              ${FEYNMAN_CAUSES.map(c => `
                <button class="cause-chip ${fm.cause === c.id ? 'active' : ''}" data-cause="${c.id}">${esc(c.label)}</button>
              `).join('')}
            </div>
          </div>

          <div class="feynman-step">
            <h4>第 2 步 · 对照核心精讲（重点抓金色考点 + 红色避坑）</h4>
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:4px">
              <b style="color:var(--green);font-size:20px">${highlightPhraseGlue(it.word)}</b>
              ${it.phonetic ? `<span class="q-phonetic">${esc(it.phonetic)}</span>` : ''}
              <button class="btn btn-sm" id="btn-fm-say">🔊 听发音</button>
            </div>
            <div style="font-size:14px;color:var(--text-soft)">${esc(it.meaning)}</div>
            ${this.renderKnowledgeCardHtml(it)}
          </div>

          <div class="feynman-step step-focus">
            <h4 style="color:var(--gold)">第 3 步 · 我当小老师：用自己的大白话“教给小伙伴”</h4>
            <textarea class="field-textarea" id="fm-explain" placeholder="例如：be good at 的 at 是介词，后面动词必须加 ing；和 be good for（对身体好）别搞混！">${esc(fm.explanation)}</textarea>
            <input class="field-input" id="fm-sentence" style="margin-top:8px" placeholder="（加分选填）用它自己造一个英文小句子..." value="${esc(fm.ownSentence)}">
          </div>

          <div class="feynman-step" id="feynman-step4">
            ${this.renderFeynmanStep4Html(fm)}
          </div>

          <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:14px">
            <button class="btn btn-ghost" id="btn-cancel-feynman">稍后再写</button>
            <button class="btn btn-primary" id="btn-save-feynman">保存费曼笔记并推进艾宾浩斯 E1 (+20XP)</button>
          </div>
        </div>
      </div>
    `;

    if (prevScroll !== null) {
      const box = this.modalEl.querySelector('.modal-box');
      if (box) box.scrollTop = prevScroll;
    }

    this.bindKnowledgeSayButtons(this.modalEl);
    this.bindFeynmanStep4Events(fm);

    const syncInputs = () => {
      fm.explanation = document.getElementById('fm-explain')?.value || '';
      fm.ownSentence = document.getElementById('fm-sentence')?.value || '';
    };

    document.getElementById('btn-close-feynman').onclick = () => { this.feynmanModal = null; this.renderModal(); };
    document.getElementById('btn-cancel-feynman').onclick = () => { this.feynmanModal = null; this.renderModal(); };
    document.getElementById('btn-fm-say').onclick = () => speakText(it.word);
    // Update Step 1 cause chips in-place too — zero scroll jump!
    this.modalEl.querySelectorAll('[data-cause]').forEach(btn => {
      btn.onclick = () => {
        fm.cause = btn.dataset.cause;
        this.modalEl.querySelectorAll('[data-cause]').forEach(el => {
          el.classList.toggle('active', el.dataset.cause === fm.cause);
        });
      };
    });
    document.getElementById('btn-save-feynman').onclick = () => { syncInputs(); this.finishFeynmanModal(); };
  }

  renderProfileModal() {
    const pm = this.profileModal;
    const isLaunch = pm.mode === 'launch';
    const editing = pm.editing || null;

    this.modalEl.innerHTML = `
      <div class="modal-backdrop">
        <div class="modal-box">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px">
            <div>
              <h3 style="margin:0;color:var(--green)">${isLaunch ? '👋 欢迎进入「刘晓艳行动 · 江苏译林同步版」' : '👥 切换 / 管理学习者身份'}</h3>
              <div style="font-size:12px;color:var(--muted);margin-top:4px">
                两位孩子的教材进度、错题攻坚池、费曼笔记与游戏存档完全独立保存，互不重叠
              </div>
            </div>
            ${!isLaunch ? '<button class="btn btn-sm btn-ghost" id="btn-close-pm">关闭</button>' : ''}
          </div>

          ${!editing ? `
            <div class="grid-2" style="margin-bottom:16px">
              ${this.profiles.map(p => {
                const isCur = this.activeProfile?.id === p.id && !isLaunch;
                const sum = p.summary || {};
                return `
                  <div class="book-card ${isCur ? 'selected' : 'featured'}" style="cursor:default">
                    <div style="display:flex;justify-content:space-between;align-items:center">
                      <span style="font-size:22px">${esc(p.avatar)} <b style="font-size:17px">${esc(p.name)}</b></span>
                      ${isCur ? '<span class="tag tag-green">当前使用中</span>' : ''}
                    </div>
                    <div style="font-size:12px;color:var(--muted)">${esc(p.gradeLabel)} · 每日目标 ${p.dailyGoal || 15} 词</div>
                    <div style="font-size:12px;color:var(--green)">
                      Lv.${sum.level || 1} · 已学 ${sum.learnedCount || 0} 条 · 待攻错题 ${sum.activeMistakes || 0} 条
                    </div>
                    <div style="display:flex;gap:6px;margin-top:8px;flex-wrap:wrap">
                      <button class="btn btn-primary btn-sm" data-pick-profile="${esc(p.id)}">${isCur ? '继续学习' : '进入此身份学习 →'}</button>
                      <button class="btn btn-sm btn-ghost" data-edit-profile="${esc(p.id)}">编辑资料</button>
                      ${this.profiles.length > 1 ? `<button class="btn btn-danger btn-sm" data-del-profile="${esc(p.id)}">删除</button>` : ''}
                    </div>
                  </div>
                `;
              }).join('')}
            </div>

            <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;border-top:1px solid var(--border);padding-top:12px">
              <div style="font-size:12px;color:var(--muted)">
                ${this.storage.serverOnline
                  ? `✅ 本机硬盘持久化已连接（局域网 IP：<code>http://${esc(this.storage.lanIp)}:${location.port || 8000}</code>）`
                  : 'ℹ️ 当前使用浏览器本地存储'}
              </div>
              <button class="btn btn-sm" id="btn-new-profile">➕ 新增学习者档案</button>
            </div>
          ` : `
            <div style="display:flex;flex-direction:column;gap:12px">
              <label style="font-size:13px">
                孩子昵称（如：大宝 / 二宝 / 小明）
                <input class="field-input" id="pf-name" value="${esc(editing.name || '')}" placeholder="输入昵称" style="margin-top:4px">
              </label>
              <div>
                <div style="font-size:13px;margin-bottom:6px">选择头像徽章</div>
                <div style="display:flex;gap:8px;flex-wrap:wrap">
                  ${AVATARS.map(av => `<button class="btn btn-sm ${editing.avatar === av ? 'btn-primary' : 'btn-ghost'}" data-pick-av="${av}" style="font-size:18px">${av}</button>`).join('')}
                </div>
              </div>
              <label style="font-size:13px">
                学段与教材默认绑定
                <select class="field-select" id="pf-book" style="margin-top:4px">
                  ${this.catalog.books.map(b => `<option value="${b.id}" ${editing.defaultBookId === b.id ? 'selected' : ''}>[${esc(b.grade)}] ${esc(b.name)}</option>`).join('')}
                </select>
              </label>
              <label style="font-size:13px">
                身份标签（显示在顶栏）
                <input class="field-input" id="pf-grade" value="${esc(editing.gradeLabel || '')}" placeholder="例如：初一 · 译林2024新版" style="margin-top:4px">
              </label>
              <label style="font-size:13px">
                每日学习目标（词条数）
                <select class="field-select" id="pf-goal" style="margin-top:4px">
                  ${[10, 15, 20, 30].map(g => `<option value="${g}" ${(editing.dailyGoal || 15) === g ? 'selected' : ''}>每日 ${g} 条</option>`).join('')}
                </select>
              </label>
              <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:6px">
                <button class="btn btn-ghost" id="btn-pf-back">返回列表</button>
                <button class="btn btn-primary" id="btn-pf-save">保存档案</button>
              </div>
            </div>
          `}
        </div>
      </div>
    `;

    document.getElementById('btn-close-pm')?.addEventListener('click', () => { this.profileModal = null; this.renderModal(); });
    this.modalEl.querySelectorAll('[data-pick-profile]').forEach(btn => {
      btn.onclick = () => {
        const pid = btn.dataset.pickProfile;
        if (!isLaunch && pid === this.activeProfile?.id) {
          this.profileModal = null;
          this.renderModal();
          return;
        }
        this.switchToProfile(pid);
      };
    });
    this.modalEl.querySelectorAll('[data-edit-profile]').forEach(btn => {
      btn.onclick = () => {
        const found = this.profiles.find(x => x.id === btn.dataset.editProfile);
        if (found) { pm.editing = { ...found }; this.renderProfileModal(); }
      };
    });
    this.modalEl.querySelectorAll('[data-del-profile]').forEach(btn => {
      btn.onclick = async () => {
        if (!confirm('确认删除该学习者档案及其所有本地记录？此操作不可撤销（建议先导出备份）。')) return;
        try {
          const res = await this.storage.deleteProfile(btn.dataset.delProfile);
          const doc = await this.storage.listProfiles();
          this.profiles = doc.profiles;
          this.toast('档案已删除');
          if (btn.dataset.delProfile === this.activeProfile?.id) this.switchToProfile(res.activeId);
          else this.renderProfileModal();
        } catch (err) { this.toast(err.message); }
      };
    });
    document.getElementById('btn-new-profile')?.addEventListener('click', () => {
      pm.editing = { id: '', name: '', avatar: '🐼', stage: 'junior_new', gradeLabel: '初一 · 译林2024新版', defaultBookId: 'yl_2024_7a', dailyGoal: 15 };
      this.renderProfileModal();
    });
    this.modalEl.querySelectorAll('[data-pick-av]').forEach(btn => {
      btn.onclick = () => {
        pm.editing.name = document.getElementById('pf-name')?.value || pm.editing.name;
        pm.editing.gradeLabel = document.getElementById('pf-grade')?.value || pm.editing.gradeLabel;
        pm.editing.avatar = btn.dataset.pickAv;
        this.renderProfileModal();
      };
    });
    document.getElementById('btn-pf-back')?.addEventListener('click', () => { pm.editing = null; this.renderProfileModal(); });
    document.getElementById('btn-pf-save')?.addEventListener('click', async () => {
      const name = document.getElementById('pf-name').value.trim();
      if (!name) { this.toast('请输入学习者昵称'); return; }
      const bookId = document.getElementById('pf-book').value;
      const bookMeta = this.catalog.books.find(b => b.id === bookId);
      const payload = {
        id: pm.editing.id || undefined,
        name,
        avatar: pm.editing.avatar || '🎓',
        stage: bookMeta?.stage || 'junior_new',
        gradeLabel: document.getElementById('pf-grade').value.trim() || `${bookMeta?.grade || ''} · ${bookMeta?.name || ''}`,
        defaultBookId: bookId,
        dailyGoal: Number(document.getElementById('pf-goal').value) || 15,
      };
      try {
        const saved = await this.storage.saveProfile(payload);
        const doc = await this.storage.listProfiles();
        this.profiles = doc.profiles;
        if (saved.id === this.activeProfile?.id) this.activeProfile = saved;
        pm.editing = null;
        this.toast(`✅ 已保存档案：${saved.avatar} ${saved.name}`);
        this.render();
      } catch (err) { this.toast('❌ ' + err.message); }
    });
  }
}

const app = new YilinLearningApp();
app.boot().catch(err => {
  console.error(err);
  const el = document.getElementById('console-root');
  if (el) el.innerHTML = `<div class="panel"><h3>启动异常</h3><p>${esc(err.message)}</p></div>`;
});

/**
 * Dual-engine speech synthesizer for LiuXiaoyan Action (Jiangsu Yilin Edition).
 * 1) Prefers existing offline .ogg audio via window.WordSpeech (single words in manifest).
 * 2) Automatically falls back to browser Web Speech API (en-GB / en-US) for phrases,
 *    new junior/senior textbook words, and full textbook example sentences.
 */

let currentAudio = null;
let speechSettings = { accent: 'en-GB', rate: 0.95 };

export function configureSpeech(opts = {}) {
  if (opts.accent) speechSettings.accent = opts.accent;
  if (opts.rate) speechSettings.rate = Number(opts.rate) || 0.95;
}

export function stopSpeaking() {
  try {
    if (window.WordSpeech?.stop) window.WordSpeech.stop();
  } catch {}
  if (currentAudio) {
    currentAudio.pause();
    currentAudio = null;
  }
  if ('speechSynthesis' in window) {
    try { window.speechSynthesis.cancel(); } catch {}
  }
}

function pickVoice(accent) {
  if (!('speechSynthesis' in window)) return null;
  const voices = window.speechSynthesis.getVoices() || [];
  if (!voices.length) return null;
  const exact = voices.find(v => v.lang && v.lang.toLowerCase() === accent.toLowerCase());
  if (exact) return exact;
  const prefix = voices.find(v => v.lang && v.lang.toLowerCase().startsWith(accent.slice(0, 2).toLowerCase()));
  return prefix || voices.find(v => /en/i.test(v.lang)) || null;
}

export function speakText(text, options = {}) {
  const clean = String(text || '').replace(/___+/g, ' blank ').trim();
  if (!clean) return;
  stopSpeaking();

  const isSingleWord = /^[a-zA-Z'-]+$/.test(clean);
  // Try offline .ogg audio first for single words if WordSpeech has it
  if (isSingleWord && !options.forceTTS && window.WordSpeech?.speak) {
    try {
      window.WordSpeech.speak(clean, Date.now());
      const st = JSON.parse(window.WordSpeech.state?.() || '{}');
      if (st.active) return; // Offline .ogg hit!
    } catch {}
  }

  // Fallback to Web Speech API for phrases, new words, and full example sentences
  if ('speechSynthesis' in window) {
    const utter = new SpeechSynthesisUtterance(clean);
    const accent = options.accent || speechSettings.accent || 'en-GB';
    utter.lang = accent;
    utter.rate = options.rate || speechSettings.rate || 0.95;
    const voice = pickVoice(accent);
    if (voice) utter.voice = voice;
    window.speechSynthesis.speak(utter);
  }
}

// Warm up voices list in Chromium/Safari
if ('speechSynthesis' in window) {
  window.speechSynthesis.getVoices();
  window.speechSynthesis.onvoiceschanged = () => window.speechSynthesis.getVoices();
}

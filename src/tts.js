/**
 * S.A.V.I.A — Sintesi vocale
 *
 * Catena di motori con ripiego automatico:
 *   1. ElevenLabs (se c'è la chiave e c'è credito) — voce neurale
 *   2. Voce di sistema di Windows (speechSynthesis) — sempre disponibile
 *
 * - coda frase-per-frase: la voce parte mentre la risposta è ancora in streaming
 * - con ElevenLabs la frase successiva viene scaricata mentre parla la
 *   precedente: niente pause tra una frase e l'altra
 * - il testo viene ripulito prima di essere letto (markdown, codice, link, tag)
 * - se ElevenLabs rifiuta (chiave errata, credito finito, rete) passa alla
 *   voce di sistema e non ci riprova per un po', senza tempestare di avvisi
 * - watchdog: la voce di sistema non può più restare "incastrata"
 * - espone il livello audio per animare il globo
 *
 * API: window.SaviaTTS  (+ funzioni globali storiche: speakText, queueSpeak,
 *      stopSpeaking, speakStreamedSentences, saviaToggleAutoSpeak)
 */

let autoSpeak = (function () { try { return localStorage.getItem('auto-speak') !== 'false'; } catch (e) { return true; } })();

(function () {
  'use strict';

  const EL_API = 'https://api.elevenlabs.io/v1';
  const EL_DEFAULT_MODEL = 'eleven_turbo_v2_5';
  const EL_FALLBACK_MODEL = 'eleven_multilingual_v2';
  // Voci predefinite in ordine di preferenza: timbro maschile, formale, alla JARVIS
  const EL_PREFERRED = ['Daniel', 'George', 'Brian', 'Bill', 'Eric', 'Roger'];

  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : v; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, String(v)); } catch (e) { /* ignore */ } }
  };

  const synth = window.speechSynthesis || null;

  const state = {
    engine: store.get('tts-engine', 'auto'),          // auto | elevenlabs | system
    elKey: '',
    elVoiceId: store.get('tts-el-voice', ''),
    elModel: EL_DEFAULT_MODEL,
    elVoices: [],
    elBlockedUntil: 0,
    elBlockReason: '',
    sysVoiceName: store.get('tts-sys-voice', ''),
    rate: parseFloat(store.get('tts-rate', '1')) || 1
  };

  let queue = [];
  let pumping = false;
  let gen = 0;                 // cambia a ogni stop(): invalida ciò che è in volo
  let speaking = false;
  let paused = false;
  let currentAudio = null;
  let currentUtter = null;
  let activeEngine = '';
  let audioCtx = null;
  let analyser = null;
  let levelBuf = null;
  let fakeLevel = 0;
  let lastWarn = 0;

  function log(type, msg) {
    if (typeof addTickerEvent === 'function') addTickerEvent(type, msg);
  }

  function setSpeaking(on) {
    if (speaking === on) return;
    speaking = on;
    if (!on) { activeEngine = ''; fakeLevel = 0; }
    document.dispatchEvent(new CustomEvent(on ? 'savia-speech-started' : 'savia-speech-ended'));
  }

  // ── Pulizia del testo per la lettura ────────────────────────────────
  function speechText(raw) {
    let t = String(raw || '');
    t = t.replace(/```[\s\S]*?(```|$)/g, ' ');                 // blocchi di codice
    t = t.replace(/\[TOOL\][^\n]*/gi, ' ').replace(/\[TOOL RESULT\][^\n]*/gi, ' ');
    t = t.replace(/\[(ACTION|CMD):[^\]]*\]/gi, ' ').replace(/\[CMD\][^\n]*/gi, ' ');
    t = t.replace(/<\|[^|]*\|>/g, ' ').replace(/<[^>]+>/g, ' ');
    t = t.replace(/!?\[([^\]]*)\]\((?:[^)]*)\)/g, '$1');        // [testo](link) → testo
    t = t.replace(/https?:\/\/\S+/gi, ' ');
    t = t.replace(/`([^`]*)`/g, '$1');
    t = t.replace(/^\s{0,3}#{1,6}\s*/gm, '').replace(/^\s*[-*•]\s+/gm, '').replace(/^\s*>\s?/gm, '');
    t = t.replace(/[*_~|]{1,3}/g, ' ');
    t = t.replace(/S\.\s?A\.\s?V\.\s?I\.\s?A\.?/gi, 'Savia');
    t = t.replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/gu, ' ');
    t = t.replace(/\s*\n+\s*/g, '. ').replace(/([.!?;:,])\s*\.(\s|$)/g, '$1$2');
    return t.replace(/\s+/g, ' ').trim();
  }

  // Indovina la lingua della frase (solo it/en) per l'accento corretto
  function guessLang(text) {
    const words = text.toLowerCase().match(/[a-zà-ú']+/g) || [];
    if (words.length < 3) return 'it';
    const en = new Set(['the', 'and', 'is', 'are', 'you', 'of', 'to', 'in', 'it', 'that', 'for', 'with', 'this', 'on', 'be', 'have', 'your', 'was', 'i']);
    const it = new Set(['il', 'la', 'di', 'che', 'e', 'è', 'un', 'una', 'per', 'non', 'sono', 'con', 'le', 'del', 'della', 'si', 'ho', 'da', 'i', 'in', 'al', 'lo', 'gli', 'come', 'più']);
    let e = 0, i = 0;
    for (const w of words) { if (en.has(w)) e++; if (it.has(w)) i++; }
    return e > i + 1 ? 'en' : 'it';
  }

  // ── Analisi del livello (per il globo) ──────────────────────────────
  function ensureAnalyser() {
    if (analyser) return analyser;
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      audioCtx = new Ctx();
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.6;
      levelBuf = new Uint8Array(analyser.fftSize);
      analyser.connect(audioCtx.destination);
    } catch (e) { analyser = null; }
    return analyser;
  }

  function level() {
    if (!speaking || paused) return 0;
    if (activeEngine === 'elevenlabs' && analyser && currentAudio) {
      analyser.getByteTimeDomainData(levelBuf);
      let sum = 0;
      for (let i = 0; i < levelBuf.length; i++) { const v = (levelBuf[i] - 128) / 128; sum += v * v; }
      return Math.min(1, Math.sqrt(sum / levelBuf.length) * 4.2);
    }
    if (activeEngine === 'system') {
      // la voce di sistema non è analizzabile: inviluppo sintetico plausibile
      const t = performance.now() / 1000;
      fakeLevel = Math.max(0, fakeLevel - 0.03);
      return Math.min(1, 0.28 + 0.2 * Math.abs(Math.sin(t * 7.3)) + 0.15 * Math.abs(Math.sin(t * 13.1)) + fakeLevel);
    }
    return 0;
  }

  // ── ElevenLabs ──────────────────────────────────────────────────────
  function elUsable() {
    if (state.engine === 'system') return false;
    if (!state.elKey) return false;
    return Date.now() >= state.elBlockedUntil;
  }

  function elBlock(reason, ms) {
    state.elBlockedUntil = Date.now() + ms;
    state.elBlockReason = reason;
    if (Date.now() - lastWarn > 60000) {
      lastWarn = Date.now();
      log('warn', 'ElevenLabs non disponibile (' + reason + '): uso la voce di sistema.');
    }
    document.dispatchEvent(new CustomEvent('savia-tts-engine', { detail: info() }));
  }

  async function elError(res) {
    let detail = '';
    try {
      const j = await res.json();
      const d = j && j.detail;
      detail = (d && (d.status || d.message)) || (typeof d === 'string' ? d : '') || '';
    } catch (e) { /* ignore */ }
    return String(detail);
  }

  async function loadElVoices() {
    if (!state.elKey) { state.elVoices = []; return []; }
    try {
      const res = await fetch(EL_API + '/voices', { headers: { 'xi-api-key': state.elKey } });
      if (!res.ok) {
        const d = await elError(res);
        if (res.status === 401) elBlock('chiave non valida', 30 * 60000);
        else elBlock('HTTP ' + res.status + (d ? ' ' + d : ''), 5 * 60000);
        return [];
      }
      const data = await res.json();
      state.elVoices = (data.voices || []).map(v => ({
        id: v.voice_id,
        name: String(v.name || '').split(' - ')[0].trim(),
        desc: String(v.name || '').split(' - ')[1] || '',
        gender: (v.labels && v.labels.gender) || '',
        accent: (v.labels && v.labels.accent) || '',
        language: (v.labels && v.labels.language) || ''
      }));
      if (!state.elVoices.some(v => v.id === state.elVoiceId)) {
        let pick = null;
        for (const name of EL_PREFERRED) { pick = state.elVoices.find(v => v.name === name); if (pick) break; }
        pick = pick || state.elVoices.find(v => v.gender === 'male') || state.elVoices[0];
        if (pick) { state.elVoiceId = pick.id; store.set('tts-el-voice', pick.id); }
      }
      document.dispatchEvent(new CustomEvent('savia-tts-engine', { detail: info() }));
      return state.elVoices;
    } catch (e) {
      return [];
    }
  }

  async function elFetch(text, myGen) {
    if (!elUsable()) return null;
    if (!state.elVoiceId) await loadElVoices();
    if (!state.elVoiceId || myGen !== gen) return null;

    const request = (model) => fetch(EL_API + '/text-to-speech/' + encodeURIComponent(state.elVoiceId) + '?output_format=mp3_44100_128', {
      method: 'POST',
      headers: { 'Accept': 'audio/mpeg', 'Content-Type': 'application/json', 'xi-api-key': state.elKey },
      body: JSON.stringify({
        text,
        model_id: model,
        ...(model === EL_FALLBACK_MODEL ? {} : { language_code: guessLang(text) }),
        voice_settings: { stability: 0.5, similarity_boost: 0.8, style: 0.15, use_speaker_boost: true, speed: Math.max(0.7, Math.min(1.2, state.rate)) }
      })
    });

    try {
      let res = await request(state.elModel);
      if (!res.ok && (res.status === 400 || res.status === 422) && state.elModel !== EL_FALLBACK_MODEL) {
        // modello non disponibile su questo account: ripiega sul multilingua classico
        const d = await elError(res);
        if (/model/i.test(d) || res.status === 422) {
          state.elModel = EL_FALLBACK_MODEL;
          res = await request(state.elModel);
        }
      }
      if (!res.ok) {
        const d = await elError(res);
        if (res.status === 401 && /quota/i.test(d)) elBlock('credito mensile esaurito', 60 * 60000);
        else if (res.status === 401) elBlock('chiave non valida', 30 * 60000);
        else if (res.status === 429) elBlock('troppe richieste', 60000);
        else elBlock('HTTP ' + res.status + (d ? ' ' + d : ''), 2 * 60000);
        return null;
      }
      const blob = await res.blob();
      return blob && blob.size > 200 ? blob : null;
    } catch (e) {
      elBlock('rete non raggiungibile', 30000);
      return null;
    }
  }

  function playBlob(blob, myGen) {
    return new Promise((resolve) => {
      if (myGen !== gen) { resolve(false); return; }
      const url = URL.createObjectURL(blob);
      const audio = new Audio();
      audio.src = url;
      audio.preload = 'auto';
      let done = false;
      const finish = (ok) => {
        if (done) return;
        done = true;
        if (currentAudio === audio) currentAudio = null;
        try { URL.revokeObjectURL(url); } catch (e) { /* ignore */ }
        resolve(ok);
      };
      audio.onended = () => finish(true);
      audio.onerror = () => finish(false);
      audio._finish = finish;
      const an = ensureAnalyser();
      if (an) {
        try {
          if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
          audioCtx.createMediaElementSource(audio).connect(an);
        } catch (e) { /* riproduzione diretta, senza analisi */ }
      }
      currentAudio = audio;
      activeEngine = 'elevenlabs';
      if (paused) return; // riparte su resume()
      audio.play().catch(() => finish(false));
    });
  }

  // ── Voce di sistema ─────────────────────────────────────────────────
  function sysVoices() {
    if (!synth) return [];
    return synth.getVoices() || [];
  }

  function pickSysVoice(lang) {
    const all = sysVoices();
    if (!all.length) return null;
    if (lang !== 'en' && state.sysVoiceName) {
      const chosen = all.find(v => v.name === state.sysVoiceName);
      if (chosen) return chosen;
    }
    const want = lang === 'en' ? 'en' : 'it';
    const pool = all.filter(v => v.lang && v.lang.toLowerCase().startsWith(want));
    return pool.find(v => /natural|online|neural/i.test(v.name))
      || pool.find(v => /cosimo|diego|giuseppe|david|mark|guy/i.test(v.name))
      || pool[0]
      || all.find(v => v.lang && v.lang.toLowerCase().startsWith('it'))
      || all[0];
  }

  // Spezza i testi lunghi: le frasi brevi suonano meglio e non si incastrano
  function splitForSystem(text) {
    if (text.length <= 240) return [text];
    const out = [];
    let rest = text;
    while (rest.length > 240) {
      let cut = Math.max(rest.lastIndexOf('. ', 240), rest.lastIndexOf('; ', 240), rest.lastIndexOf(', ', 240));
      if (cut < 80) cut = rest.lastIndexOf(' ', 240);
      if (cut < 1) cut = 240;
      out.push(rest.slice(0, cut + 1).trim());
      rest = rest.slice(cut + 1);
    }
    if (rest.trim()) out.push(rest.trim());
    return out;
  }

  function sysSpeakOne(text, myGen) {
    return new Promise((resolve) => {
      if (!synth || myGen !== gen) { resolve(false); return; }
      let done = false;
      let watchdog = null;
      const finish = (ok) => {
        if (done) return;
        done = true;
        clearTimeout(watchdog);
        if (currentUtter === utter) currentUtter = null;
        resolve(ok);
      };
      const lang = guessLang(text);
      const utter = new SpeechSynthesisUtterance(text);
      const voice = pickSysVoice(lang);
      if (voice) { utter.voice = voice; utter.lang = voice.lang; } else { utter.lang = lang === 'en' ? 'en-US' : 'it-IT'; }
      utter.rate = Math.max(0.7, Math.min(1.4, state.rate * 1.04));
      utter.pitch = 0.96;
      utter.volume = 1;
      utter.onend = () => finish(true);
      utter.onerror = (e) => finish(e && (e.error === 'interrupted' || e.error === 'canceled') ? false : false);
      utter.onboundary = () => { fakeLevel = 0.35; };
      utter._finish = finish;
      currentUtter = utter;
      activeEngine = 'system';
      // Se onend non arriva (succede dopo sospensione o cambio dispositivo audio)
      // sblocca la coda invece di restare muti per sempre.
      const arm = () => {
        clearTimeout(watchdog);
        watchdog = setTimeout(() => {
          if (done) return;
          if (paused) { arm(); return; }
          try { synth.cancel(); } catch (e) { /* ignore */ }
          finish(false);
        }, 6000 + text.length * 110);
      };
      arm();
      try {
        if (synth.paused && !paused) synth.resume();
        synth.speak(utter);
      } catch (e) { finish(false); }
    });
  }

  async function sysSpeak(text, myGen) {
    if (!synth) return false;
    let ok = false;
    for (const part of splitForSystem(text)) {
      if (myGen !== gen) return false;
      ok = (await sysSpeakOne(part, myGen)) || ok;
    }
    return ok;
  }

  // ── Coda ────────────────────────────────────────────────────────────
  function prefetch(item, myGen) {
    if (!item || item.audio || !elUsable()) return;
    item.audio = elFetch(item.text, myGen);
  }

  async function pump() {
    if (pumping) return;
    pumping = true;
    const myGen = gen;
    setSpeaking(true);
    try {
      while (queue.length && myGen === gen) {
        const item = queue[0];
        prefetch(item, myGen);
        prefetch(queue[1], myGen);
        let ok = false;
        const blob = item.audio ? await item.audio : null;
        if (myGen !== gen) { item.resolve(false); break; }
        if (blob) ok = await playBlob(blob, myGen);
        if (!ok && myGen === gen) ok = await sysSpeak(item.text, myGen);
        if (queue[0] === item) queue.shift();
        item.resolve(ok);
      }
    } finally {
      // dopo uno stop() un nuovo ciclo può essere già partito: non toccarne lo stato
      if (myGen === gen) {
        pumping = false;
        if (queue.length) pump();
        else setSpeaking(false);
      }
    }
  }

  function enqueue(raw) {
    const text = speechText(raw);
    if (!text || !/[\p{L}\p{N}]/u.test(text)) return Promise.resolve(false);
    return new Promise((resolve) => {
      queue.push({ text, audio: null, resolve });
      pump();
    });
  }

  function stop() {
    gen++;
    const dropped = queue;
    queue = [];
    paused = false;
    if (currentAudio) {
      const a = currentAudio;
      try { a.pause(); } catch (e) { /* ignore */ }
      if (a._finish) a._finish(false);
    }
    if (currentUtter && currentUtter._finish) currentUtter._finish(false);
    if (synth) { try { synth.cancel(); } catch (e) { /* ignore */ } }
    for (const it of dropped) it.resolve(false);
    pumping = false;
    setSpeaking(false);
  }

  function pause() {
    if (!speaking || paused) return false;
    paused = true;
    if (currentAudio) { try { currentAudio.pause(); } catch (e) { /* ignore */ } }
    if (synth && synth.speaking) { try { synth.pause(); } catch (e) { /* ignore */ } }
    return true;
  }

  function resume() {
    if (!paused) return false;
    paused = false;
    if (currentAudio) {
      const a = currentAudio;
      a.play().catch(() => { if (a._finish) a._finish(false); });
    }
    if (synth && synth.paused) { try { synth.resume(); } catch (e) { /* ignore */ } }
    return true;
  }

  // ── Configurazione ──────────────────────────────────────────────────
  function info() {
    const elReady = elUsable();
    const current = elReady ? 'elevenlabs' : 'system';
    const voice = state.elVoices.find(v => v.id === state.elVoiceId);
    const sys = pickSysVoice('it');
    return {
      engine: state.engine,
      active: current,
      elevenLabs: { hasKey: !!state.elKey, usable: elReady, blockedReason: elReady ? '' : state.elBlockReason, voiceId: state.elVoiceId, voiceName: voice ? voice.name : '', model: state.elModel, voices: state.elVoices },
      system: { voiceName: sys ? sys.name : '', voices: sysVoices().filter(v => /^(it|en)/i.test(v.lang || '')).map(v => ({ name: v.name, lang: v.lang })) },
      rate: state.rate,
      label: current === 'elevenlabs' ? 'ElevenLabs · ' + (voice ? voice.name : '…') : (sys ? sys.name.replace(/^Microsoft\s+/, '').split(' - ')[0] : 'voce di sistema')
    };
  }

  function persist(patch) {
    if (window.electronAPI && window.electronAPI.configSet) {
      window.electronAPI.configSet(patch).catch(() => {});
    }
  }

  function configure(patch) {
    patch = patch || {};
    if (patch.engine) { state.engine = patch.engine; store.set('tts-engine', patch.engine); persist({ ttsEngine: patch.engine }); }
    if (typeof patch.elKey === 'string') {
      state.elKey = patch.elKey.trim();
      state.elBlockedUntil = 0; state.elBlockReason = '';
      persist({ elevenLabsKey: state.elKey });
      loadElVoices();
    }
    if (patch.elVoiceId) { state.elVoiceId = patch.elVoiceId; store.set('tts-el-voice', patch.elVoiceId); persist({ elevenLabsVoiceId: patch.elVoiceId, hotlineVoiceId: patch.elVoiceId }); }
    if (patch.sysVoiceName != null) { state.sysVoiceName = patch.sysVoiceName; store.set('tts-sys-voice', patch.sysVoiceName); }
    if (patch.rate) { state.rate = Math.max(0.7, Math.min(1.4, +patch.rate || 1)); store.set('tts-rate', state.rate); }
    document.dispatchEvent(new CustomEvent('savia-tts-engine', { detail: info() }));
  }

  async function init() {
    try {
      if (window.electronAPI && window.electronAPI.configGet) {
        const cfg = await window.electronAPI.configGet();
        if (cfg) {
          state.elKey = cfg.elevenLabsKey || '';
          if (cfg.elevenLabsVoiceId) state.elVoiceId = cfg.elevenLabsVoiceId;
          if (cfg.elevenLabsModel) state.elModel = cfg.elevenLabsModel;
          if (cfg.ttsEngine) state.engine = cfg.ttsEngine;
        }
      }
    } catch (e) { /* ignore */ }
    if (state.elKey && state.engine !== 'system') await loadElVoices();
    document.dispatchEvent(new CustomEvent('savia-tts-engine', { detail: info() }));
  }

  if (synth) {
    // carica l'elenco voci (asincrono in Chromium) e libera eventuali residui
    try { synth.cancel(); synth.getVoices(); } catch (e) { /* ignore */ }
    if (synth.addEventListener) synth.addEventListener('voiceschanged', () => document.dispatchEvent(new CustomEvent('savia-tts-engine', { detail: info() })));
  }
  window.addEventListener('beforeunload', () => { try { if (synth) synth.cancel(); } catch (e) { /* ignore */ } });

  const ready = init();

  window.SaviaTTS = {
    ready, speak: enqueue, enqueue, stop, pause, resume, level, info, configure,
    reloadVoices: loadElVoices, speechText,
    isSpeaking: () => speaking,
    isPaused: () => paused,
    pendingCount: () => queue.length
  };
})();

// ── Funzioni globali storiche (usate da cognitive.js, news.js, comandi) ──
function speakText(text) { return window.SaviaTTS.enqueue(text); }

function queueSpeak(text) {
  if (!autoSpeak) return;
  window.SaviaTTS.enqueue(text);
}

function stopSpeaking() { window.SaviaTTS.stop(); }

window.saviaStopSpeaking = stopSpeaking;

function saviaToggleAutoSpeak() {
  autoSpeak = !autoSpeak;
  try { localStorage.setItem('auto-speak', String(autoSpeak)); } catch (e) { /* ignore */ }
  if (!autoSpeak) stopSpeaking();
  document.dispatchEvent(new CustomEvent('savia-autospeak-changed', { detail: { autoSpeak } }));
  if (typeof addTickerEvent === 'function') addTickerEvent('sys', 'Risposta vocale: ' + (autoSpeak ? 'attiva' : 'disattiva'));
  return autoSpeak;
}
window.saviaToggleAutoSpeak = saviaToggleAutoSpeak;

/**
 * Estrae dal testo in streaming le frasi complete non ancora lette e le
 * accoda alla sintesi. Restituisce il nuovo cursore.
 * Non spezza su decimali ("3.5"), sigle ("S.A.V.I.A.") né abbreviazioni, e
 * accorpa i frammenti troppo corti per una prosodia più naturale.
 */
function speakStreamedSentences(fullText, cursor) {
  if (!autoSpeak) return cursor;
  const text = String(fullText || '');
  const rest = text.slice(cursor);
  // dentro un blocco di codice aperto: aspetta che si chiuda
  if ((text.match(/```/g) || []).length % 2 === 1) return cursor;

  let boundary = -1;
  for (let i = 0; i < rest.length; i++) {
    const ch = rest[i];
    const next = rest[i + 1];
    if (ch === '\n' && i > 0) { boundary = i + 1; continue; }
    if (ch !== '.' && ch !== '!' && ch !== '?' && ch !== '…') continue;
    if (next === undefined) continue;                       // potrebbe continuare: aspetta
    if (!/\s/.test(next)) continue;                         // "3.5", "a.b"
    if (ch === '.') {
      const before = rest.slice(Math.max(0, i - 6), i);
      if (/(^|[\s.])[A-Za-z]$/.test(before)) continue;      // sigle: "S.A.V.I.A."
      if (/\b(es|ecc|sig|dott|dr|prof|art|pag|n|vs|ing|avv)$/i.test(before)) continue;
      if (/\d$/.test(before) && /^\s*\d/.test(rest.slice(i + 1))) continue;
    }
    boundary = i + 1;
  }
  if (boundary <= 0) return cursor;
  const chunk = rest.slice(0, boundary);
  // frammento troppo corto: aspetta la frase successiva (tranne a inizio risposta)
  if (cursor > 0 && chunk.trim().length < 18 && rest.length - boundary < 80) return cursor;
  if (chunk.trim()) queueSpeak(chunk);
  return cursor + boundary;
}

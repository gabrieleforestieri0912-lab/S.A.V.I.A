/**
 * S.A.V.I.A — HUD del nucleo
 *
 * Collega gli eventi di voce, chat e AI a quello che si vede attorno alla
 * sfera: stato, sottotitoli, onda audio, suggerimenti, trascrizione,
 * scorciatoie da tastiera.
 */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const stage = $('view-terminal');
  const stateEl = $('hud-state');
  const heardEl = $('hud-heard');
  const replyEl = $('hud-reply');
  const hintEl = $('hud-hint');
  const micBtn = $('hud-mic');
  const chip = $('hud-ai-chip');
  const transcript = $('chat-terminal-panel');
  const input = $('terminal-input');

  // ── Viste (chat / editor) richiamate dagli altri script ─────────────
  window.hideAllViews = function () {
    ['view-terminal', 'view-editor'].forEach(function (id) {
      const el = $(id);
      if (el) el.classList.add('hidden');
    });
  };
  window.showTerminalView = function () { navigateTo('index.html'); };
  window.showEditorView = function (filePath) { navigateTo('editor', filePath ? { file: filePath } : null); };
  window.toggleEditorSidebar = function () { /* la barra laterale dell'editor non esiste più */ };

  document.addEventListener('DOMContentLoaded', function () {
    const params = new URLSearchParams(window.location.search);
    if (params.get('view') === 'editor') {
      window.showEditorView();
      const filePath = params.get('file');
      if (filePath && window.loadFileInEditor) window.loadFileInEditor(decodeURIComponent(filePath));
    }
  });

  // ── Data ────────────────────────────────────────────────────────────
  function updateDate() {
    const el = $('hud-date');
    if (el) el.textContent = new Date().toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' });
  }
  updateDate();
  setInterval(updateDate, 60000);

  // ── Stato mostrato: voce + risposta in corso ────────────────────────
  const LABELS = {
    idle: 'In attesa',
    wake_listen: 'In ascolto',
    wake_heard: 'Sì, sir?',
    capturing: 'Ti ascolto',
    processing: 'Elaboro',
    speaking: 'Rispondo'
  };
  const ORB_MODES = { idle: 'idle', wake_listen: 'listen', wake_heard: 'heard', capturing: 'capture', processing: 'think', speaking: 'speak' };

  let voiceState = 'idle';
  let responding = false;
  let speaking = false;
  let sttHint = '';
  let wakeRequired = false;
  let fallbackTimer = null;
  document.addEventListener('savia-voice-settings', function (e) {
    wakeRequired = !!(e.detail && e.detail.wakeRequired);
    refreshHint();
  });
  let micProblem = '';
  let lastShown = '';

  function shownState() {
    if (voiceState === 'capturing' || voiceState === 'wake_heard') return voiceState;
    if (speaking) return 'speaking';
    if (responding || voiceState === 'processing') return 'processing';
    return voiceState === 'wake_listen' ? 'wake_listen' : 'idle';
  }

  function refresh() {
    const s = shownState();
    if (stateEl) { stateEl.textContent = LABELS[s]; stateEl.dataset.state = s; }
    if (micBtn) micBtn.dataset.state = s;
    if (stage) stage.classList.toggle('busy', responding || speaking);
    if (typeof window.saviaOrbSet === 'function') window.saviaOrbSet(ORB_MODES[s]);
    if (s !== lastShown) {
      if (s === 'wake_heard' && typeof window.saviaSfx === 'function') window.saviaSfx('wake');
      lastShown = s;
    }
    refreshHint();
  }

  function refreshHint() {
    if (!hintEl) return;
    const s = shownState();
    let text = '';
    let warn = false;
    if (micProblem) { text = micProblem; warn = true; }
    else if (sttHint) { text = sttHint; warn = true; }
    else if (s === 'wake_listen') text = wakeRequired ? 'Di\' «Savia» e poi la richiesta.' : 'Ti ascolto: chiedi pure, senza chiamarmi per nome.';
    else if (s === 'idle') text = 'Premi Spazio o clicca la sfera per parlare.';
    else if (s === 'capturing') text = '';
    else if (s === 'speaking') text = 'Di\' «basta» per interrompermi. Esc ferma.';
    hintEl.textContent = text;
    hintEl.classList.toggle('warn', warn);
  }

  document.addEventListener('savia-voice-state', function (e) {
    voiceState = (e.detail && e.detail.state) || 'idle';
    if (voiceState !== 'idle') micProblem = '';
    refresh();
  });
  document.addEventListener('savia-speech-started', function () { speaking = true; refresh(); });
  document.addEventListener('savia-speech-ended', function () { speaking = false; refresh(); scheduleReplyFade(7000); });
  document.addEventListener('savia-response-complete', function () {
    responding = false;
    refresh();
    if (!speaking) scheduleReplyFade(9000);
  });

  document.addEventListener('savia-voice-error', function (e) {
    const code = e.detail && e.detail.code;
    if (code === 'mic-denied') micProblem = 'Microfono bloccato: consenti l\'accesso in ' + (window.electronAPI && window.electronAPI.platform === 'darwin' ? 'Impostazioni di Sistema › Privacy e sicurezza › Microfono' : window.electronAPI && window.electronAPI.platform === 'linux' ? 'le impostazioni della privacy del sistema' : 'Impostazioni di Windows › Privacy › Microfono') + '.';
    else if (code === 'mic-missing') micProblem = 'Nessun microfono trovato: collegane uno.';
    else if (code === 'unsupported') micProblem = 'Il riconoscimento vocale non è disponibile su questo PC.';
    refresh();
  });

  document.addEventListener('savia-stt-status', function (e) {
    const d = e.detail || {};
    if (d.status === 'downloading') sttHint = 'Scarico il modello vocale' + (d.progress != null ? ' · ' + Math.round(d.progress) + '%' : '…') + ' (solo la prima volta)';
    else if (d.status === 'loading') sttHint = 'Preparo il riconoscimento vocale…';
    else if (d.status === 'error') sttHint = 'Riconoscimento vocale non pronto: ' + (d.message || 'errore');
    else if (d.status === 'fallback') {
      sttHint = 'Internet non risponde: per ora ascolto sul computer.';
      clearTimeout(fallbackTimer);
      fallbackTimer = setTimeout(function () { sttHint = ''; refreshHint(); }, 6000);
    }
    else sttHint = '';
    refreshHint();
  });

  // ── Sottotitoli ─────────────────────────────────────────────────────
  let replyFadeTimer = null;
  let heardFadeTimer = null;
  const REPLY_CHARS = 104;

  function tail(text) {
    text = String(text || '').replace(/```[\s\S]*?(```|$)/g, ' [codice] ').replace(/[*_#`>]/g, '').replace(/\s+/g, ' ').trim();
    if (text.length <= REPLY_CHARS) return text;
    const cut = text.slice(text.length - REPLY_CHARS);
    const sentence = cut.search(/[.!?…]\s+\S/);
    if (sentence >= 0 && sentence < REPLY_CHARS * 0.55) return cut.slice(sentence + 1).trim();
    const space = cut.indexOf(' ');
    return '…' + cut.slice(space + 1);
  }

  function showReply(text, isError) {
    if (!replyEl) return;
    clearTimeout(replyFadeTimer);
    replyEl.classList.remove('faded');
    replyEl.classList.toggle('error', !!isError);
    replyEl.textContent = isError ? text : tail(text);
  }

  function scheduleReplyFade(ms) {
    clearTimeout(replyFadeTimer);
    replyFadeTimer = setTimeout(function () {
      if (speaking || responding) return;
      if (replyEl) replyEl.classList.add('faded');
      if (heardEl) heardEl.classList.add('faded');
    }, ms);
  }

  function showHeard(text, accepted) {
    if (!heardEl) return;
    clearTimeout(heardFadeTimer);
    heardEl.textContent = text;
    heardEl.classList.remove('faded');
    heardEl.classList.toggle('rejected', !accepted);
    if (!accepted) heardFadeTimer = setTimeout(function () { heardEl.classList.add('faded'); }, 2600);
  }

  document.addEventListener('savia-voice-heard', function (e) {
    const d = e.detail || {};
    if (!d.text) return;
    // le frasi scartate (rumore, conversazioni intorno, TV) non si mostrano: solo ciò che SAVIA esegue
    if (d.accepted === false) return;
    showHeard(d.text, true);
  });

  document.addEventListener('savia-message', function (e) {
    const d = e.detail || {};
    if (d.role === 'user') {
      responding = true;
      showHeard(d.text, true);
      if (replyEl) { replyEl.textContent = ''; replyEl.classList.remove('error'); }
      refresh();
    } else if (d.role === 'savia') {
      showReply(d.text);
      if (!speaking) scheduleReplyFade(9000);
    } else if (d.role === 'error') {
      showReply(d.text, true);
      scheduleReplyFade(12000);
    }
  });
  document.addEventListener('savia-stream', function (e) {
    if (e.detail && e.detail.text) showReply(e.detail.text);
  });

  // ── Onda audio ──────────────────────────────────────────────────────
  (function wave() {
    const canvas = $('hud-wave');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const BARS = 72;
    const values = new Float32Array(BARS);
    let dpr = 0;

    function fit() {
      const d = window.devicePixelRatio || 1;
      if (d === dpr) return;
      dpr = d;
      canvas.width = Math.round(520 * d);
      canvas.height = Math.round(44 * d);
    }

    function currentLevel() {
      let v = 0;
      try {
        if (speaking && window.SaviaTTS) v = window.SaviaTTS.level();
        else if (window.LocalSTT) v = Math.min(1, Math.sqrt(Math.max(0, window.LocalSTT.level())) * 2.6);
      } catch (e) { /* ignore */ }
      return v;
    }

    let phase = 0;
    function draw() {
      requestAnimationFrame(draw);
      if (document.hidden || !stage || stage.classList.contains('hidden')) return;
      fit();
      const w = canvas.width, h = canvas.height;
      const lv = currentLevel();
      phase += 0.16 + lv * 0.5;
      // l'energia nasce al centro e scorre verso i bordi
      for (let i = BARS - 1; i > 0; i--) values[i] += (values[i - 1] - values[i]) * 0.5;
      values[0] += (lv - values[0]) * 0.6;

      ctx.clearRect(0, 0, w, h);
      const half = BARS;
      const step = (w / 2) / half;
      const s = shownState();
      const hot = s === 'capturing' || s === 'wake_heard';
      for (let i = 0; i < half; i++) {
        const fall = 1 - i / half;
        const ripple = 0.5 + 0.5 * Math.sin(phase - i * 0.55);
        const amp = values[i] * (0.55 + 0.45 * ripple) * fall;
        const bar = Math.max(dpr, amp * h * 0.92);
        const alpha = (0.12 + amp * 0.9) * (0.25 + 0.75 * fall);
        ctx.fillStyle = hot ? 'rgba(255,241,201,' + alpha + ')' : 'rgba(255,170,60,' + alpha + ')';
        const bw = Math.max(1, step * 0.42);
        const y = (h - bar) / 2;
        ctx.fillRect(w / 2 + i * step, y, bw, bar);
        ctx.fillRect(w / 2 - (i + 1) * step, y, bw, bar);
      }
    }
    draw();
  })();

  // ── Nucleo AI e voce attiva ─────────────────────────────────────────
  document.addEventListener('savia-ai-status', function (e) {
    const status = $('system-bridge-status');
    const kind = (e.detail && e.detail.kind) || (status && status.dataset.state) || '';
    if (chip && kind) chip.dataset.state = kind;
    if (status) status.style.color = '';
  });
  if (chip) chip.addEventListener('click', function () { if (window.saviaSettings) window.saviaSettings.open('ai'); });

  document.addEventListener('savia-tts-engine', function (e) {
    const el = null; // il nome della voce non si mostra
    if (el && e.detail) el.textContent = 'voce ' + e.detail.label;
  });

  // ── Trascrizione ────────────────────────────────────────────────────
  const chatBtn = $('btn-chat-toggle');
  function setTranscript(open) {
    if (!transcript) return;
    transcript.classList.toggle('hidden-chat', !open);
    if (stage) stage.classList.toggle('transcript-open', open);
    if (chatBtn) { chatBtn.classList.toggle('active', open); chatBtn.setAttribute('aria-pressed', String(open)); }
    try { localStorage.setItem('savia-chat-open', open ? '1' : '0'); } catch (e) { /* ignore */ }
    if (open) {
      const logs = $('terminal-logs');
      if (logs) logs.scrollTop = logs.scrollHeight;
    }
  }
  window.saviaToggleChat = function (force) {
    const isOpen = transcript && !transcript.classList.contains('hidden-chat');
    setTranscript(typeof force === 'boolean' ? force : !isOpen);
  };
  if (chatBtn) chatBtn.addEventListener('click', function () { playAudio('click'); window.saviaToggleChat(); });
  const chatClose = $('btn-chat-close');
  if (chatClose) chatClose.addEventListener('click', function () { setTranscript(false); });
  setTranscript((function () { try { return localStorage.getItem('savia-chat-open') === '1'; } catch (e) { return false; } })());

  // ── Comandi della barra ─────────────────────────────────────────────
  if (micBtn) micBtn.addEventListener('click', function () {
    if (typeof window.saviaPushToTalk === 'function') window.saviaPushToTalk();
  });

  function stopEverything() {
    if (typeof window.saviaAbortResponse === 'function') window.saviaAbortResponse();
    if (typeof window.saviaStopSpeaking === 'function') window.saviaStopSpeaking();
  }
  const stopBtn = $('btn-stop');
  if (stopBtn) stopBtn.addEventListener('click', stopEverything);

  const speakBtn = $('btn-auto-speak');
  function syncAutoSpeak() {
    if (!speakBtn) return;
    const on = typeof autoSpeak !== 'undefined' ? !!autoSpeak : true;
    speakBtn.classList.toggle('active', on);
    speakBtn.setAttribute('aria-pressed', String(on));
    const icon = speakBtn.querySelector('i');
    if (icon) icon.className = on ? 'fas fa-volume-high' : 'fas fa-volume-xmark';
  }
  if (speakBtn) speakBtn.addEventListener('click', function () {
    playAudio('click');
    if (typeof window.saviaToggleAutoSpeak === 'function') window.saviaToggleAutoSpeak();
    syncAutoSpeak();
  });
  document.addEventListener('savia-autospeak-changed', syncAutoSpeak);
  syncAutoSpeak();

  // ── Tastiera ────────────────────────────────────────────────────────
  function isTyping(el) {
    if (!el) return false;
    const tag = el.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable || !!(el.closest && el.closest('.monaco-editor'));
  }

  document.addEventListener('keydown', function (e) {
    const settingsOpen = !!(window.saviaSettings && window.saviaSettings.isOpen());
    const onStage = stage && !stage.classList.contains('hidden');

    if (e.key === 'Escape') {
      if (settingsOpen) { window.saviaSettings.close(); return; }
      if (responding || speaking) { stopEverything(); return; }
      if (transcript && !transcript.classList.contains('hidden-chat')) setTranscript(false);
      else if (document.activeElement === input) input.blur();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key === ',') { e.preventDefault(); if (window.saviaSettings) window.saviaSettings.toggle(); return; }
    if ((e.ctrlKey || e.metaKey) && (e.key === 't' || e.key === 'T') && onStage) { e.preventDefault(); window.saviaToggleChat(); return; }
    if (settingsOpen || !onStage || e.ctrlKey || e.metaKey || e.altKey) return;

    const el = document.activeElement;
    if (isTyping(el)) return;
    if (e.key === '/') { e.preventDefault(); if (input) input.focus(); return; }
    if (e.code === 'Space' && !e.repeat) {
      // un pulsante raggiunto con Tab conserva il suo Spazio
      if (el && el.tagName === 'BUTTON' && el.matches(':focus-visible')) return;
      e.preventDefault();
      if (typeof window.saviaPushToTalk === 'function') window.saviaPushToTalk();
    }
  });

  refresh();
})();

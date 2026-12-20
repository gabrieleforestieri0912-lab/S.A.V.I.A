/**
 * S.A.V.I.A - Voce nelle finestre secondarie
 *
 * Un pulsante microfono "tocca e parla": registra una frase, la trascrive
 * con Whisper sul PC (LocalSTT) e la inoltra alla finestra principale, che
 * la esegue sapendo da quale pagina arriva.
 *
 * L'ascolto continuo con parola di attivazione resta alla finestra
 * principale: qui il microfono si apre solo mentre il pulsante è acceso,
 * così la stessa frase non viene mai eseguita due volte.
 */
(function () {
  'use strict';

  if (!window.electronAPI || !window.electronAPI.sendVoiceFromPage) return;

  const page = (window.location.pathname.split('/').pop() || '').toLowerCase();
  if (page === 'index.html' || page === '' || page === '/') return;

  const STT = window.LocalSTT;
  if (!STT || !STT.supported || !STT.supported()) return;

  const LISTEN_TIMEOUT_MS = 10000;
  let fab = null;
  let active = false;
  let timer = null;

  // "Savia, apri il terminale" → "apri il terminale"
  function stripWakeWord(text) {
    return String(text || '')
      .replace(/^\s*(?:hey|ehi|ei|ok|okay|ciao)?[\s,]*(?:savia|sabia|xavia|zavia|savvia)[\s,.!?:;-]*/i, '')
      .trim();
  }

  let label = null;
  let bars = [];
  let raf = 0;
  let heardTimer = null;

  // idle: solo il microfono · listening: si allarga, mostra il livello ·
  // heard: mostra la frase capita mentre la inoltra · error: dice cosa fare
  function show(state, text) {
    if (!fab) return;
    fab.dataset.state = state;
    label.textContent = text || '';
    fab.setAttribute('aria-label', state === 'listening' ? 'Ti ascolto. Tocca per annullare' : 'Parla a Savia');
    fab.title = state === 'listening' ? 'Tocca per annullare' : 'Tocca e parla';
    cancelAnimationFrame(raf);
    if (state === 'listening') meter();
  }

  function meter() {
    let v = 0;
    try { v = Math.min(1, Math.sqrt(Math.max(0, STT.level ? STT.level() : 0)) * 2.6); } catch (e) { /* ignore */ }
    bars.forEach(function (bar, i) {
      const k = 0.55 + 0.45 * Math.sin(Date.now() / 140 + i * 1.7);
      bar.style.transform = 'scaleY(' + Math.max(0.18, v * k).toFixed(3) + ')';
    });
    raf = requestAnimationFrame(meter);
  }

  function stop(state, text) {
    active = false;
    clearTimeout(timer);
    try { STT.stop(); } catch (e) { /* ignore */ }
    clearTimeout(heardTimer);
    if (state) {
      show(state, text);
      heardTimer = setTimeout(function () { show('idle'); }, state === 'error' ? 4000 : 2600);
    } else show('idle');
  }

  function start() {
    if (active) return;
    active = true;
    clearTimeout(heardTimer);
    show('listening', 'Ti ascolto…');
    STT.ensureModel().catch(function () { /* lo segnala la finestra principale */ });
    STT.start({
      onUtterance: function (text) {
        if (!active) return;
        const command = stripWakeWord(text);
        if (command.length > 1) {
          window.electronAPI.sendVoiceFromPage({ command: command, page: page });
          stop('heard', '«' + command + '»');
        }
      },
      onSpeechStart: function () { clearTimeout(timer); timer = setTimeout(function () { stop(); }, 25000); },
      onError: function () { stop('error', 'Non sento il microfono'); }
    }).then(function (ok) {
      if (ok === false) { stop('error', 'Non sento il microfono'); return; }
      if (STT.setGate) STT.setGate('open');
      clearTimeout(timer);
      timer = setTimeout(function () { stop('error', 'Non ho sentito niente'); }, LISTEN_TIMEOUT_MS);
    }).catch(function () { stop('error', 'Non sento il microfono'); });
  }

  function createFab() {
    if (fab) return;
    fab = document.createElement('button');
    fab.id = 'savia-page-voice-fab';
    fab.type = 'button';
    fab.innerHTML = '<i class="fas fa-microphone" aria-hidden="true"></i>'
      + '<span class="pv-bars" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></span>'
      + '<span class="pv-label" aria-live="polite"></span>';
    label = fab.querySelector('.pv-label');
    bars = Array.from(fab.querySelectorAll('.pv-bars i'));
    fab.addEventListener('click', function () { if (active) stop(); else start(); });
    document.body.appendChild(fab);
    show('idle');
  }

  window.addEventListener('beforeunload', stop);

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', createFab);
  else createFab();
})();

// ── Apertura scheda/finestra: attiva le animazioni (html.savia-open)
// quando la finestra diventa visibile → l'entrata è visibile in ogni pagina.
(function () {
  function triggerOpenAnim() {
    var root = document.documentElement;
    root.classList.remove('savia-open');
    void root.offsetWidth;
    root.classList.add('savia-open');
  }
  function onVisible() {
    if (document.visibilityState === 'visible') triggerOpenAnim();
  }
  document.addEventListener('visibilitychange', onVisible);
  if (document.visibilityState === 'visible') {
    if (document.readyState === 'complete') {
      setTimeout(triggerOpenAnim, 60);
    } else {
      window.addEventListener('load', function () { setTimeout(triggerOpenAnim, 60); });
    }
  }
})();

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

  function paint() {
    if (!fab) return;
    const color = active ? '#fff1c9' : '#ffab2e';
    fab.style.borderColor = color;
    fab.style.color = active ? '#1a0d02' : color;
    fab.style.background = active ? '#ffc552' : 'rgba(10,8,6,0.88)';
    fab.style.boxShadow = active ? '0 0 0 5px rgba(255,197,82,0.18), 0 0 24px rgba(255,154,31,0.6)' : '0 0 10px rgba(255,171,46,0.25)';
    fab.title = active ? 'Ti ascolto… tocca per annullare' : 'Tocca e parla a Savia';
  }

  function stop() {
    active = false;
    clearTimeout(timer);
    try { STT.stop(); } catch (e) { /* ignore */ }
    paint();
  }

  function start() {
    if (active) return;
    active = true;
    paint();
    STT.ensureModel().catch(function () { /* lo segnala la finestra principale */ });
    STT.start({
      onUtterance: function (text) {
        if (!active) return;
        const command = stripWakeWord(text);
        if (command.length > 1) {
          window.electronAPI.sendVoiceFromPage({ command: command, page: page });
          stop();
        }
      },
      onSpeechStart: function () { clearTimeout(timer); timer = setTimeout(stop, 25000); },
      onError: function () { stop(); }
    }).then(function (ok) {
      if (ok === false) { stop(); return; }
      if (STT.setGate) STT.setGate('open');
      clearTimeout(timer);
      timer = setTimeout(stop, LISTEN_TIMEOUT_MS);
    }).catch(stop);
  }

  function createFab() {
    if (fab) return;
    fab = document.createElement('button');
    fab.id = 'savia-page-voice-fab';
    fab.type = 'button';
    fab.setAttribute('aria-label', 'Parla a Savia');
    fab.innerHTML = '<i class="fas fa-microphone"></i>';
    Object.assign(fab.style, {
      position: 'fixed', bottom: '20px', right: '20px',
      width: '44px', height: '44px', borderRadius: '50%',
      border: '1px solid #ffab2e',
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      cursor: 'pointer', zIndex: '99999', fontSize: '16px',
      transition: 'all 0.2s ease'
    });
    fab.addEventListener('click', function () { if (active) stop(); else start(); });
    document.body.appendChild(fab);
    paint();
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

/**
 * S.A.V.I.A — Azioni sul PC nell'HUD
 *  - scheda di conferma per le azioni rischiose (clic, Invio/Esc, oppure "sì"/"no" a voce)
 *  - file trovati cliccabili sotto i sottotitoli
 *  - ponte con la barra rapida (Alt+Spazio): esegue qui, mostra là
 */
(function () {
  'use strict';

  const api = window.electronAPI || {};
  const $ = (id) => document.getElementById(id);

  // ── Conferme ─────────────────────────────────────────────────────
  const card = $('hud-confirm');
  let pendingId = null;
  let lastUserVoice = false;

  document.addEventListener('savia-message', (e) => {
    if (e.detail && e.detail.role === 'user') lastUserVoice = !!e.detail.voice;
  });

  const YES = /^(s[iì]|si si|sì sì|esegui|eseguilo|conferma|confermo|confermato|procedi|vai|ok|okay|va bene|certo|fallo|d'accordo|affermativo|spegni|riavvia|svuota|sovrascrivi)\b/i;
  const NO = /^(no|annulla|lascia (stare|perdere)|non farlo|ferma|stop|negativo|aspetta|niente)\b/i;

  function parseAnswer(text) {
    const t = String(text || '').trim().toLowerCase().replace(/^(savia|sabia)[,\s]+/, '').replace(/[.!?]+$/, '');
    if (NO.test(t)) return false;
    if (YES.test(t)) return true;
    return null;
  }

  function answer(ok) {
    if (pendingId == null || !api.pcConfirmReply) return;
    api.pcConfirmReply(pendingId, !!ok);
  }

  window.saviaConfirm = { pending: () => pendingId != null, parseAnswer, answer };

  function open(req) {
    pendingId = req.id;
    if (card) {
      $('hud-confirm-title').textContent = req.title || 'Confermi?';
      const code = $('hud-confirm-code');
      code.hidden = !req.code;
      code.textContent = req.code ? (req.detail || '') : '';
      $('hud-confirm-detail').textContent = req.code ? '' : (req.detail || '');
      $('hud-confirm-yes').textContent = req.confirmLabel || 'Esegui';
      card.dataset.risk = req.risk || 'medium';
      card.hidden = false;
      requestAnimationFrame(() => card.classList.add('open'));
      $('hud-confirm-no').focus({ preventScroll: true });
    }
    if (typeof window.saviaSfx === 'function') window.saviaSfx('beep');
    // chi ha chiesto a voce riceve la domanda a voce
    if (lastUserVoice && typeof speakText === 'function') speakText(String(req.title || 'Confermi?') + ' Dimmi sì o no.');
    forward({ type: 'confirm', id: req.id, title: req.title, detail: req.detail, code: req.code, risk: req.risk, confirmLabel: req.confirmLabel });
    document.dispatchEvent(new CustomEvent('savia-confirm-open', { detail: req }));
  }

  function close(id) {
    if (pendingId !== id) return;
    pendingId = null;
    if (card) { card.classList.remove('open'); setTimeout(() => { if (pendingId == null) card.hidden = true; }, 180); }
    forward({ type: 'confirm-closed', id });
    document.dispatchEvent(new CustomEvent('savia-confirm-closed', { detail: { id } }));
  }

  if (api.onPcConfirm) api.onPcConfirm(open);
  if (api.onPcConfirmClosed) api.onPcConfirmClosed((d) => close(d && d.id));
  if (card) {
    $('hud-confirm-yes').addEventListener('click', () => answer(true));
    $('hud-confirm-no').addEventListener('click', () => answer(false));
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); answer(false); }
    });
  }

  // ── File trovati sotto i sottotitoli ─────────────────────────────
  const hits = $('hud-hits');
  let hitsTimer = null;
  function showHits(results) {
    if (!hits) return;
    clearTimeout(hitsTimer);
    hits.innerHTML = results.slice(0, 6).map((f, i) =>
      `<button type="button" class="file-hit" data-path="${escapeHtml(f.path)}" title="${escapeHtml(f.path)}  (Alt+clic: apri la cartella)"><b>${i + 1}</b>${escapeHtml(f.name)}</button>`
    ).join('');
    hits.hidden = false;
    hitsTimer = setTimeout(() => { hits.hidden = true; }, 45000);
  }
  document.addEventListener('savia-message', (e) => {
    const d = e.detail || {};
    if (d.role === 'user') { if (hits) hits.hidden = true; return; }
    if (d.results && d.results.length) showHits(d.results);
  });

  // ── Barra rapida ─────────────────────────────────────────────────
  let quick = false;

  // scorciatoie realmente registrate (quelle preferite possono essere già prese da altri programmi)
  const keysHtml = (acc) => String(acc || '').replace('Control', 'Ctrl').replace('Shift', 'Maiusc').replace('Space', 'Spazio')
    .split('+').map(k => '<kbd>' + escapeHtml(k) + '</kbd>').join('+');
  if (api.quickShortcut) api.quickShortcut().then((k) => {
    const quickEl = $('kb-quick'), talkEl = $('kb-talk'), line = $('kb-global');
    if (!k || (!k.open && !k.talk)) { if (line) line.hidden = true; return; }
    if (quickEl) quickEl.innerHTML = k.open ? keysHtml(k.open) : '—';
    if (talkEl) talkEl.innerHTML = k.talk ? keysHtml(k.talk) : '—';
  }).catch(() => {});

  function forward(payload) {
    if (quick && api.quickReply) api.quickReply(payload);
  }

  if (api.onQuickAsk) api.onQuickAsk((p) => {
    p = p || {};
    quick = true;
    if (p.mode === 'talk') {
      if (window.saviaVoice && window.saviaVoice.listen) window.saviaVoice.listen();
      else if (typeof window.saviaPushToTalk === 'function') window.saviaPushToTalk();
      return;
    }
    const text = String(p.text || '').trim();
    if (!text || typeof terminalForm === 'undefined') return;
    terminalInput.value = text;
    terminalForm.dispatchEvent(new CustomEvent('submit', { cancelable: true, detail: { isVoice: false, fromQuick: true } }));
  });

  document.addEventListener('savia-voice-state', (e) => forward({ type: 'state', state: e.detail && e.detail.state }));
  document.addEventListener('savia-voice-heard', (e) => forward({ type: 'heard', text: e.detail && e.detail.text, accepted: e.detail && e.detail.accepted }));
  document.addEventListener('savia-working', (e) => forward({ type: 'working', text: e.detail && e.detail.text }));
  document.addEventListener('savia-stream', (e) => forward({ type: 'stream', text: e.detail && e.detail.text }));
  document.addEventListener('savia-message', (e) => {
    const d = e.detail || {};
    forward({ type: 'message', role: d.role, text: d.text, results: d.results || null, action: d.action === true ? true : (d.role === 'savia' && !d.action ? false : undefined) });
  });
  document.addEventListener('savia-response-complete', (e) => {
    const d = e.detail || {};
    if (d.confirm) return;          // era il "sì" a una conferma: l'azione continua
    forward({ type: 'done', error: d.error || null });
    quick = false;
  });
})();

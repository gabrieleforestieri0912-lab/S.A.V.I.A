/**
 * S.A.V.I.A — Barra rapida
 * Scrivi o parla da qualunque programma; esegue la finestra principale,
 * qui si vedono suggerimenti, esito, risposta e conferme.
 */
(function () {
  'use strict';

  const api = window.electronAPI || {};
  const $ = (id) => document.getElementById(id);
  const q = $('q');
  const list = $('list');
  const replyEl = $('reply');
  const heardEl = $('heard');
  const hitsEl = $('hits');
  const statusText = $('status-text');
  const statusMs = $('status-ms');
  const confirmEl = $('confirm');

  const RECENT_KEY = 'savia-quick-recent';
  let items = [];
  let sel = 0;
  let suggestSeq = 0;
  let session = null;      // richiesta in corso: { text, t0, action, hidden }
  let confirmId = null;
  let hideTimer = null;

  const wait = (ms) => new Promise(r => setTimeout(r, ms));
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function setState(s) { document.body.dataset.state = s; }

  function fit() {
    requestAnimationFrame(() => { if (api.quickResize) api.quickResize(document.body.scrollHeight); });
  }

  function recents() {
    try { return JSON.parse(localStorage.getItem(RECENT_KEY) || '[]'); } catch (e) { return []; }
  }
  function saveRecent(text) {
    const r = recents().filter(x => x.toLowerCase() !== text.toLowerCase());
    r.unshift(text);
    try { localStorage.setItem(RECENT_KEY, JSON.stringify(r.slice(0, 30))); } catch (e) { /* ignore */ }
  }

  // ── Suggerimenti ─────────────────────────────────────────────────
  function isCommand(text) {
    return !!(window.SaviaIntents && window.SaviaIntents.parse(text));
  }

  async function suggest() {
    const text = q.value.trim();
    const seq = ++suggestSeq;
    let next = [];
    if (!text) {
      const r = recents().slice(0, 5).map(t => ({ label: t, run: t, icon: 'fa-clock-rotate-left', kind: isCommand(t) ? 'Esegui' : 'Chiedi' }));
      const ex = (window.SaviaIntents ? window.SaviaIntents.examples : []).filter(e => !r.some(x => x.run.toLowerCase() === e.toLowerCase())).slice(0, Math.max(0, 5 - r.length))
        .map(t => ({ label: t, run: t, icon: 'fa-wand-magic-sparkles', kind: 'Prova' }));
      next = r.concat(ex);
    } else {
      const command = isCommand(text);
      const primary = { label: text, run: text, icon: command ? 'fa-bolt' : 'fa-comment-dots', kind: command ? 'Esegui' : 'Chiedi a Savia' };
      next.push(primary);
      // nome secco di un'app ("spoti") → proponi di aprirla, e mettila prima
      if (!command && api.pcSuggest && text.split(/\s+/).length <= 3) {
        try {
          const res = await api.pcSuggest(text);
          if (seq !== suggestSeq) return;
          const apps = (res && res.apps || []).slice(0, 4).map(a => ({ label: 'Apri ' + a.name, run: 'apri ' + a.name, icon: 'fa-up-right-from-square', kind: 'App', score: a.score }));
          if (apps.length && apps[0].score >= 76) next = apps.concat(next);
          else next = next.concat(apps);
        } catch (e) { /* ignore */ }
      }
      const lower = text.toLowerCase();
      next = next.concat(recents().filter(t => t.toLowerCase() !== lower && t.toLowerCase().includes(lower)).slice(0, 3)
        .map(t => ({ label: t, run: t, icon: 'fa-clock-rotate-left', kind: isCommand(t) ? 'Esegui' : 'Chiedi' })));
    }
    if (seq !== suggestSeq) return;
    items = next.slice(0, 7);
    sel = 0;
    renderList();
  }

  function renderList() {
    list.innerHTML = items.map((it, i) =>
      `<button type="button" class="item${i === sel ? ' sel' : ''}" role="option" aria-selected="${i === sel}" data-i="${i}" tabindex="-1">` +
      `<i class="fas ${it.icon}"></i><span class="label">${esc(it.label)}</span><span class="kind">${esc(it.kind)}</span></button>`
    ).join('');
    fit();
  }

  list.addEventListener('mousedown', (e) => {
    const b = e.target.closest('.item');
    if (!b) return;
    e.preventDefault();
    execute(items[Number(b.dataset.i)].run);
  });

  // ── Esecuzione ───────────────────────────────────────────────────
  function enterAnswer(text, status) {
    clearTimeout(hideTimer);
    document.body.classList.add('answering');
    heardEl.textContent = text ? '«' + text + '»' : '';
    replyEl.textContent = '';
    replyEl.classList.remove('error');
    hitsEl.innerHTML = '';
    statusText.textContent = status;
    statusMs.textContent = '';
    closeConfirm();
    fit();
  }

  function leaveAnswer() {
    document.body.classList.remove('answering');
    session = null;
    setState('idle');
  }

  async function execute(text) {
    text = String(text || '').trim();
    if (!text) return;
    saveRecent(text);
    const plan = window.SaviaIntents ? window.SaviaIntents.parse(text) : null;
    session = { text, t0: performance.now(), action: !!plan, hidden: false };
    setState('working');
    enterAnswer(text, plan ? 'Eseguo' : 'Penso');
    q.value = '';
    // scrivere, premere tasti o toccare "questa finestra": prima si torna al programma di prima
    const needsTarget = plan && plan.steps.some(s => ['type', 'keys'].includes(s.action) ||
      (s.action === 'window' && s.args.op !== 'minimize_all') || (s.action === 'close_app' && s.args.name === 'questa'));
    if (needsTarget) { session.hidden = true; api.quickHide(); await wait(160); }
    api.quickAsk({ text });
  }

  function talk() {
    session = { text: '', t0: performance.now(), action: false, hidden: false, talk: true };
    setState('listening');
    enterAnswer('', 'Ti ascolto…');
    api.quickAsk({ mode: 'talk' });
  }

  // ── Esito dalla finestra principale ──────────────────────────────
  const VOICE_STATUS = { capturing: 'Ti ascolto…', wake_heard: 'Ti ascolto…', processing: 'Elaboro', speaking: 'Rispondo' };

  function finish(ok) {
    if (!session) return;
    const ms = Math.round(performance.now() - session.t0);
    statusMs.textContent = ms < 10000 ? ms + ' ms' : (ms / 1000).toFixed(1) + ' s';
    setState(ok ? 'done' : 'error');
    statusText.textContent = ok ? 'Fatto' : 'Non riuscito';
    const quick = session.action && ok && !hitsEl.children.length && !confirmId;
    session = null;
    fit();
    // un comando riuscito non ha bisogno di lettura: la barra si toglie di mezzo
    if (quick) hideTimer = setTimeout(() => { api.quickHide(); leaveAnswer(); }, 900);
  }

  if (api.onQuickReply) api.onQuickReply((m) => {
    if (!m || !m.type) return;
    if (m.type === 'confirm') { openConfirm(m); return; }
    if (m.type === 'confirm-closed') { if (confirmId === m.id) closeConfirm(); return; }
    if (!session) return;
    switch (m.type) {
      case 'state':
        if (session.talk && (m.state === 'capturing' || m.state === 'wake_heard')) { setState('listening'); statusText.textContent = 'Ti ascolto…'; }
        else if (VOICE_STATUS[m.state]) { setState('working'); statusText.textContent = VOICE_STATUS[m.state]; }
        else if (session.talk && !session.text && (m.state === 'wake_listen' || m.state === 'idle')) {
          statusText.textContent = 'Non ho sentito nulla';
          setState('error');
          session = null;
          hideTimer = setTimeout(() => { api.quickHide(); leaveAnswer(); }, 1400);
        }
        break;
      case 'heard':
        if (m.accepted !== false) { session.text = m.text; heardEl.textContent = '«' + m.text + '»'; session.action = isCommand(m.text); }
        break;
      case 'working':
        setState('working'); statusText.textContent = m.text || 'Eseguo';
        break;
      case 'stream':
        replyEl.textContent = m.text || '';
        replyEl.scrollTop = replyEl.scrollHeight;
        statusText.textContent = 'Rispondo';
        break;
      case 'message':
        if (m.role === 'user') break;
        if (m.text) { replyEl.textContent = m.text; replyEl.classList.toggle('error', m.role === 'error'); }
        if (m.results && m.results.length) renderHits(m.results);
        if (m.action === false) session.action = false;
        break;
      case 'done':
        finish(!m.error || m.error === 'cancelled');
        break;
    }
    fit();
  });

  function renderHits(results) {
    hitsEl.innerHTML = results.slice(0, 8).map((f, i) =>
      `<button type="button" class="hit" data-path="${esc(f.path)}" title="${esc(f.path)}"><b>${i + 1}</b>${esc(f.name)}<span>${esc(f.path)}</span></button>`
    ).join('');
  }

  hitsEl.addEventListener('click', (e) => {
    const b = e.target.closest('.hit');
    if (!b || !api.pcRun) return;
    api.pcRun(e.altKey ? { action: 'reveal', path: b.dataset.path } : { action: 'open_target', target: b.dataset.path });
    api.quickHide();
    leaveAnswer();
  });

  // ── Conferme ─────────────────────────────────────────────────────
  function openConfirm(req) {
    clearTimeout(hideTimer);
    if (!document.body.classList.contains('answering')) enterAnswer(session ? session.text : '', 'Serve una conferma');
    confirmId = req.id;
    $('c-title').textContent = req.title || 'Confermi?';
    const code = $('c-code');
    code.hidden = !req.code;
    code.textContent = req.code ? req.detail : '';
    $('c-detail').textContent = req.code ? '' : (req.detail || '');
    $('c-yes').textContent = req.confirmLabel || 'Esegui';
    confirmEl.classList.add('open');
    statusText.textContent = 'Serve una conferma';
    setState('working');
    fit();
    $('c-no').focus();
  }
  function closeConfirm() {
    confirmId = null;
    confirmEl.classList.remove('open');
    fit();
  }
  $('c-yes').addEventListener('click', () => { if (confirmId != null) api.pcConfirmReply(confirmId, true); closeConfirm(); });
  $('c-no').addEventListener('click', () => { if (confirmId != null) api.pcConfirmReply(confirmId, false); closeConfirm(); });

  // ── Tastiera ─────────────────────────────────────────────────────
  q.addEventListener('input', () => {
    if (document.body.classList.contains('answering') && !confirmId) leaveAnswer();
    suggest();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      if (confirmId != null) { api.pcConfirmReply(confirmId, false); closeConfirm(); return; }
      api.quickHide();
      return;
    }
    if (document.activeElement !== q) return;
    if (e.key === 'ArrowDown' && items.length) { e.preventDefault(); sel = (sel + 1) % items.length; renderList(); }
    else if (e.key === 'ArrowUp' && items.length) { e.preventDefault(); sel = (sel - 1 + items.length) % items.length; renderList(); }
    else if (e.key === 'Enter') {
      e.preventDefault();
      const text = q.value.trim();
      if (!text && !items.length) return;
      // con il testo scritto vince la voce selezionata (prima voce = il testo stesso)
      execute(items[sel] ? items[sel].run : text);
    } else if (e.key === 'Tab' && items[sel] && items[sel].run !== q.value) {
      e.preventDefault();
      q.value = items[sel].run;
      suggest();
    }
  });

  $('mic').addEventListener('click', talk);

  // ── Apertura ─────────────────────────────────────────────────────
  if (api.onQuickShow) api.onQuickShow((d) => {
    clearTimeout(hideTimer);
    document.body.classList.remove('shown');
    void document.body.offsetWidth;
    document.body.classList.add('shown');
    if (d && d.mode === 'talk') { talk(); return; }
    // una risposta ancora in corso resta visibile; altrimenti si riparte puliti
    if (!session && !confirmId) { leaveAnswer(); q.value = ''; suggest(); }
    q.focus();
    q.select();
    fit();
  });

  if (api.quickShortcut) api.quickShortcut().then((k) => {
    const parts = [];
    if (k && k.talk) parts.push('<kbd>' + esc(k.talk.replace('Control', 'Ctrl').replace('Shift', 'Maiusc').replace('Space', 'Spazio')) + '</kbd> parla');
    $('foot-keys').innerHTML = parts.join(' ');
  }).catch(() => {});

  document.body.classList.add('shown');
  suggest();
})();

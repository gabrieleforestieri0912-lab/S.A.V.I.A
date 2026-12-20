/**
 * S.A.V.I.A — Pannello Impostazioni
 * Ascolto (microfono, precisione, modalità), voce di SAVIA, nucleo AI,
 * interfaccia. Le chiavi salvate non vengono mai mostrate: si può solo
 * sostituirle.
 */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const drawer = $('settings-drawer');
  const scrim = $('settings-scrim');
  if (!drawer) return;

  const api = window.electronAPI || {};
  let open = false;
  let lastFocus = null;

  function setStatus(el, text, tone) {
    if (!el) return;
    el.textContent = text || '';
    el.className = 'set-status' + (tone ? ' ' + tone : '');
  }

  function fillSelect(sel, options, value) {
    if (!sel) return;
    sel.innerHTML = '';
    options.forEach(function (o) {
      const opt = document.createElement('option');
      opt.value = o.value;
      opt.textContent = o.label;
      sel.appendChild(opt);
    });
    if (value != null && options.some(o => o.value === value)) sel.value = value;
  }

  // ── Apertura / chiusura ─────────────────────────────────────────────
  function openDrawer(section) {
    if (!open) {
      open = true;
      lastFocus = document.activeElement;
      drawer.classList.add('open');
      drawer.setAttribute('aria-hidden', 'false');
      if (scrim) scrim.hidden = false;
      refreshAll();
      requestAnimationFrame(levelLoop);
    }
    const map = { listen: 0, voice: 1, ai: 2, ui: 3 };
    const target = drawer.querySelectorAll('.set-section')[map[section] || 0];
    if (target && section) target.scrollIntoView({ block: 'start' });
    const close = $('btn-settings-close');
    if (close) close.focus({ preventScroll: true });
  }

  function closeDrawer() {
    if (!open) return;
    open = false;
    drawer.classList.remove('open');
    drawer.setAttribute('aria-hidden', 'true');
    if (scrim) scrim.hidden = true;
    if (lastFocus && lastFocus.focus) { try { lastFocus.focus({ preventScroll: true }); } catch (e) { /* ignore */ } }
  }

  window.saviaSettings = {
    open: openDrawer,
    close: closeDrawer,
    toggle: () => (open ? closeDrawer() : openDrawer()),
    isOpen: () => open
  };

  const openBtn = $('btn-settings');
  if (openBtn) openBtn.addEventListener('click', () => window.saviaSettings.toggle());
  const closeBtn = $('btn-settings-close');
  if (closeBtn) closeBtn.addEventListener('click', closeDrawer);
  if (scrim) scrim.addEventListener('click', closeDrawer);

  // ── Ascolto ─────────────────────────────────────────────────────────
  const micSel = $('set-mic');
  const sttSel = $('set-stt-model');
  const sttStatus = $('set-stt-status');
  let sttBusy = '';

  async function refreshMics() {
    if (!micSel || !window.LocalSTT) return;
    const list = await window.LocalSTT.devices();
    let saved = '';
    try { saved = localStorage.getItem('savia-mic-device') || ''; } catch (e) { /* ignore */ }
    const options = [{ value: '', label: 'Predefinito del sistema' }].concat(
      list.filter(d => d.id && d.id !== 'default').map(d => ({ value: d.id, label: d.label.replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)\s*$/i, '') }))
    );
    fillSelect(micSel, options, options.some(o => o.value === saved) ? saved : '');
  }
  if (micSel) micSel.addEventListener('change', function () {
    try {
      if (micSel.value) localStorage.setItem('savia-mic-device', micSel.value);
      else localStorage.removeItem('savia-mic-device');
    } catch (e) { /* ignore */ }
    if (window.saviaVoice) window.saviaVoice.restartMic();
  });
  if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) {
    navigator.mediaDevices.addEventListener('devicechange', () => { if (open) refreshMics(); });
  }

  const engineOpts = Array.from(document.querySelectorAll('[data-stt-engine]'));
  const modelRow = $('set-stt-model-row');
  const wakeReqBtn = $('vc-wake-required-toggle');

  function showEngine(preferred) {
    engineOpts.forEach(function (b) { b.setAttribute('aria-checked', String(b.dataset.sttEngine === preferred)); });
    if (modelRow) modelRow.hidden = preferred !== 'local';
  }
  engineOpts.forEach(function (b) {
    b.addEventListener('click', async function () {
      if (!api.configSet) return;
      showEngine(b.dataset.sttEngine);
      try { await api.configSet({ sttEngine: b.dataset.sttEngine }); } catch (e) { /* lo stato lo dirà */ }
      refreshStt();
    });
    b.addEventListener('keydown', function (e) {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
      e.preventDefault();
      const next = engineOpts[(engineOpts.indexOf(b) + 1) % engineOpts.length];
      next.focus(); next.click();
    });
  });

  function showWakeRequired() {
    if (!wakeReqBtn || !window.saviaVoice) return;
    const on = !!window.saviaVoice.settings().wakeRequired;
    wakeReqBtn.classList.toggle('active', on);
    wakeReqBtn.setAttribute('aria-pressed', String(on));
  }
  if (wakeReqBtn) wakeReqBtn.addEventListener('click', function () {
    if (window.saviaVoice && window.saviaVoice.toggleWakeRequired) window.saviaVoice.toggleWakeRequired();
    showWakeRequired();
  });

  async function refreshStt() {
    if (!api.sttStatus) { setStatus(sttStatus, 'Riconoscimento vocale non disponibile in questa finestra.', 'bad'); return; }
    showWakeRequired();
    try {
      const s = await api.sttStatus();
      showEngine(s.preferred === 'cloud' ? 'cloud' : 'local');
      if (sttSel && s.model) {
        if (!Array.from(sttSel.options).some(o => o.value === s.model)) {
          const opt = document.createElement('option');
          opt.value = s.model; opt.textContent = s.model.split('/').pop();
          sttSel.appendChild(opt);
        }
        sttSel.value = s.model;
      }
      const v = window.saviaVoice ? window.saviaVoice.settings() : {};
      const mic = window.LocalSTT && window.LocalSTT.isRunning();
      const how = v.wakeRequired ? 'Inizia la frase con «Savia».' : 'Parlale e basta, senza chiamarla per nome.';
      if (s.preferred === 'cloud' && s.cloudBlocked) {
        setStatus(sttStatus, (/chiave/.test(s.cloudBlocked) ? 'Per l\'ascolto preciso serve la chiave ElevenLabs (qui sotto, in «Voce di Savia»).' : 'Ascolto preciso in pausa (' + s.cloudBlocked + ').') + ' Intanto ascolto sul computer.', 'warn');
      }
      else if (sttBusy && s.preferred !== 'cloud') setStatus(sttStatus, sttBusy, 'warn');
      else if (s.error && !s.ready) setStatus(sttStatus, 'Riconoscimento vocale non pronto: ' + s.error, 'bad');
      else if (!s.ready) setStatus(sttStatus, 'Preparo il riconoscimento vocale…', 'warn');
      else if (v.wakeActive && mic) setStatus(sttStatus, 'Ti ascolto. ' + how, 'ok');
      else if (v.wakeActive) setStatus(sttStatus, 'Il microfono non è aperto: controlla quello scelto qui sotto.', 'warn');
      else setStatus(sttStatus, 'Ascolto spento: premi Spazio o clicca la sfera per parlare.', '');
    } catch (e) { setStatus(sttStatus, 'Stato del riconoscimento non disponibile.', 'bad'); }
  }

  if (sttSel) sttSel.addEventListener('change', async function () {
    if (!api.configSet) return;
    sttBusy = 'Carico il nuovo modello vocale…';
    refreshStt();
    try {
      await api.configSet({ sttModel: sttSel.value });
      if (api.sttLoad) await api.sttLoad();
    } catch (e) { /* lo stato lo dirà */ }
    sttBusy = '';
    refreshStt();
  });

  document.addEventListener('savia-stt-status', function (e) {
    const d = e.detail || {};
    if (d.status === 'downloading') sttBusy = 'Scarico il modello vocale' + (d.progress != null ? ' · ' + Math.round(d.progress) + '%' : '…');
    else if (d.status === 'loading') sttBusy = 'Carico il modello vocale…';
    else sttBusy = '';
    if (open) refreshStt();
  });
  document.addEventListener('savia-voice-settings', () => { if (open) refreshStt(); });
  document.addEventListener('savia-voice-state', () => { if (open) refreshStt(); });

  const testBtn = $('set-voice-test');
  let testing = false;
  if (testBtn) testBtn.addEventListener('click', function () {
    if (typeof window.saviaPushToTalk !== 'function') return;
    testing = true;
    setStatus(sttStatus, 'Parla adesso: ti ascolto…', 'warn');
    window.saviaPushToTalk();
    setTimeout(function () { if (testing) { testing = false; refreshStt(); } }, 12000);
  });
  document.addEventListener('savia-voice-heard', function (e) {
    if (!testing || !e.detail || !e.detail.text) return;
    testing = false;
    setStatus(sttStatus, 'Ho sentito: «' + e.detail.text + '»', 'ok');
  });

  const levelBar = $('set-mic-level');
  function levelLoop() {
    if (!open) return;
    let v = 0;
    try { if (window.LocalSTT) v = Math.min(1, Math.sqrt(Math.max(0, window.LocalSTT.level())) * 2.6); } catch (e) { /* ignore */ }
    if (levelBar) levelBar.style.width = Math.round(v * 100) + '%';
    requestAnimationFrame(levelLoop);
  }

  // ── Voce di SAVIA ───────────────────────────────────────────────────
  const engineSel = $('set-tts-engine');
  const elVoiceSel = $('set-el-voice');
  const sysVoiceSel = $('set-sys-voice');
  const rate = $('set-tts-rate');
  const rateOut = $('set-tts-rate-out');
  const ttsStatus = $('set-tts-status');

  function refreshTts() {
    if (!window.SaviaTTS) return;
    const info = window.SaviaTTS.info();
    if (engineSel) engineSel.value = info.engine === 'system' ? 'system' : 'auto';

    const el = info.elevenLabs;
    const elRow = $('set-el-voice-row');
    if (elRow) elRow.style.display = el.hasKey && info.engine !== 'system' ? '' : 'none';
    if (elVoiceSel && document.activeElement !== elVoiceSel) {
      fillSelect(elVoiceSel, el.voices.map(v => ({ value: v.id, label: v.name + (v.accent ? ' · ' + v.accent : '') })), el.voiceId);
    }
    if (sysVoiceSel && document.activeElement !== sysVoiceSel) {
      const chosen = (function () { try { return localStorage.getItem('tts-sys-voice') || ''; } catch (e) { return ''; } })();
      const opts = [{ value: '', label: 'Automatica' }].concat(info.system.voices.map(v => ({ value: v.name, label: v.name.replace(/^Microsoft\s+/, '').split(' - ')[0] + ' (' + v.lang + ')' })));
      fillSelect(sysVoiceSel, opts, chosen);
    }
    if (rate && document.activeElement !== rate) rate.value = info.rate;
    if (rateOut) rateOut.textContent = (+info.rate).toFixed(2).replace(/0$/, '') + '×';

    const keyInput = $('set-el-key');
    if (keyInput) keyInput.placeholder = el.hasKey ? 'Chiave salvata: incolla qui per cambiarla' : 'Incolla la chiave ElevenLabs';

    if (info.active === 'elevenlabs') setStatus(ttsStatus, '', '');
    else if (info.engine === 'system') setStatus(ttsStatus, '', '');
    else if (!el.hasKey) setStatus(ttsStatus, 'Senza chiave ElevenLabs parlo con la voce del sistema.', '');
    else setStatus(ttsStatus, 'La voce naturale non risponde' + (el.blockedReason ? ' (' + el.blockedReason + ')' : '') + ': per ora uso la voce del sistema.', 'warn');
  }
  document.addEventListener('savia-tts-engine', () => { if (open) refreshTts(); });

  if (engineSel) engineSel.addEventListener('change', () => window.SaviaTTS.configure({ engine: engineSel.value }));
  if (elVoiceSel) elVoiceSel.addEventListener('change', () => { if (elVoiceSel.value) window.SaviaTTS.configure({ elVoiceId: elVoiceSel.value }); });
  if (sysVoiceSel) sysVoiceSel.addEventListener('change', () => window.SaviaTTS.configure({ sysVoiceName: sysVoiceSel.value }));
  if (rate) rate.addEventListener('input', function () {
    if (rateOut) rateOut.textContent = (+rate.value).toFixed(2).replace(/0$/, '') + '×';
  });
  if (rate) rate.addEventListener('change', () => window.SaviaTTS.configure({ rate: +rate.value }));

  const elKeySave = $('set-el-key-save');
  if (elKeySave) elKeySave.addEventListener('click', function () {
    const keyInput = $('set-el-key');
    const value = keyInput ? keyInput.value.trim() : '';
    if (!value) { setStatus(ttsStatus, 'Incolla prima la chiave ElevenLabs.', 'warn'); return; }
    window.SaviaTTS.configure({ elKey: value });
    keyInput.value = '';
    setStatus(ttsStatus, 'Chiave salvata: verifico le voci…', 'warn');
  });

  const ttsTest = $('set-tts-test');
  if (ttsTest) ttsTest.addEventListener('click', function () {
    window.SaviaTTS.stop();
    window.SaviaTTS.speak('Sistemi vocali operativi, sir. Questa è la mia voce.');
  });

  // ── Nucleo AI ───────────────────────────────────────────────────────
  const presetSel = $('set-ai-preset');
  const urlInput = $('set-ai-url');
  const keyInput = $('set-ai-key');
  const localToggle = $('set-ai-local');
  const aiStatus = $('set-ai-status');
  const modelSel = $('model-select');
  let localFallback = true;

  function presetIdFor(url) {
    const presets = window.saviaAi ? window.saviaAi.presets : {};
    return Object.keys(presets).find(id => presets[id].baseUrl === url) || 'custom';
  }

  function setToggle(btn, on) {
    if (!btn) return;
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-pressed', String(on));
  }

  function refreshAi() {
    if (!window.saviaAi) return;
    const s = window.saviaAi.state();
    const presets = window.saviaAi.presets;
    if (presetSel && document.activeElement !== presetSel) {
      const opts = Object.keys(presets).map(id => ({ value: id, label: presets[id].label })).concat([{ value: 'custom', label: 'Altro (compatibile OpenAI)' }]);
      fillSelect(presetSel, opts, presetIdFor(s.baseUrl));
    }
    if (urlInput && document.activeElement !== urlInput) urlInput.value = s.baseUrl;
    if (keyInput) keyInput.placeholder = s.hasKey ? 'Chiave salvata (…' + s.keyTail + '): incolla qui per cambiarla' : 'Incolla la chiave API';
    localFallback = s.localFallback;
    setToggle(localToggle, localFallback);
    renderAiStatus();
  }

  function renderAiStatus(detail) {
    if (!window.saviaAi) return;
    const s = window.saviaAi.state();
    const bridge = $('system-bridge-status');
    const kind = (detail && detail.kind) || (bridge && bridge.dataset.state) || '';
    const model = String(s.activeModel || '').replace(':free', '');
    if (kind === 'online') setStatus(aiStatus, 'Collegato a ' + s.label + ' · ' + model + '.', 'ok');
    else if (kind === 'local') setStatus(aiStatus, 'Il fornitore non risponde: sto usando il modello locale ' + model + '. Torno al fornitore appena riparte.', 'warn');
    else if (kind === 'nokey') setStatus(aiStatus, 'Manca la chiave API: incollala qui sotto e salva.', 'bad');
    else if (kind === 'offline') setStatus(aiStatus, 'Il fornitore non risponde e non c\'è un modello locale disponibile.', 'bad');
    else setStatus(aiStatus, 'Verifica del collegamento in corso…', '');
  }
  document.addEventListener('savia-ai-status', function (e) { if (open) renderAiStatus(e.detail); });

  if (presetSel) presetSel.addEventListener('change', function () {
    const p = window.saviaAi.presets[presetSel.value];
    if (p && urlInput) urlInput.value = p.baseUrl;
    else if (urlInput) { urlInput.value = ''; urlInput.focus(); }
  });
  if (urlInput) urlInput.addEventListener('input', function () {
    if (presetSel) presetSel.value = presetIdFor(urlInput.value.trim().replace(/\/+$/, ''));
  });
  if (localToggle) localToggle.addEventListener('click', function () {
    localFallback = !localFallback;
    setToggle(localToggle, localFallback);
  });

  const aiSave = $('set-ai-save');
  if (aiSave) aiSave.addEventListener('click', async function () {
    const s = window.saviaAi.state();
    const baseUrl = (urlInput ? urlInput.value : '').trim().replace(/\/+$/, '');
    const newKey = keyInput ? keyInput.value.trim() : '';
    if (!/^https?:\/\//i.test(baseUrl)) { setStatus(aiStatus, 'L\'indirizzo deve iniziare con http:// o https://', 'bad'); return; }

    const changed = baseUrl !== s.baseUrl;
    const isLocal = /\/\/(127\.0\.0\.1|localhost)[:/]/i.test(baseUrl);
    // la chiave salvata appartiene al fornitore precedente: non va spedita a un altro
    if (changed && !newKey && !isLocal) {
      setStatus(aiStatus, 'Hai cambiato fornitore: incolla la sua chiave API prima di salvare.', 'bad');
      if (keyInput) keyInput.focus();
      return;
    }

    const patch = { baseUrl, localFallback };
    if (newKey) patch.apiKey = newKey;
    else if (changed && isLocal) patch.apiKey = '';
    const preset = window.saviaAi.presets[presetIdFor(baseUrl)];
    if (changed) patch.model = preset ? preset.defaultModel : (modelSel && modelSel.value) || s.model;
    else if (modelSel && modelSel.value) patch.model = modelSel.value;

    aiSave.disabled = true;
    setStatus(aiStatus, 'Salvo e verifico il collegamento…', 'warn');
    try { await window.saviaAi.save(patch); } catch (e) { /* lo stato lo dirà */ }
    aiSave.disabled = false;
    if (keyInput) keyInput.value = '';
    refreshAi();
  });

  // personalità (agenti)
  const agentSel = $('agent-select');
  if (agentSel && typeof AGENTS !== 'undefined') {
    fillSelect(agentSel, Object.keys(AGENTS).map(id => ({ value: id, label: id === 'auto' ? 'Automatica' : (AGENTS[id].name || id) })),
      typeof currentAgentId !== 'undefined' ? currentAgentId : 'auto');
    agentSel.addEventListener('change', function () {
      if (typeof setActiveAgent === 'function') setActiveAgent(agentSel.value);
      const agent = AGENTS[agentSel.value];
      if (typeof addTickerEvent === 'function') addTickerEvent('agent', 'Personalità: ' + (agentSel.value === 'auto' || !agent ? 'automatica' : agent.name));
    });
  }

  // ── Interfaccia ─────────────────────────────────────────────────────
  const soundBtn = $('btn-sound');
  if (soundBtn) soundBtn.addEventListener('click', function () {
    // lo stato lo cambia telemetry.js: qui solo l'attributo per i lettori di schermo
    setTimeout(() => soundBtn.setAttribute('aria-pressed', String(soundBtn.classList.contains('active'))), 0);
  });

  function refreshAll() {
    refreshMics();
    refreshStt();
    refreshTts();
    refreshAi();
  }
})();

/**
 * S.A.V.I.A - Cognitive Bridge & Chat Terminal Module
 *
 * Chat, collegamento al provider AI (con riserva locale), stand-by.
 * La sintesi vocale vive in tts.js (window.SaviaTTS).
 */

const terminalLogs = document.getElementById('terminal-logs');
const terminalInput = document.getElementById('terminal-input');
const terminalForm = document.getElementById('terminal-input-form');
const typingIndicator = document.getElementById('typing-indicator');
const systemBridgeStatus = document.getElementById('system-bridge-status');
const aiStatusDot = document.getElementById('ai-status-dot');
const aiStatusText = document.getElementById('ai-status-text');

// Iniziare a scrivere zittisce la risposta in corso
terminalInput.addEventListener('input', () => {
  if (window.SaviaTTS && window.SaviaTTS.isSpeaking()) stopSpeaking();
});

// ── Provider AI (OpenAI-compatible) ─────────────────────────────────
// Primario configurabile (savia-config.json: aiBaseUrl / aiApiKey /
// activeModel; i vecchi campi xkiro* restano letti). Se non risponde e sul
// PC c'è Ollama, si passa da soli al cervello locale e si torna al primario
// appena è di nuovo raggiungibile.
const AI_PRESETS = {
  xkiro:      { label: 'xKiro',           baseUrl: 'https://api.xkiro.com/v1',     defaultModel: 'qwen/qwen3.7-max:free' },
  openrouter: { label: 'OpenRouter',      baseUrl: 'https://openrouter.ai/api/v1', defaultModel: 'openrouter/auto' },
  openai:     { label: 'OpenAI',          baseUrl: 'https://api.openai.com/v1',    defaultModel: 'gpt-4o-mini' },
  ollama:     { label: 'Ollama (locale)', baseUrl: 'http://127.0.0.1:11434/v1',    defaultModel: 'llama3' }
};

const aiState = {
  baseUrl: AI_PRESETS.xkiro.baseUrl,
  apiKey: '',
  local: null,          // { baseUrl, apiKey, model } quando la riserva locale è pronta
  usingLocal: false,
  localFallback: true,
  lastLocalTry: 0
};

function presetFor(url) {
  return Object.values(AI_PRESETS).find(p => p.baseUrl === url) || null;
}

function getDefaultModel() {
  const preset = presetFor(aiState.baseUrl);
  return preset ? preset.defaultModel : 'qwen/qwen3.7-max:free';
}

function isLocalUrl(url) { return /\/\/(127\.0\.0\.1|localhost)[:/]/i.test(String(url || '')); }

function primaryKey() {
  return aiState.apiKey || (isLocalUrl(aiState.baseUrl) ? 'ollama' : '');
}

function getAiBaseUrl() {
  return aiState.usingLocal && aiState.local ? aiState.local.baseUrl : aiState.baseUrl;
}

function getAiApiKey() {
  if (aiState.usingLocal && aiState.local) return aiState.local.apiKey;
  return primaryKey();
}

function setAiApiKey(v) {
  aiState.apiKey = v || '';
  xkiroApiKey = aiState.apiKey;       // alias storici (shared.js)
  openrouterApiKey = aiState.apiKey;
}

function setAiBaseUrl(v) {
  aiState.baseUrl = String(v || AI_PRESETS.xkiro.baseUrl).trim().replace(/\/+$/, '');
  xkiroBaseUrl = aiState.baseUrl;
  openrouterBaseUrl = aiState.baseUrl;
}

function aiProviderLabel() {
  if (aiState.usingLocal) return 'Locale';
  const preset = presetFor(aiState.baseUrl);
  if (preset) return preset.label.replace(' (locale)', '');
  try { return new URL(aiState.baseUrl).hostname.replace(/^api\./, ''); } catch (e) { return 'AI'; }
}

let activeModel = localStorage.getItem('savia-model') || 'qwen/qwen3.7-max:free';

function getActiveModel() {
  if (aiState.usingLocal && aiState.local) return aiState.local.model;
  return activeModel || getDefaultModel();
}

function shortModelName(m) {
  return String(m || '').replace(':free', '').replace(':latest', '').split('/').pop();
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// Toglie dalla risposta ciò che non va mostrato né letto
function cleanAiText(text) {
  return String(text || '')
    .replace(/<think>[\s\S]*?(<\/think>|$)/gi, '')
    .replace(/^\s*\[(PC|SHELL|FILE|TOOL|CMD)\][^\n]*(\n|$)/gim, '')
    .replace(/(^|\n)\s*\[[A-Za-z]{0,4}$/, '$1')
    .replace(/\[ACTION:\w+\]/gi, '')
    .replace(/<\|.*?\|>/g, '');
}

function formatAiHtml(text) {
  return escapeHtml(text).replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>');
}

async function loadRuntimeConfig() {
  try {
    if (window.electronAPI && window.electronAPI.configGet) {
      const cfg = await window.electronAPI.configGet();
      if (cfg) {
        setAiBaseUrl(cfg.aiBaseUrl || cfg.xkiroBaseUrl || AI_PRESETS.xkiro.baseUrl);
        setAiApiKey(cfg.aiApiKey || cfg.xkiroApiKey || cfg.openrouterApiKey || '');
        if (cfg.activeModel) activeModel = cfg.activeModel;
        if (cfg.localFallback === false) aiState.localFallback = false;
      }
    }
  } catch (e) { /* ignore */ }
  aiProvider = aiProviderLabel().toLowerCase();
  if (!activeModel || activeModel === 'mistral' || activeModel === 'claude-sonnet-4-5' || activeModel === 'nvidia/nemotron-3.5-lightning:free') {
    activeModel = getDefaultModel();
  }
  localStorage.setItem('savia-model', activeModel);
}

// Salva il provider scelto dal pannello Impostazioni e riverifica il ponte
async function saveAiProvider({ baseUrl, apiKey, model, localFallback } = {}) {
  if (typeof baseUrl === 'string' && baseUrl.trim()) setAiBaseUrl(baseUrl);
  if (typeof apiKey === 'string') { setAiApiKey(apiKey.trim()); aiState.rejectedKey = null; }
  if (model) activeModel = model;
  if (typeof localFallback === 'boolean') aiState.localFallback = localFallback;
  aiState.usingLocal = false;
  localStorage.setItem('savia-model', activeModel);
  if (window.electronAPI && window.electronAPI.configSet) {
    try {
      await window.electronAPI.configSet({ aiBaseUrl: aiState.baseUrl, aiApiKey: aiState.apiKey, activeModel, localFallback: aiState.localFallback });
    } catch (e) { /* ignore */ }
  }
  lastBridgeState = null;
  aiState.lastLocalTry = 0;
  await checkAiBridge();
  await refreshModelList();
  applyModelToUI();
  return window.saviaAi.state();
}

window.saviaAi = {
  presets: AI_PRESETS,
  state: () => ({
    baseUrl: aiState.baseUrl, hasKey: !!aiState.apiKey, keyTail: aiState.apiKey ? aiState.apiKey.slice(-4) : '',
    model: activeModel, activeModel: getActiveModel(),
    usingLocal: aiState.usingLocal, localFallback: aiState.localFallback,
    online: aiOnline, label: aiProviderLabel()
  }),
  save: saveAiProvider,
  recheck: () => { lastBridgeState = null; return checkAiBridge(); }
};

// Popola il selettore modello con i modelli del provider (GET /models)
async function refreshModelList() {
  const sel = document.getElementById('model-select');
  if (!sel) return;
  const fill = (models) => {
    sel.innerHTML = '';
    for (const m of models) {
      const o = document.createElement('option');
      o.value = m; o.textContent = m;
      sel.appendChild(o);
    }
    sel.value = activeModel;
  };
  const key = primaryKey();
  // con il fornitore giù (o senza chiave) l'elenco non è interrogabile
  if (!key || !aiOnline || aiState.usingLocal) { fill([activeModel]); return; }
  try {
    const res = await fetch(`${aiState.baseUrl}/models`, { headers: { 'Authorization': `Bearer ${key}` } });
    if (!res.ok) { fill([activeModel]); return; }
    const data = await res.json();
    const all = (data.data || []).map(m => m.id).filter(Boolean);
    if (!all.length) { fill([activeModel]); return; }
    const preferred = ['qwen/qwen3.7-max:free', 'qwen/qwen3.8-max:free', 'openai/gpt-5.6-sol', 'z-ai/glm-5.2'];
    const models = [...preferred.filter(m => all.includes(m)), ...all.filter(m => !preferred.includes(m))];
    if (!models.includes(activeModel)) activeModel = models.includes(getDefaultModel()) ? getDefaultModel() : models[0];
    fill(models);
    localStorage.setItem('savia-model', activeModel);
  } catch (e) { fill([activeModel]); }
}

function applyModelToUI() {
  const sel = document.getElementById('model-select');
  if (sel && sel.querySelector(`option[value="${CSS.escape(activeModel)}"]`)) sel.value = activeModel;
  const modelInfo = document.getElementById('chat-model-info');
  if (modelInfo) { modelInfo.textContent = aiOnline ? shortModelName(getActiveModel()) : ''; modelInfo.style.color = ''; }
  const modelStatus = document.getElementById('model-status-text');
  if (modelStatus) modelStatus.textContent = getActiveModel();
  document.dispatchEvent(new CustomEvent('savia-ai-status', { detail: window.saviaAi.state() }));
}

if (document.getElementById('model-select')) {
  document.getElementById('model-select').addEventListener('change', function () {
    activeModel = this.value || getDefaultModel();
    localStorage.setItem('savia-model', activeModel);
    if (window.electronAPI && window.electronAPI.configSet) {
      window.electronAPI.configSet({ activeModel }).catch(() => {});
    }
    applyModelToUI();
    addTickerEvent('agent', `Modello AI: ${activeModel}`);
  });
}

let welcomeSent = sessionStorage.getItem('savia-welcome-sent') === 'true';
// Flag condivisi per evitare il doppio saluto (benvenuto AI / saluto locale)
window.__saviaWelcomeFirstSentence = false; // true quando il benvenuto AI ha iniziato ad arrivare
window.__saviaLocalGreetingSpoken = false;  // true quando è stato pronunciato il saluto locale

function formatTimestamp() {
  const now = new Date();
  return `[${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}]`;
}

function appendLogMessage(sender, text, type) {
  const msgEl = document.createElement('div');
  msgEl.className = `log-message ${type}`;

  const stampEl = document.createElement('span');
  stampEl.className = 'log-timestamp';
  stampEl.textContent = formatTimestamp();

  const senderEl = document.createElement('span');
  senderEl.className = 'log-sender';
  senderEl.textContent = `[${sender.toUpperCase()}]:`;

  const textEl = document.createElement('span');
  textEl.className = 'log-text';
  textEl.innerHTML = text;

  msgEl.appendChild(stampEl);
  msgEl.appendChild(senderEl);
  msgEl.appendChild(textEl);

  terminalLogs.appendChild(msgEl);
  terminalLogs.scrollTop = terminalLogs.scrollHeight;
  return textEl;
}

// ── Stato del ponte AI ──────────────────────────────────────────────
let lastBridgeState = null;
let bridgeChecking = null;

function setBridgeUi(kind, text, detail) {
  // kind: online | local | offline | nokey
  const colors = { online: 'var(--accent-cyan)', local: 'var(--accent-gold)', offline: 'var(--accent-red)', nokey: 'var(--accent-gold)' };
  const up = kind === 'online' || kind === 'local';
  if (systemBridgeStatus) {
    systemBridgeStatus.textContent = text;
    systemBridgeStatus.style.color = colors[kind];
    systemBridgeStatus.dataset.state = kind;
  }
  if (aiStatusDot) aiStatusDot.className = 'item-status ' + (up ? 'online' : 'offline');
  if (aiStatusText) aiStatusText.textContent = text.toLowerCase();
  if (svcCognitive) {
    setServiceStatus(svcCognitive, up ? 'online' : (kind === 'nokey' ? 'warning' : 'offline'));
    const desc = svcCognitive.querySelector('.item-desc');
    if (desc) { desc.textContent = detail || text; desc.style.color = colors[kind]; }
  }
  const initLog = document.getElementById('initialization-log');
  if (initLog) initLog.textContent = detail || text;
  document.dispatchEvent(new CustomEvent('savia-ai-status', { detail: Object.assign({ kind, text, detail: detail || text }, window.saviaAi.state()) }));
}

async function probeModels(baseUrl, key, ms) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms || 6000);
  try {
    const res = await fetch(`${baseUrl}/models`, { method: 'GET', headers: { 'Authorization': `Bearer ${key}` }, signal: ctrl.signal });
    return res.ok;
  } catch (e) {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

// Ollama scarica il modello dopo 5 minuti: la domanda dopo una pausa ripartirebbe a freddo.
// Lo si tiene in memoria 30 minuti dall'ultimo uso (si libera da solo quando SAVIA non serve).
let lastWarmAt = 0;
function keepLocalWarm(force) {
  if (!aiState.local || (!force && Date.now() - lastWarmAt < 60000)) return;
  lastWarmAt = Date.now();
  const base = aiState.local.baseUrl.replace(/\/v1\/?$/, '');
  fetch(`${base}/api/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: aiState.local.model, keep_alive: '30m' })
  }).catch(() => {});
}

async function validateKey(key) {
  try {
    const res = await fetch(`${aiState.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${key}` },
      body: JSON.stringify({ model: activeModel || getDefaultModel(), messages: [{ role: 'user', content: 'ok' }], max_tokens: 1, stream: false }),
      signal: AbortSignal.timeout(15000)
    });
    if (res.status === 401 || res.status === 403) return 'rejected';
    return res.ok ? 'ok' : 'unknown';
  } catch (e) { return 'unknown'; }
}

async function tryLocalBrain() {
  if (!aiState.localFallback || isLocalUrl(aiState.baseUrl)) return false;
  if (!window.electronAPI || !window.electronAPI.aiLocalEnsure) return false;
  // se la riserva non c'è, non ritentare a ogni giro
  if (!aiState.local && Date.now() - aiState.lastLocalTry < 60000) return false;
  aiState.lastLocalTry = Date.now();
  try {
    const r = await window.electronAPI.aiLocalEnsure();
    if (r && r.ok) { aiState.local = { baseUrl: r.baseUrl, apiKey: r.apiKey, model: r.model }; return true; }
  } catch (e) { /* ignore */ }
  aiState.local = null;
  return false;
}

async function runBridgeCheck() {
  const startTime = Date.now();
  const key = primaryKey();
  let primaryOk = key && aiState.rejectedKey !== key ? await probeModels(aiState.baseUrl, key) : false;
  // l'elenco modelli risponde anche con una chiave sbagliata: la chiave si prova una volta con una richiesta minima
  if (primaryOk && aiState.validatedKey !== key) {
    const auth = await validateKey(key);
    if (auth === 'rejected') { aiState.rejectedKey = key; primaryOk = false; }
    else if (auth === 'ok') aiState.validatedKey = key;
  }
  const duration = Date.now() - startTime;
  const wasOnline = aiOnline;
  const wasLocal = aiState.usingLocal;

  if (primaryOk) {
    aiOnline = true;
    aiState.usingLocal = false;
    setBridgeUi('online', aiProviderLabel(), `${aiProviderLabel()} · ${shortModelName(activeModel)}`);
    if (fillPing) fillPing.style.width = `${Math.min(100, Math.max(5, Math.round(duration / 8)))}%`;
    if (txtPingLoad) txtPingLoad.textContent = `${duration} ms`;
    if (lastBridgeState !== 'online') {
      addTickerEvent('agent', `${aiProviderLabel()} collegato (${shortModelName(activeModel)}).`);
      if (wasLocal && typeof showToast === 'function') showToast('Provider AI di nuovo raggiungibile.', 'success', 3000);
      applyModelToUI();
    }
    lastBridgeState = 'online';
    return;
  }

  const primaryName = presetFor(aiState.baseUrl) ? presetFor(aiState.baseUrl).label : 'Il provider AI';
  if (await tryLocalBrain()) {
    aiOnline = true;
    aiState.usingLocal = true;
    setBridgeUi('local', 'Riserva locale', `Riserva locale · ${shortModelName(aiState.local.model)}`);
    if (fillPing) fillPing.style.width = '4%';
    if (txtPingLoad) txtPingLoad.textContent = 'locale';
    if (lastBridgeState !== 'local') {
      // carica subito il modello in memoria: la prima risposta non parte a freddo
      keepLocalWarm();
      addTickerEvent('agent', `Cervello locale attivo (${aiState.local.model}).`);
      if (typeof showToast === 'function') {
        showToast(key && aiState.rejectedKey === key ? `${primaryName} ha rifiutato la chiave API: uso il modello locale ${shortModelName(aiState.local.model)}. Aggiorna la chiave nelle Impostazioni.`
                : key ? `${primaryName} non risponde: uso il modello locale ${shortModelName(aiState.local.model)}.`
                      : `Chiave API mancante: uso il modello locale ${shortModelName(aiState.local.model)}.`, 'warn', 6000);
      }
      applyModelToUI();
    }
    lastBridgeState = 'local';
    return;
  }

  aiOnline = false;
  aiState.usingLocal = false;
  if (!key) setBridgeUi('nokey', 'Chiave AI mancante', 'Imposta la chiave API nelle Impostazioni');
  else if (aiState.rejectedKey === key) setBridgeUi('nokey', 'Chiave AI rifiutata', `${primaryName} ha rifiutato la chiave API: aggiornala nelle Impostazioni`);
  else setBridgeUi('offline', 'AI non raggiungibile', `${primaryName} non raggiungibile`);
  applyModelToUI();
  if (fillPing) fillPing.style.width = '0%';
  if (txtPingLoad) txtPingLoad.textContent = '--';
  if (lastBridgeState !== 'offline') {
    if (wasOnline && typeof showToast === 'function') showToast('Nucleo AI non raggiungibile.', 'error', 6000);
    addTickerEvent('sys', key ? `${primaryName} non raggiungibile.` : 'Chiave API del provider AI mancante.');
  }
  lastBridgeState = 'offline';
}

function checkAiBridge() {
  if (!bridgeChecking) bridgeChecking = runBridgeCheck().finally(() => { bridgeChecking = null; });
  return bridgeChecking;
}

// Config → primo controllo del ponte → elenco modelli → benvenuto.
loadRuntimeConfig().then(async () => {
  await checkAiBridge();
  refreshModelList();
  applyModelToUI();
  if (!welcomeSent) sendWelcomeMessage();
});
setInterval(checkAiBridge, 12000);

let responseAbort = null;
// Interrompe la risposta in corso: usato dall'interruzione a voce e da "stop"
window.saviaAbortResponse = function () {
  if (responseAbort) { try { responseAbort.abort(); } catch (e) { /* ignore */ } responseAbort = null; }
};

// Streaming chat — endpoint OpenAI-compatible /chat/completions
async function streamAiChatCompletion({ messages, onToken, signal }) {
  const url = `${getAiBaseUrl()}/chat/completions`;
  const headers = {
    'Content-Type': 'application/json',
    'Authorization': `Bearer ${getAiApiKey()}`
  };
  if (/openrouter\.ai/i.test(url)) { headers['HTTP-Referer'] = 'https://github.com/savia'; headers['X-Title'] = 'S.A.V.I.A'; }

  const response = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify({ model: getActiveModel(), messages, stream: true }),
    signal
  });

  if (!response.ok) {
    let errText = '';
    try {
      const body = await response.text();
      try {
        const errJson = JSON.parse(body);
        errText = (errJson.error && (errJson.error.message || errJson.error)) || errJson.message || body;
      } catch (e) {
        // pagina HTML d'errore (es. Cloudflare 52x): tieni solo il titolo
        const title = body.match(/<title>([^<]*)<\/title>/i);
        errText = title ? title[1] : body.replace(/<[^>]*>/g, ' ');
      }
    } catch (e) { /* ignore */ }
    errText = String(errText).replace(/\s+/g, ' ').trim().slice(0, 160);
    const err = new Error(`${aiProviderLabel()} ha risposto ${response.status}${errText ? ': ' + errText : ''}`);
    err.status = response.status;
    throw err;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  streamActive = true;

  const handleLine = (line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith(':') || trimmed === 'data: [DONE]') return;
    if (!trimmed.startsWith('data:')) return;
    try {
      const jsonChunk = JSON.parse(trimmed.slice(5).trim());
      const delta = jsonChunk.choices?.[0]?.delta?.content;
      if (delta) onToken(delta);
    } catch (jsonErr) { /* riga parziale o keep-alive */ }
  };

  try {
    while (true) {
      await waitIfStandby();
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop();
      for (const line of lines) handleLine(line);
    }
    if (buffer.trim()) handleLine(buffer);
  } finally {
    streamActive = false;
  }
}

// ── Benvenuto ───────────────────────────────────────────────────────
let welcomeAbort = null;

async function sendWelcomeMessage() {
  if (!aiOnline || window.__saviaLocalGreetingSpoken) return;
  welcomeSent = true; sessionStorage.setItem('savia-welcome-sent', 'true');

  // Attesa memoria con timeout: il benvenuto non deve mai bloccarsi in attesa.
  if (window.memoryLoadedPromise) {
    const memTimeout = new Promise(resolve => setTimeout(resolve, 1500));
    await Promise.race([window.memoryLoadedPromise.catch(() => null), memTimeout]);
  }
  if (window.__saviaLocalGreetingSpoken) return;

  const history = buildConversationHistory();
  const now = new Date();
  const welcomePrompt = (history.length > 0
    ? 'I tuoi sistemi si sono appena riattivati. Saluta il tuo creatore: ricordi le conversazioni precedenti (in memoria qui sopra), ma non riassumerle.'
    : 'I tuoi sistemi si sono appena attivati per la prima volta. Saluta il tuo creatore.') +
    ` Sono le ${now.getHours()}:${String(now.getMinutes()).padStart(2, '0')}. Saluta in italiano nello stile di JARVIS (es. "Buongiorno, sir"), in una o due frasi brevi, senza markdown: il testo verrà letto ad alta voce.`;

  const controller = new AbortController();
  welcomeAbort = controller;
  const firstTokenTimer = setTimeout(() => { try { controller.abort(); } catch (e) { /* ignore */ } }, 9000);
  let rowEl = null;

  try {
    const streamTextRef = appendLogMessage('savia', '', 'ai');
    rowEl = streamTextRef.parentNode;
    let raw = '';
    let spokenCursor = 0;

    await streamAiChatCompletion({
      messages: [
        { role: 'system', content: getAgentPrompt() },
        ...history,
        { role: 'user', content: welcomePrompt }
      ],
      signal: controller.signal,
      onToken: (token) => {
        raw += token;
        const shown = cleanAiText(raw);
        streamTextRef.textContent = shown;
        terminalLogs.scrollTop = terminalLogs.scrollHeight;
        if (shown.trim() && !window.__saviaWelcomeFirstSentence) {
          window.__saviaWelcomeFirstSentence = true;
          clearTimeout(firstTokenTimer);
        }
        if (!window.__saviaLocalGreetingSpoken) spokenCursor = speakStreamedSentences(shown, spokenCursor);
      }
    });

    const cleaned = cleanAiText(raw).trim();
    if (!cleaned) { rowEl.remove(); return; }
    streamTextRef.innerHTML = formatAiHtml(cleaned);
    if (!window.__saviaLocalGreetingSpoken) {
      const remaining = cleaned.slice(Math.min(spokenCursor, cleaned.length));
      if (remaining.trim()) queueSpeak(remaining);
    }
    document.dispatchEvent(new CustomEvent('savia-message', { detail: { role: 'savia', text: cleaned } }));
  } catch (e) {
    streamActive = false;
    // benvenuto AI non riuscito: togli la riga vuota, ci pensa il saluto locale
    if (rowEl && !rowEl.querySelector('.log-text').textContent.trim()) rowEl.remove();
    if (typeof window.__saviaBootGreeting === 'function' && !document.getElementById('boot-overlay')) window.__saviaBootGreeting();
  } finally {
    clearTimeout(firstTokenTimer);
    welcomeAbort = null;
  }
}

// Contesto di conversazione per il modello
function buildConversationHistory(maxPairs = 3) {
  try {
    const data = typeof memoryData !== 'undefined' ? memoryData : null;
    if (!data || !data.conversations || !data.conversations.length) return [];

    // le più recenti, riordinate in senso cronologico (prima le più vecchie)
    const recentConvs = data.conversations.slice(0, maxPairs).reverse();

    const history = [];
    for (const conv of recentConvs) {
      if (!conv.messages || !conv.messages.length) continue;
      for (const msg of conv.messages) {
        const role = msg.sender === 'savia' ? 'assistant' : 'user';
        history.push({ role, content: String(msg.text || '').substring(0, 600) });
      }
    }
    return history.slice(-8);
  } catch { return []; }
}

// ── Invio di un messaggio (tastiera o voce) ─────────────────────────
terminalForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const query = terminalInput.value.trim();
  const sourcePage = e.detail && e.detail.sourcePage;
  const isVoice = !!(e.detail && e.detail.isVoice);
  if (!query) return;

  const userLine = isVoice ? `[VOCE] ${escapeHtml(query)}` : escapeHtml(query);

  if (window.saviaConfirm && window.saviaConfirm.pending()) {
    const answer = window.saviaConfirm.parseAnswer(query);
    if (answer !== null) {
      terminalInput.value = '';
      appendLogMessage('user', userLine, 'user');
      window.saviaConfirm.answer(answer);
      document.dispatchEvent(new CustomEvent('savia-response-complete', { detail: { query, response: null, confirm: true } }));
      return;
    }
  }

  // Fast path STAND BY: "pausa"/"riprendi"/"stop" agiscono sull'azione in corso.
  if (handleStandbyCommand(query)) {
    appendLogMessage('user', userLine, 'user');
    terminalInput.value = '';
    playAudio(audioClick);
    document.dispatchEvent(new Event('savia-standby-command'));
    return;
  }

  resetStandby();
  window.saviaAbortResponse();
  stopSpeaking();
  playAudio(audioClick);

  appendLogMessage('user', userLine, 'user');
  document.dispatchEvent(new CustomEvent('savia-message', { detail: { role: 'user', text: query, voice: isVoice } }));
  terminalInput.value = '';

  const complete = (response, error) => {
    document.dispatchEvent(new CustomEvent('savia-response-complete', { detail: { query, response: response || null, error: error || null } }));
  };

  // Fast path: comando d'azione riconosciuto → esegue e salta l'AI
  if (detectAndExecuteAction(query, sourcePage)) { complete(null); return; }

  // Comandi sul PC che non hanno bisogno di pensare: millisecondi, niente AI
  if (window.SaviaIntents) {
    let r = null;
    try {
      r = await window.SaviaIntents.run(query, { isVoice, onProgress: showWorking });
    } catch (err) { r = null; }
    if (r && r.handled) {
      reportIntent(r, isVoice);
      complete(r.say, r.ok ? null : (r.cancelled ? 'cancelled' : 'action'));
      return;
    }
  }

  // Un controllo al volo: il ponte può essere appena tornato (o c'è il modello locale)
  if (!aiOnline) await checkAiBridge();
  if (!aiOnline) {
    playAudio(audioBeep);
    const noKey = !primaryKey();
    const rejected = !noKey && aiState.rejectedKey === primaryKey();
    const msg = noKey
      ? 'Manca la chiave API del provider AI: impostala da Impostazioni.'
      : rejected ? `${aiProviderLabel()} ha rifiutato la chiave API (non valida o disattivata). Aggiornala nelle Impostazioni. I comandi sul PC funzionano comunque.`
      : `Il nucleo AI (${aiProviderLabel()}) non è raggiungibile in questo momento.`;
    appendLogMessage('sys_err', escapeHtml(msg), 'error');
    document.dispatchEvent(new CustomEvent('savia-message', { detail: { role: 'error', text: msg } }));
    if (isVoice || autoSpeak) queueSpeak(noKey ? 'Manca la chiave del provider AI, sir.' : 'Il nucleo neurale non è raggiungibile in questo momento, sir.');
    complete(null, 'offline');
    return;
  }

  await answerWithAi(query, { isVoice, complete });
});

// ── Comandi istantanei: esito in chat, sottotitoli e voce ───────────
function showWorking(text) {
  if (typingIndicator) {
    const label = typingIndicator.querySelector('.indicator-text');
    if (label) label.textContent = text;
    typingIndicator.classList.remove('hidden');
  }
  if (typeof window.saviaOrbSet === 'function') window.saviaOrbSet('think');
  document.dispatchEvent(new CustomEvent('savia-working', { detail: { text } }));
}

function resultsHtml(results) {
  if (!results || !results.length) return '';
  return '<div class="file-hits">' + results.map((f, i) =>
    `<button type="button" class="file-hit" data-path="${escapeHtml(f.path)}" title="${escapeHtml(f.path)}"><b>${i + 1}</b>${escapeHtml(f.name)}</button>`
  ).join('') + '</div>';
}

function reportIntent(r, isVoice) {
  if (typingIndicator) {
    typingIndicator.classList.add('hidden');
    const label = typingIndicator.querySelector('.indicator-text');
    if (label) label.textContent = 'Savia sta elaborando…';
  }
  const say = r.say || (r.ok ? 'Fatto.' : 'Non ci sono riuscita.');
  appendLogMessage('savia', escapeHtml(say) + resultsHtml(r.results), r.ok ? 'ai' : 'error');
  document.dispatchEvent(new CustomEvent('savia-message', { detail: { role: r.ok || r.cancelled ? 'savia' : 'error', text: say, results: r.results || null, action: true } }));
  if (typeof window.saviaSfx === 'function') window.saviaSfx(r.ok ? 'done' : 'beep');
  // a voce si risponde a voce; scrivendo basta vedere l'esito, salvo le domande (ora, schermo…)
  if (r.say && (isVoice || r.informative)) queueSpeak(r.say);
}

// clic su un file trovato: si apre (Alt+clic: mostra nella cartella)
document.addEventListener('click', (e) => {
  const hit = e.target.closest && e.target.closest('.file-hit');
  if (!hit || !window.electronAPI || !window.electronAPI.pcRun) return;
  window.electronAPI.pcRun(e.altKey ? { action: 'reveal', path: hit.dataset.path } : { action: 'open_target', target: hit.dataset.path });
});

// ── Azioni scritte dall'AI mentre risponde ──────────────────────────
// [PC] frase in italiano  → stesso interprete dei comandi istantanei
// [SHELL] comando         → PowerShell (chiede conferma se rischioso)
// [FILE] percorso         → legge un file
// [TOOL] websearch:…      → strumenti storici (web, calendario, KB, MCP)
const TOOL_LINE = /^\s*\[(PC|SHELL|FILE|TOOL)\]\s*:?\s*(.+?)\s*$/i;

async function runToolLine(kind, arg) {
  kind = kind.toUpperCase();
  const api = window.electronAPI || {};
  if (kind === 'PC') {
    if (!window.SaviaIntents) return { label: arg, ok: false, feedback: 'Controllo del PC non disponibile.' };
    const r = await window.SaviaIntents.run(arg, {});
    if (!r.handled) return { label: arg, ok: false, feedback: `Comando [PC] non riconosciuto: «${arg}». Usa [SHELL] con un comando PowerShell.` };
    const lines = [];
    if (r.results && r.results.length) lines.push(r.results.map(f => f.path).join('\n'));
    // le risposte informative tornano al modello; le azioni no (le vede già l'utente)
    const needsFeedback = !r.ok || r.informative || (r.results && r.results.length);
    return { label: arg, ok: r.ok, say: r.say, results: r.results, feedback: needsFeedback ? `[PC] ${arg} → ${r.ok ? 'ok' : 'non riuscito'}: ${r.say || ''}${lines.length ? '\n' + lines.join('\n') : ''}` : null };
  }
  if (kind === 'SHELL') {
    if (!api.pcRun) return { label: arg, ok: false, feedback: 'Shell non disponibile.' };
    const r = await api.pcRun({ action: 'exec', command: arg });
    const out = r.data && r.data.output ? r.data.output.slice(0, 3500) : '';
    return { label: arg, ok: !!r.ok, cancelled: r.cancelled, feedback: r.cancelled ? `[SHELL] ${arg} → annullato dall'utente.` : `[SHELL] ${arg} → ${r.ok ? 'completato' : 'errore'}${out ? ':\n' + out : (r.error ? ': ' + r.error : '')}` };
  }
  if (kind === 'FILE') {
    if (!api.pcRun) return { label: arg, ok: false, feedback: 'Lettura file non disponibile.' };
    const r = await api.pcRun({ action: 'read_file', path: arg.replace(/^["']|["']$/g, '') });
    return { label: arg, ok: !!r.ok, feedback: r.ok ? `[FILE] ${arg}:\n${r.data.content.slice(0, 6000)}` : `[FILE] ${arg} → ${r.error}` };
  }
  // [TOOL] …: un comando per riga
  const result = await executeAgentTool('[TOOL] ' + arg);
  return { label: arg, ok: result != null, feedback: result != null ? `[TOOL] ${arg} →\n${String(result).slice(0, 4000)}` : null };
}

function pcSystemPrompt(context) {
  const osName = (context && context.os) || 'Windows';
  const shellName = (context && context.shell) || 'PowerShell';
  return `\n\nCONTROLLO DEL PC (${osName}, accesso completo)\n` +
    'Quando l\'utente chiede di fare qualcosa sul computer, fallo invece di spiegare come si fa. Per agire scrivi una riga che inizia con [PC] e il comando in italiano semplice, una riga per azione. Esempi:\n' +
    '[PC] apri Spotify\n[PC] chiudi Chrome\n[PC] passa a Word\n[PC] volume al 30\n[PC] metti in pausa\n[PC] cerca il file preventivo\n[PC] apri la cartella download\n' +
    '[PC] apri le impostazioni del Wi-Fi\n[PC] cerca su YouTube musica lofi\n[PC] premi ctrl shift esc\n[PC] digita testo da scrivere nella finestra attiva\n[PC] fai uno screenshot\n[PC] cosa c\'è sullo schermo\n' +
    `Per tutto il resto usa ${shellName}, un comando per riga, scritto direttamente (senza "${shellName === 'PowerShell' ? 'powershell -Command' : 'bash -c'}"): [SHELL] comando\n` +
    'Per leggere un file: [FILE] percorso completo\n' +
    'Per cercare online: [TOOL] websearch: domanda\n' +
    'Dopo [SHELL], [FILE], [TOOL] e le ricerche ricevi i risultati e continui. ' +
    'Quando agisci rispondi con una frase brevissima ("Fatto.", "Apro Spotify."). Non mostrare né spiegare i comandi e non chiedere conferma: le azioni rischiose le conferma SAVIA da sola.\n' +
    (context && context.activeWindow ? `\nFinestra attiva sul PC: «${context.activeWindow}».` : '') +
    `\nOra: ${new Date().toLocaleString('it-IT', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}.`;
}

async function answerWithAi(query, { isVoice, complete, retried }) {
  if (aiState.usingLocal) keepLocalWarm(true);
  typingIndicator.classList.remove('hidden');
  terminalLogs.scrollTop = terminalLogs.scrollHeight;
  if (typeof window.saviaOrbSet === 'function') window.saviaOrbSet('think');

  const controller = new AbortController();
  responseAbort = controller;
  let streamTextRef = null;
  let raw = '';
  let spoken = '';

  try {
    const agentId = await routeQuery(query);
    const agent = AGENTS[agentId];
    const agentLabel = agent ? agent.name : 'AUTO';

    const modelInfo = document.getElementById('chat-model-info');
    if (modelInfo) modelInfo.textContent = shortModelName(getActiveModel());

    let context = null;
    try { if (window.electronAPI && window.electronAPI.pcContext) context = await window.electronAPI.pcContext(); } catch (err) { /* ignore */ }

    const voiceHint = (isVoice || autoSpeak)
      ? '\n\nLa risposta verrà letta ad alta voce: parla in modo naturale e diretto, in poche frasi, senza markdown, elenchi puntati, tabelle o blocchi di codice (a meno che vengano chiesti esplicitamente).'
      : '';
    let messages = [
      { role: 'system', content: getAgentPrompt() + pcSystemPrompt(context) + voiceHint },
      ...buildConversationHistory(),
      { role: 'user', content: query }
    ];

    const newBubble = () => {
      streamTextRef = appendLogMessage('savia', '', 'ai');
      const agentBadge = document.createElement('span');
      agentBadge.className = 'agent-badge';
      agentBadge.textContent = agentLabel;
      agentBadge.style.color = agent ? agent.color : 'var(--accent-cyan)';
      streamTextRef.parentNode.insertBefore(agentBadge, streamTextRef);
    };
    newBubble();

    const allShown = [];
    for (let round = 0; round < 3; round++) {
      raw = '';
      let scanned = 0;
      let spokenCursor = 0;
      let firstToken = true;
      let chain = Promise.resolve();
      const runs = [];

      // ogni riga d'azione parte appena è completa, mentre il resto arriva
      const scanLines = (final) => {
        let end = raw.lastIndexOf('\n');
        if (final) end = raw.length;
        if (end <= scanned) return;
        const block = raw.slice(scanned, end);
        scanned = end;
        for (const line of block.split('\n')) {
          const m = line.match(TOOL_LINE);
          if (!m) continue;
          const kind = m[1], arg = m[2];
          showWorking(kind.toUpperCase() === 'PC' ? arg : 'Eseguo…');
          const job = chain.then(() => runToolLine(kind, arg)).catch((err) => ({ label: arg, ok: false, feedback: `${kind} ${arg} → errore: ${err.message}` }));
          chain = job;
          runs.push(job.then((res) => {
            appendLogMessage('tool', `<span class="tool-kind">${escapeHtml(kind.toUpperCase())}</span> ${escapeHtml(arg)}${res.ok ? '' : ' — <em>' + escapeHtml(res.cancelled ? 'annullato' : 'non riuscito') + '</em>'}${resultsHtml(res.results)}`, 'tool');
            document.dispatchEvent(new CustomEvent('savia-action', { detail: { label: arg, action: kind.toLowerCase(), ok: !!res.ok } }));
            if (res.results && res.results.length) document.dispatchEvent(new CustomEvent('savia-message', { detail: { role: 'savia', text: res.say || '', results: res.results, action: true } }));
            return res;
          }));
        }
      };

      await streamAiChatCompletion({
        messages,
        signal: controller.signal,
        onToken: (token) => {
          if (firstToken) { firstToken = false; typingIndicator.classList.add('hidden'); }
          raw += token;
          if (token.includes('\n')) scanLines(false);
          const shown = cleanAiText(raw);
          streamTextRef.textContent = shown;
          terminalLogs.scrollTop = terminalLogs.scrollHeight;
          document.dispatchEvent(new CustomEvent('savia-stream', { detail: { text: (allShown.join(' ') + ' ' + shown).trim() } }));
          // La voce parte mentre la risposta è ancora in generazione.
          spokenCursor = speakStreamedSentences(shown, spokenCursor);
        }
      });
      scanLines(true);
      typingIndicator.classList.add('hidden');

      for (const match of raw.matchAll(/\[ACTION:(\w+)\]/gi)) executeConfigAction(match[1]);

      const shown = cleanAiText(raw).trim();
      if (shown) streamTextRef.innerHTML = formatAiHtml(shown);
      else if (runs.length) streamTextRef.parentNode.remove();
      if (autoSpeak && shown) {
        const remaining = shown.slice(Math.min(spokenCursor, shown.length));
        if (remaining.trim()) queueSpeak(remaining);
      }
      if (shown) { allShown.push(shown); spoken += shown + ' '; }

      const results = await Promise.all(runs);
      const feedback = results.map(r => r && r.feedback).filter(Boolean);
      if (!feedback.length || round === 2 || controller.signal.aborted) {
        if (!shown && !allShown.length && results.length) {
          // solo azioni, nessun testo: basta un "Fatto."
          const ok = results.every(r => r.ok);
          const msg = ok ? 'Fatto.' : (results.some(r => r.cancelled) ? 'Annullato.' : 'Non tutto è andato a buon fine.');
          appendLogMessage('savia', msg, ok ? 'ai' : 'error');
          allShown.push(msg);
          if (isVoice) queueSpeak(msg);
          if (typeof window.saviaSfx === 'function') window.saviaSfx(ok ? 'done' : 'beep');
        }
        break;
      }
      // i risultati tornano al modello, che continua la risposta
      messages = messages.concat(
        { role: 'assistant', content: raw },
        { role: 'user', content: 'Risultati delle azioni:\n' + feedback.join('\n\n') + '\n\nContinua: rispondi all\'utente usando questi risultati, oppure esegui le azioni successive.' }
      );
      showWorking('Elaboro i risultati…');
      newBubble();
    }

    const fullResponse = allShown.join('\n').trim();
    if (typeof logConversation === 'function' && fullResponse) logConversation(query, fullResponse);
    document.dispatchEvent(new CustomEvent('savia-message', { detail: { role: 'savia', text: fullResponse } }));
    complete(fullResponse);
  } catch (streamError) {
    typingIndicator.classList.add('hidden');
    streamActive = false;
    const partial = cleanAiText(raw).trim();
    if (streamError && streamError.name === 'AbortError') {
      // interrotta dall'utente: tieni quello che era già arrivato
      if (streamTextRef && !partial) streamTextRef.parentNode.remove();
      complete(partial || null, 'aborted');
    } else if (!retried && !aiState.usingLocal && aiState.localFallback && (streamError.status === 401 || streamError.status === 403 || streamError.status >= 500)) {
      // chiave rifiutata o fornitore in panne: si passa al modello locale e si riprova la stessa domanda
      if (streamError.status === 401 || streamError.status === 403) aiState.rejectedKey = aiState.apiKey;
      if (streamTextRef && !partial) streamTextRef.parentNode.remove();
      showWorking('Passo al modello locale…');
      lastBridgeState = null;
      aiState.lastLocalTry = 0;
      await checkAiBridge();
      if (aiState.usingLocal) { if (responseAbort === controller) responseAbort = null; await answerWithAi(query, { isVoice, complete, retried: true }); return; }
      playAudio(audioBeep);
      appendLogMessage('sys_err', `Risposta interrotta: ${escapeHtml(streamError.message)}`, 'error');
      document.dispatchEvent(new CustomEvent('savia-message', { detail: { role: 'error', text: streamError.message } }));
      complete(null, 'error');
    } else {
      playAudio(audioBeep);
      const detail = (streamError && streamError.message) || 'errore di connessione';
      appendLogMessage('sys_err', `Risposta interrotta: ${escapeHtml(detail)}`, 'error');
      document.dispatchEvent(new CustomEvent('savia-message', { detail: { role: 'error', text: detail } }));
      if (isVoice) queueSpeak('Ho perso il collegamento con il nucleo neurale, sir.');
      complete(null, 'error');
      // il provider può essere appena caduto: riverifica (ed eventualmente passa al locale)
      lastBridgeState = null;
      checkAiBridge();
    }
  } finally {
    if (responseAbort === controller) responseAbort = null;
  }
}

// ============================================================
// STAND BY — pausa/ripresa dell'azione in corso (sintesi + stream)
// ============================================================
let standbyActive = false;
let standbyResumeResolve = null;
let streamActive = false;

function waitIfStandby() {
  if (!standbyActive) return Promise.resolve();
  return new Promise(function (resolve) { standbyResumeResolve = resolve; });
}

function isActionRunning() {
  return !!(streamActive || (window.SaviaTTS && window.SaviaTTS.isSpeaking()));
}

window.saviaIsSpeaking = isActionRunning;

function updateStandbyUI() {
  const btn = document.getElementById('btn-standby');
  if (btn) {
    btn.classList.toggle('active', standbyActive);
    btn.setAttribute('aria-pressed', String(standbyActive));
    const label = btn.querySelector('.label');
    if (label) label.textContent = standbyActive ? 'Riprendi' : 'Pausa';
  }
  document.dispatchEvent(new CustomEvent('savia-standby', { detail: { active: standbyActive } }));
}

function standbyPause() {
  if (standbyActive) return { ok: false, reason: 'already' };
  if (!isActionRunning()) return { ok: false, reason: 'none' };
  standbyActive = true;
  if (window.SaviaTTS) window.SaviaTTS.pause();
  updateStandbyUI();
  addTickerEvent('sys', 'In pausa. Di\' "riprendi" per continuare da dove era.');
  return { ok: true };
}

function releaseStandby() {
  standbyActive = false;
  if (window.SaviaTTS) window.SaviaTTS.resume();
  if (standbyResumeResolve) {
    const r = standbyResumeResolve;
    standbyResumeResolve = null;
    r();
  }
  updateStandbyUI();
}

function standbyResume() {
  if (!standbyActive) return { ok: false, reason: 'not-active' };
  releaseStandby();
  addTickerEvent('sys', 'Ripresa da dove era rimasta.');
  return { ok: true };
}

function resetStandby() {
  if (standbyActive) releaseStandby();
}

function parseStandbyCommand(query) {
  const lower = query.toLowerCase().replace(/[.,!?]/g, ' ').replace(/\s+/g, ' ').trim();
  const stopKws = ['stop', 'silenzio', 'basta', 'basta così', 'fermati', 'zitto', 'zitta', 'taci', 'interrompi', 'stai zitto', 'stai zitta', 'smettila'];
  for (const k of stopKws) if (lower === k || lower === k + ' savia' || lower === 'savia ' + k) return 'stop';
  const pauseKws = ['mettiti in pausa', 'mettimi in pausa', 'metti in pausa', 'in pausa', 'mettere in pausa', 'pausa', 'standby', 'stand by', 'attiva standby', 'stai in stand by'];
  const resumeKws = ['ricomincia', 'riprendi', 'riparti', 'riprendiamo', 'togli lo standby', 'togli standby', 'disattiva standby', 'riprendi a parlare', 'continua a parlare', 'riprendi la risposta', 'continua la risposta', 'continua da dove', 'riprendi da dove'];
  for (const k of pauseKws) if (lower === k) return 'pause';
  for (const k of resumeKws) if (lower === k || lower.startsWith(k + ' ')) return 'resume';
  return null;
}

function handleStandbyCommand(query) {
  const cmd = parseStandbyCommand(query);
  if (!cmd) return false;
  if (cmd === 'stop') {
    resetStandby();
    window.saviaAbortResponse();
    stopSpeaking();
    addTickerEvent('sys', 'Sintesi interrotta.');
    return true;
  }
  if (cmd === 'pause') {
    const r = standbyPause();
    if (!r.ok && r.reason === 'none') return false;   // niente da fermare in SAVIA: è per la musica
    if (!r.ok) addTickerEvent('sys', 'Già in pausa. Di\' "riprendi".');
  } else {
    const r = standbyResume();
    if (!r.ok) return false;
  }
  return true;
}

window.saviaStandbyPause = standbyPause;
window.saviaStandbyResume = standbyResume;
window.saviaStandbyToggle = function () { return standbyActive ? standbyResume() : standbyPause(); };

(function initStandbyButton() {
  const btn = document.getElementById('btn-standby');
  if (!btn) return;
  btn.addEventListener('click', function () {
    if (typeof playAudio === 'function') playAudio(audioClick);
    const r = window.saviaStandbyToggle();
    if (!r.ok) addTickerEvent('sys', 'Nessuna azione in corso da mettere in pausa.');
  });
})();

// ── Saluto contestuale basato sull'ora (stile JARVIS) ─────────────────
// Scatta a fine sequenza d'avvio se il benvenuto dell'AI non è ancora
// arrivato: una voce subito, senza mai restare muti o in attesa.
let bootGreetingDone = false;

window.__saviaBootGreeting = function () {
  if (bootGreetingDone || window.__saviaWelcomeFirstSentence) return;
  bootGreetingDone = true;
  window.__saviaLocalGreetingSpoken = true;
  // il benvenuto AI eventualmente in volo non serve più
  if (welcomeAbort) { try { welcomeAbort.abort(); } catch (e) { /* ignore */ } }

  const hour = new Date().getHours();
  let saluto;
  if (hour < 5) saluto = 'Buonanotte, sir. Sistemi online: sono a disposizione.';
  else if (hour < 12) saluto = 'Buongiorno, sir. Sistemi online e pronti ad assistervi.';
  else if (hour < 18) saluto = 'Buon pomeriggio, sir. Tutti i sistemi sono operativi.';
  else saluto = 'Buonasera, sir. Tutti i sistemi sono operativi, in attesa dei vostri ordini.';

  appendLogMessage('savia', saluto, 'ai');
  document.dispatchEvent(new CustomEvent('savia-message', { detail: { role: 'savia', text: saluto } }));
  if (autoSpeak) speakText(saluto);
};

// ============================================================
// MCP TOOL DOCS — espone i tool MCP all'agente (window.MCP_TOOL_DOCS)
// ============================================================
function buildMcpToolDocs(tools) {
  window.MCP_TOOL_DOCS = (tools || []).map(t =>
    '- ' + t.serverName + '/' + t.name + ': ' + String(t.description || '').split('\n')[0].substring(0, 150)
  ).join('\n');
}

async function refreshMcpToolDocs() {
  if (!window.electronAPI || !window.electronAPI.mcpListTools) return;
  try {
    const res = await window.electronAPI.mcpListTools();
    buildMcpToolDocs(res && res.tools);
  } catch (e) { /* ignore */ }
}

refreshMcpToolDocs();
if (window.electronAPI && window.electronAPI.onMcpEvent) {
  window.electronAPI.onMcpEvent(() => refreshMcpToolDocs());
}

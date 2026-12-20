/**
 * S.A.V.I.A — Controllo vocale
 *
 * Un solo motore: microfono sempre aperto + VAD + Whisper locale
 * (stt-local.js → src/main/stt.js). Lo Speech API cloud di Chromium non è
 * utilizzabile in Electron (errore "network" fisso) ed è stato rimosso.
 *
 * Stati:  idle → wake_listen → (wake_heard) → capturing → processing → speaking
 *
 *  - senza parola d'attivazione (predefinito): ogni richiesta detta vicino al
 *    microfono viene eseguita; si scartano chiacchiere, TV e frasi lontane
 *  - con parola d'attivazione: "Savia" riconosciuta in modo tollerante
 *    (la trascrizione la scrive "Sabia", "Salvia", "Savvia"…)
 *  - "Hey Savia, che ore sono?" in un'unica frase, oppure "Savia" → bip → comando
 *  - conversazione continua: dopo ogni risposta resta in ascolto qualche
 *    secondo senza bisogno della parola d'attivazione
 *  - interruzione a voce: mentre parla, "Savia basta" / "stop" la zittisce,
 *    "Savia, <nuovo comando>" la interrompe e parte il nuovo comando
 *  - click sul globo o barra spaziatrice = parla subito (push-to-talk)
 */

const VoiceState = {
  IDLE: 'idle',
  WAKE_LISTEN: 'wake_listen',
  WAKE_HEARD: 'wake_heard',
  CAPTURING: 'capturing',
  PROCESSING: 'processing',
  SPEAKING: 'speaking'
};

let voiceState = VoiceState.IDLE;
let wakeActive = false;        // ascolto continuo della parola d'attivazione
let continuousMode = true;     // finestra di ascolto dopo ogni risposta
let bargeInEnabled = true;     // interruzione a voce mentre SAVIA parla
let wakeRequired = false;      // serve dire "Savia" prima di ogni comando?
let voiceControlInitialized = false;

const COMMAND_TIMEOUT_MS = 8000;   // attesa del comando dopo "Savia"
const FOLLOWUP_TIMEOUT_MS = 7000;  // finestra di conversazione continua
const PROCESSING_WATCHDOG_MS = 120000;

let captureTimer = null;
let processingTimer = null;
let awaitingResponse = false;
let lastCommandByVoice = false;
let pttSession = false;        // push-to-talk con ascolto continuo disattivato
let micStarting = false;
let micFatal = false;
let sttReady = false;

// DOM (tutti opzionali: l'HUD può non averli)
const vcStatusDot = document.getElementById('vc-status-dot');
const vcStatusText = document.getElementById('vc-status-text');
const vcWakeToggle = document.getElementById('vc-wake-toggle');
const vcContinuousToggle = document.getElementById('vc-continuous-toggle');
const vcBargeToggle = document.getElementById('vc-barge-toggle');
const vcWakeIndicator = document.getElementById('vc-wake-indicator');
const chatVcMic = document.getElementById('chat-vc-mic');
const chatVcLabel = document.getElementById('chat-vc-label');

const voiceSupported = !!(window.LocalSTT && window.LocalSTT.supported());

function vcLog(type, msg) {
  if (typeof addTickerEvent === 'function') addTickerEvent(type, msg);
}

function vcEmit(name, detail) {
  document.dispatchEvent(new CustomEvent(name, { detail: detail || {} }));
}

// ── Parola d'attivazione ────────────────────────────────────────────
const WAKE_TARGET = 'savia';
const WAKE_PREFIXES = new Set(['hey', 'ehi', 'ei', 'hei', 'ehy', 'ok', 'okay', 'ciao', 'e', 'he', 'eh', 'i', 'ehm', 'senti', 'ascolta']);
const STOP_WORDS = ['stop', 'basta', 'silenzio', 'zitta', 'zitto', 'fermati', 'ferma', 'taci', 'smettila', 'stai zitta', 'stai zitto', 'basta così'];

function normalizeText(text) {
  return String(text || '').toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/(\b[a-z])\.(?=[a-z]\b)/g, '$1')      // s.a.v.i.a → savia
    .replace(/[^a-z0-9\s']/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function editDistance(a, b) {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > 2) return 3;
  const prev = new Array(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length];
}

// Varianti che Whisper scrive per "Savia". Le parole italiane comuni vicine
// ("savio", "stavia", "salvia") non contano, se non in testa alla frase.
const WAKE_EXACT = new Set(['savia', 'sabia', 'xavia', 'zavia', 'savvia', 'saviah', 'savja', 'savya']);
const WAKE_AT_START = new Set(['salvia', 'sabbia', 'savya', 'sawia', 'saviaa', 'saavia']);

function isWakeToken(tok, atStart) {
  if (!tok || tok.length < 4 || tok.length > 7) return false;
  if (WAKE_EXACT.has(tok)) return true;
  if (!atStart) return false;
  if (WAKE_AT_START.has(tok)) return true;
  // in testa alla frase si tollera un errore, purché suoni come "sa…ia"
  return /^[sxz]a/.test(tok) && /ia$/.test(tok) && editDistance(tok, WAKE_TARGET) <= 1;
}

/**
 * Cerca la parola d'attivazione. Restituisce null oppure
 * { command } con il resto della frase (prima o dopo "Savia").
 */
function parseWake(text) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  const norm = words.map(w => normalizeText(w));
  let idx = -1;
  for (let i = 0; i < norm.length; i++) {
    // "in testa" = prima parola, o dopo un saluto ("ehi", "ok"…)
    const atStart = norm.slice(0, i).every(w => WAKE_PREFIXES.has(w));
    if (isWakeToken(norm[i], atStart)) { idx = i; break; }
    // "sa via" spezzato in due, solo in testa e solo con "sa" (non "se via", "si via")
    if (atStart && norm[i] === 'sa' && norm[i + 1] === 'via') { idx = i; norm[i] = 'savia'; norm.splice(i + 1, 1); words[i] = 'Savia'; words.splice(i + 1, 1); break; }
  }
  if (idx < 0) return null;

  const clean = (arr) => arr.join(' ').replace(/^[\s,.;:!?¿¡\-–—]+/, '').replace(/\s+/g, ' ').trim();
  const after = clean(words.slice(idx + 1));
  let beforeWords = words.slice(0, idx);
  while (beforeWords.length && WAKE_PREFIXES.has(normalizeText(beforeWords[beforeWords.length - 1]))) beforeWords.pop();
  if (beforeWords.every(w => WAKE_PREFIXES.has(normalizeText(w)))) beforeWords = [];
  const before = clean(beforeWords).replace(/[\s,]+$/, '');

  const meaningful = (s) => normalizeText(s).replace(/[^a-z0-9]/g, '').length >= 2;
  let command = '';
  if (meaningful(after)) command = after;
  else if (meaningful(before)) command = before;
  return { command };
}

function containsWakeWord(text) { return !!parseWake(text); }

function isStopPhrase(text) {
  const n = normalizeText(text);
  if (!n) return false;
  const words = n.split(' ');
  if (words.length > 4) return false;
  return STOP_WORDS.some(s => n === s || n.startsWith(s + ' ') || n.endsWith(' ' + s));
}

// Frasi che non sono comandi (riempitivi, allucinazioni residue)
const FILLER_WORDS = new Set(['il', 'lo', 'la', 'le', 'li', 'gli', 'i', 'un', 'uno', 'una', 'e', 'ed', 'di', 'da', 'a', 'in', 'con', 'su', 'per', 'tra', 'fra', 'che', 'chi', 'non', 'mi', 'ti', 'si', 'ci', 'vi', 'ne', 'del', 'della', 'al', 'alla', 'nel', 'nella', 'sul', 'ma', 'o', 'se', 'poi', 'cosa', 'come', 'allora', 'quindi', 'tipo', 'boh', 'beh', 'ehm', 'mmm', 'ah', 'oh', 'eh', 'uh', 'the', 'you', 'and', 'grazie', 'ciao', 'okay', 'ok']);

// Comando senza "Savia" (ascolto dopo una risposta): una parola sola vale solo se è un comando vero
function isFragment(text) {
  const words = normalizeText(text).split(' ').filter(Boolean);
  if (!words.length) return true;
  if (words.every(w => FILLER_WORDS.has(w) || w.length < 2)) return true;
  if (words.length >= 2) return false;
  if (isStopPhrase(text)) return false;
  if (window.saviaConfirm && window.saviaConfirm.pending() && window.saviaConfirm.parseAnswer(text) !== null) return false;
  if (window.SaviaIntents && window.SaviaIntents.parse(text)) return false;
  return true;
}

// ── Senza "Savia": cosa è una richiesta rivolta a SAVIA ──────────────
// voce almeno così sopra il rumore di fondo = chi parla è vicino al microfono
const NEAR_SNR = 5;
const REQUEST_START = /^(apri|aprimi|chiudi|cerca|cercami|trova|trovami|scrivi|scrivimi|digita|metti|mettimi|mostra|mostrami|fammi|dimmi|spiegami|leggi|leggimi|riassumi|traduci|calcola|crea|manda|mandami|invia|prenota|ricordami|imposta|attiva|disattiva|accendi|spegni|alza|abbassa|aumenta|diminuisci|avvia|lancia|esegui|clicca|premi|vai|passa|torna|scorri|copia|incolla|salva|aggiungi|elimina|cancella|rimuovi|sposta|rinomina|controlla|verifica|organizza|pianifica|programma|prepara|compila|inserisci|seleziona|scarica|installa|aggiorna|riproduci|ferma|pausa|riprendi|blocca|svuota|svegliami|avvisami|riduci|ingrandisci|ritaglia|fai|guarda|ascolta|chiama|rispondi|che|cosa|come|quando|dove|perch[eé]|chi|quale|quali|quanto|quanti|quanta|quante|qual|puoi|potresti|riesci|sai|hai|ho bisogno|vorrei|voglio|mi serve|mi servono|aiutami|ciao savia)\b/i;

function isDirected(text, meta) {
  if (isNoise(text) || isFragment(text)) return false;
  if (meta && meta.snr && meta.snr < NEAR_SNR) return false;
  if (window.SaviaIntents && window.SaviaIntents.parse(text)) return true;
  const t = normalizeText(text);
  return REQUEST_START.test(t) || /\?\s*$/.test(String(text).trim());
}

function isNoise(text) {
  const n = normalizeText(text);
  if (n.replace(/[^a-z0-9]/g, '').length < 2) return true;
  return /^(ehm+|mmm+|mh+|ah+|oh+|eh+|uhm+|grazie|ciao|ok|okay|si|no|va bene|bene)$/.test(n) && voiceState !== VoiceState.CAPTURING;
}

// ── Stato ───────────────────────────────────────────────────────────
function clearTimers() {
  if (captureTimer) { clearTimeout(captureTimer); captureTimer = null; }
  if (processingTimer) { clearTimeout(processingTimer); processingTimer = null; }
}

function applyGate() {
  if (!window.LocalSTT) return;
  if (voiceState === VoiceState.SPEAKING || voiceState === VoiceState.PROCESSING) {
    window.LocalSTT.setGate(bargeInEnabled ? 'barge' : 'muted');
  } else if (voiceState === VoiceState.IDLE) {
    window.LocalSTT.setGate('muted');
  } else {
    window.LocalSTT.setGate('open');
  }
  // dopo "Savia" si aspetta un po' di più la fine della frase
  window.LocalSTT.setEndSilence(voiceState === VoiceState.CAPTURING ? 950 : 700);
}

const STATE_UI = {
  idle:        { mic: 'idle',    label: 'Voce',     dot: 'vc-idle',    text: 'Voce spenta' },
  wake_listen: { mic: 'listen',  label: 'Ascolto',  dot: 'vc-listen',  text: 'In ascolto' },
  wake_heard:  { mic: 'heard',   label: 'Sì?',      dot: 'vc-heard',   text: 'Ti ascolto' },
  capturing:   { mic: 'capture', label: 'Parla',    dot: 'vc-capture', text: 'Dimmi' },
  processing:  { mic: 'process', label: 'Attendi',  dot: 'vc-process', text: 'Elaboro' },
  speaking:    { mic: 'speak',   label: 'Rispondo', dot: 'vc-speak',   text: 'Rispondo' }
};

function setVoiceState(newState) {
  const prev = voiceState;
  voiceState = newState;
  const ui = STATE_UI[newState] || STATE_UI.idle;

  if (chatVcMic) chatVcMic.className = 'vc-mic ' + ui.mic + ' fas fa-microphone';
  if (chatVcLabel) chatVcLabel.textContent = ui.label;
  if (vcStatusDot) vcStatusDot.className = 'vc-dot ' + ui.dot;
  if (vcStatusText) vcStatusText.textContent = ui.text;

  if (typeof window.saviaOrbSet === 'function') {
    const orbModes = { idle: 'idle', wake_listen: 'listen', wake_heard: 'heard', capturing: 'capture', processing: 'think', speaking: 'speak' };
    window.saviaOrbSet(orbModes[newState] || 'idle');
  }

  applyGate();
  if (prev !== newState) {
    if (newState === VoiceState.WAKE_HEARD && typeof playAudio === 'function') playAudio(audioBeep);
    vcEmit('savia-voice-state', { state: newState, prev });
  }
}

// ── Microfono ───────────────────────────────────────────────────────
function micWanted() {
  return wakeActive || pttSession || voiceState === VoiceState.CAPTURING;
}

function startMic() {
  if (!voiceSupported || micStarting || micFatal) return Promise.resolve(false);
  if (window.LocalSTT.isRunning()) { applyGate(); return Promise.resolve(true); }
  micStarting = true;
  return window.LocalSTT.start({
    onUtterance: handleUtterance,
    onSpeechStart: () => {
      vcEmit('savia-voice-speech', { active: true });
      // sta parlando: non far scadere la finestra del comando a metà frase
      if (voiceState === VoiceState.CAPTURING && captureTimer) armCaptureTimer(COMMAND_TIMEOUT_MS + 6000);
    },
    onSpeechEnd: () => vcEmit('savia-voice-speech', { active: false }),
    onError: handleMicError
  }).then(() => {
    micStarting = false;
    applyGate();
    return true;
  }).catch((err) => {
    micStarting = false;
    handleMicError(err);
    return false;
  });
}

function stopMic() {
  if (window.LocalSTT) window.LocalSTT.stop();
}

function handleMicError(err) {
  const name = (err && err.name) || '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
    micFatal = true;
    wakeActive = false;
    updateWakeUI();
    setVoiceState(VoiceState.IDLE);
    vcLog('error', 'Accesso al microfono negato: controlla ' + (window.electronAPI && window.electronAPI.platform === 'darwin' ? 'Impostazioni di Sistema › Privacy e sicurezza › Microfono' : window.electronAPI && window.electronAPI.platform === 'linux' ? 'le impostazioni della privacy del sistema' : 'Impostazioni di Windows › Privacy › Microfono') + '.');
    vcEmit('savia-voice-error', { code: 'mic-denied' });
    return;
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    vcLog('warn', 'Nessun microfono trovato. Riprovo quando ne colleghi uno.');
    vcEmit('savia-voice-error', { code: 'mic-missing' });
    return; // l'heartbeat riprova
  }
  if (name === 'TrackEnded') {
    vcLog('sys', 'Microfono scollegato: riapro l\'ascolto.');
    setTimeout(() => { if (micWanted()) startMic(); }, 800);
    return;
  }
  // errore di trascrizione: non fatale, segnala una sola volta
  if (!handleMicError.warned) {
    handleMicError.warned = true;
    vcLog('warn', 'Riconoscimento vocale: ' + ((err && err.message) || 'errore'));
  }
}

// ── Finestre di ascolto ─────────────────────────────────────────────
function armCaptureTimer(ms) {
  if (captureTimer) clearTimeout(captureTimer);
  captureTimer = setTimeout(() => {
    captureTimer = null;
    if (voiceState !== VoiceState.CAPTURING) return;
    // ha appena finito di parlare e Whisper sta trascrivendo: aspetta l'esito
    if (window.LocalSTT && (window.LocalSTT.isSpeechActive() || window.LocalSTT.isBusy())) { armCaptureTimer(2500); return; }
    endCapture();
  }, ms);
}

function endCapture() {
  if (captureTimer) { clearTimeout(captureTimer); captureTimer = null; }
  if (pttSession && !wakeActive) { pttSession = false; setVoiceState(VoiceState.IDLE); stopMic(); return; }
  pttSession = false;
  setVoiceState(wakeActive ? VoiceState.WAKE_LISTEN : VoiceState.IDLE);
}

function startCommandCapture(timeoutMs) {
  if (!voiceSupported) return;
  if (window.LocalSTT) window.LocalSTT.flush();
  setVoiceState(VoiceState.CAPTURING);
  armCaptureTimer(timeoutMs || COMMAND_TIMEOUT_MS);
  startMic();
}

function startWakeListener() {
  if (!voiceSupported || !wakeActive) return;
  // mentre parla/elabora il microfono serve comunque per l'interruzione a voce
  if (voiceState === VoiceState.PROCESSING || voiceState === VoiceState.SPEAKING) { startMic(); return; }
  if (voiceState !== VoiceState.CAPTURING) setVoiceState(VoiceState.WAKE_LISTEN);
  startMic();
}

function stopWakeListener() {
  clearTimers();
  setVoiceState(VoiceState.IDLE);
  if (!micWanted()) stopMic();
}

function resumeListening() {
  clearTimers();
  if (!wakeActive && !pttSession) { setVoiceState(VoiceState.IDLE); if (!micWanted()) stopMic(); return; }
  if (continuousMode && lastCommandByVoice && wakeActive) {
    // piccola pausa: la coda dell'audio non deve rientrare nel microfono
    setTimeout(() => {
      if (voiceState === VoiceState.PROCESSING || voiceState === VoiceState.SPEAKING) return;
      startCommandCapture(FOLLOWUP_TIMEOUT_MS);
    }, 250);
    setVoiceState(VoiceState.WAKE_LISTEN);
    return;
  }
  pttSession = false;
  if (wakeActive) startWakeListener();
  else { setVoiceState(VoiceState.IDLE); stopMic(); }
}

// ── Frasi riconosciute ──────────────────────────────────────────────
function handleUtterance(text, meta) {
  text = String(text || '').trim();
  if (meta && meta.ok && !sttReady) { sttReady = true; vcEmit('savia-voice-ready'); }
  if (!text) return;

  const wake = parseWake(text);
  const busy = voiceState === VoiceState.SPEAKING || voiceState === VoiceState.PROCESSING;

  if (busy) {
    // Interruzione a voce: solo parola d'attivazione o comando di stop esplicito
    if (!bargeInEnabled) return;
    if (wake && wake.command && !isStopPhrase(wake.command)) {
      vcEmit('savia-voice-heard', { text, accepted: true });
      interruptAll();
      processVoiceCommand(wake.command);
    } else if (wake || isStopPhrase(text)) {
      vcEmit('savia-voice-heard', { text, accepted: true });
      vcLog('sys', '[VOCE] Interrotta a voce.');
      interruptAll();
      if (wake && !wake.command) { setVoiceState(VoiceState.WAKE_HEARD); setTimeout(() => startCommandCapture(), 200); }
      else resumeAfterInterrupt();
    }
    return;
  }

  if (voiceState === VoiceState.CAPTURING) {
    const command = wake ? wake.command : text;
    if (!command) { armCaptureTimer(COMMAND_TIMEOUT_MS); return; }   // ha ripetuto solo "Savia"
    if (!wake && !pttSession && (isNoise(command) || isFragment(command))) { vcEmit('savia-voice-heard', { text, accepted: false }); return; }
    vcEmit('savia-voice-heard', { text: command, accepted: true });
    processVoiceCommand(command);
    return;
  }

  if (voiceState === VoiceState.WAKE_LISTEN) {
    if (!wake) {
      // senza parola d'attivazione: le richieste dette vicino al microfono partono subito
      if (!wakeRequired && isDirected(text, meta)) {
        vcEmit('savia-voice-heard', { text, accepted: true });
        processVoiceCommand(text);
        return;
      }
      vcEmit('savia-voice-heard', { text, accepted: false });
      return;
    }
    if (window.electronAPI && typeof window.electronAPI.revealWindow === 'function') window.electronAPI.revealWindow();
    if (wake.command) {
      vcEmit('savia-voice-heard', { text: wake.command, accepted: true });
      processVoiceCommand(wake.command);
    } else {
      vcEmit('savia-voice-heard', { text: 'Savia', accepted: true });
      setVoiceState(VoiceState.WAKE_HEARD);
      setTimeout(() => { if (voiceState === VoiceState.WAKE_HEARD) startCommandCapture(); }, 180);
    }
  }
}

function interruptAll() {
  clearTimers();
  awaitingResponse = false;
  if (typeof window.saviaAbortResponse === 'function') window.saviaAbortResponse();
  if (typeof stopSpeaking === 'function') stopSpeaking();
}

function resumeAfterInterrupt() {
  lastCommandByVoice = false;
  resumeListening();
}

// ── Comandi vocali del terminale ────────────────────────────────────
const TERMINAL_CMD_PATTERNS = [
  { pattern: /^(?:esegui|run|avvia|launch|exec|execute)\s+(.+)/i, handler: (m) => ({ type: 'execute', command: m[1] }) },
  { pattern: /^(?:nuovo tab|new tab|apri tab|open tab)\b/i, handler: () => ({ type: 'new-tab' }) },
  { pattern: /^(?:chiudi tab|close tab)\b/i, handler: () => ({ type: 'close-tab' }) },
  { pattern: /^(?:dividi orizzontale|split orizzontale|split horizontal)\b/i, handler: () => ({ type: 'split-h' }) },
  { pattern: /^(?:dividi verticale|split verticale|split vertical)\b/i, handler: () => ({ type: 'split-v' }) },
  { pattern: /^(?:tab successivo|next tab|tab dopo)\b/i, handler: () => ({ type: 'next-tab' }) },
  { pattern: /^(?:tab precedente|previous tab|tab prima)\b/i, handler: () => ({ type: 'prev-tab' }) },
  { pattern: /^(?:pannello successivo|next pane|prossimo pannello)\b/i, handler: () => ({ type: 'focus-next' }) },
  { pattern: /^(?:pannello precedente|previous pane)\b/i, handler: () => ({ type: 'focus-prev' }) },
  { pattern: /^(?:pannello sopra|pannello superiore|pane up|focus up)\b/i, handler: () => ({ type: 'focus-up' }) },
  { pattern: /^(?:pannello sotto|pannello inferiore|pane down|focus down)\b/i, handler: () => ({ type: 'focus-down' }) },
  { pattern: /^(?:ferma|termina|interrompi|kill)\s+(?:il\s+)?(?:processo|process|comando)\b/i, handler: () => ({ type: 'kill' }) },
  { pattern: /^(?:pulisci|clear|svuota)\s+(?:il\s+)?(?:terminale|terminal|schermo|screen)\b/i, handler: () => ({ type: 'clear' }) },
  { pattern: /^(?:apri esplora|open explorer|apri cartella|open folder|apri directory)\b/i, handler: () => ({ type: 'open-explorer' }) }
];

function matchTerminalCommand(text) {
  const t = String(text || '').trim().replace(/[.!?]+$/, '');
  for (const { pattern, handler } of TERMINAL_CMD_PATTERNS) {
    const match = t.match(pattern);
    if (match) return handler(match);
  }
  return null;
}

function dispatchTerminalVoice(terminalAction) {
  if (window.electronAPI && window.electronAPI.sendTerminalVoiceCommand) {
    window.electronAPI.sendTerminalVoiceCommand(terminalAction);
  }
}

// ── Esecuzione del comando ──────────────────────────────────────────
function processVoiceCommand(command, sourcePage) {
  command = String(command || '').trim();
  clearTimers();
  if (!command) { resumeListening(); return; }

  lastCommandByVoice = true;
  vcLog('sys', '[VOCE] "' + command + '"');

  // i comandi del terminale valgono solo quando la frase arriva dalla finestra Terminale
  const terminalAction = sourcePage === 'terminal.html' ? matchTerminalCommand(command) : null;
  if (terminalAction) {
    dispatchTerminalVoice(terminalAction);
    if (typeof appendLogMessage === 'function') appendLogMessage('user', '[VOCE] ' + command, 'user');
    if (typeof showToast === 'function') showToast('Terminale: ' + command, 'info', 2500);
    resumeListening();
    return;
  }

  if (typeof terminalInput === 'undefined' || !terminalInput || typeof terminalForm === 'undefined' || !terminalForm) {
    resumeListening();
    return;
  }

  awaitingResponse = true;
  setVoiceState(VoiceState.PROCESSING);
  processingTimer = setTimeout(() => {
    // risposta mai arrivata: non restare bloccati in "Elaboro"
    if (!awaitingResponse) return;
    awaitingResponse = false;
    vcLog('warn', 'Nessuna risposta dal nucleo AI: torno in ascolto.');
    resumeListening();
  }, PROCESSING_WATCHDOG_MS);

  terminalInput.value = command;
  terminalForm.dispatchEvent(new CustomEvent('submit', { cancelable: true, detail: { sourcePage, isVoice: true } }));
}

// ── Risposta e sintesi ──────────────────────────────────────────────
function ttsSpeaking() {
  return !!(window.SaviaTTS && window.SaviaTTS.isSpeaking());
}

document.addEventListener('savia-response-complete', () => {
  awaitingResponse = false;
  if (processingTimer) { clearTimeout(processingTimer); processingTimer = null; }
  if (ttsSpeaking()) { setVoiceState(VoiceState.SPEAKING); return; }   // riprende a fine sintesi
  if (voiceState === VoiceState.PROCESSING || voiceState === VoiceState.SPEAKING) resumeListening();
});

document.addEventListener('savia-speech-started', () => {
  if (voiceState === VoiceState.CAPTURING) return; // push-to-talk appena premuto: priorità all'utente
  if (captureTimer) { clearTimeout(captureTimer); captureTimer = null; }
  if (window.LocalSTT) window.LocalSTT.flush();
  setVoiceState(VoiceState.SPEAKING);
});

document.addEventListener('savia-speech-ended', () => {
  if (voiceState !== VoiceState.SPEAKING) return;
  if (confirmWaiting) { confirmWaiting = false; startCommandCapture(CONFIRM_TIMEOUT_MS); return; }
  if (awaitingResponse) { setVoiceState(VoiceState.PROCESSING); return; } // la risposta sta ancora arrivando
  resumeListening();
});

// Conferma richiesta ("Spengo il computer?"): il "sì" o il "no" si dice senza ripetere "Savia"
const CONFIRM_TIMEOUT_MS = 20000;
let confirmWaiting = false;
document.addEventListener('savia-confirm-open', () => {
  if (!voiceSupported || micFatal || !(wakeActive || lastCommandByVoice)) return;
  if (ttsSpeaking()) { confirmWaiting = true; return; }   // prima finisce di fare la domanda
  startCommandCapture(CONFIRM_TIMEOUT_MS);
});
document.addEventListener('savia-confirm-closed', () => {
  confirmWaiting = false;
  if (voiceState === VoiceState.CAPTURING && awaitingResponse) setVoiceState(VoiceState.PROCESSING);
});

document.addEventListener('savia-standby-command', () => {
  awaitingResponse = false;
  if (processingTimer) { clearTimeout(processingTimer); processingTimer = null; }
  if (ttsSpeaking() && !(window.SaviaTTS.isPaused && window.SaviaTTS.isPaused())) { setVoiceState(VoiceState.SPEAKING); return; }
  lastCommandByVoice = false;
  resumeListening();
});

// ── Push-to-talk (click sul globo / microfono / barra spaziatrice) ──
function pushToTalkOnce() {
  if (!voiceSupported) {
    vcLog('error', 'Voce non disponibile: microfono o motore vocale non accessibili.');
    return { ok: false, reason: 'unsupported' };
  }
  if (typeof playAudio === 'function' && typeof audioClick !== 'undefined') playAudio(audioClick);
  if (voiceState === VoiceState.CAPTURING) { endCapture(); return { ok: true, cancelled: true }; }
  if (voiceState === VoiceState.SPEAKING || voiceState === VoiceState.PROCESSING) interruptAll();
  micFatal = false;
  if (!wakeActive) pttSession = true;
  lastCommandByVoice = true;
  startCommandCapture();
  return { ok: true, engine: 'local' };
}

window.saviaVoiceTest = pushToTalkOnce;
window.saviaPushToTalk = pushToTalkOnce;

window.saviaVoiceDiag = async function () {
  const diag = {
    supported: voiceSupported,
    micRunning: !!(window.LocalSTT && window.LocalSTT.isRunning()),
    state: voiceState,
    wakeActive, continuousMode, bargeInEnabled,
    noiseFloor: window.LocalSTT ? +window.LocalSTT.noiseFloor().toFixed(4) : null,
    stt: null,
    tts: window.SaviaTTS ? window.SaviaTTS.info().label : null
  };
  try { if (window.electronAPI && window.electronAPI.sttStatus) diag.stt = await window.electronAPI.sttStatus(); } catch (e) { /* ignore */ }
  vcLog('sys', 'DIAGNOSI VOCE — mic:' + (diag.micRunning ? 'ok' : 'NO') + ' stato:' + diag.state + ' whisper:' + (diag.stt && diag.stt.ready ? diag.stt.model : 'non pronto') + ' voce:' + diag.tts);
  return diag;
};

// ── Interruttori ────────────────────────────────────────────────────
function setIndicator(btn, on) {
  if (!btn) return;
  btn.classList.toggle('active', on);
  btn.setAttribute('aria-pressed', String(on));
}

function updateWakeUI() {
  setIndicator(vcWakeToggle, wakeActive);
  setIndicator(vcContinuousToggle, continuousMode);
  setIndicator(vcBargeToggle, bargeInEnabled);
  if (vcWakeIndicator) vcWakeIndicator.classList.toggle('active', wakeActive);
  vcEmit('savia-voice-settings', { wakeActive, continuousMode, bargeInEnabled, wakeRequired });
}

function toggleWake(force) {
  wakeActive = typeof force === 'boolean' ? force : !wakeActive;
  try { localStorage.setItem('vc-wake', String(wakeActive)); } catch (e) { /* ignore */ }
  updateWakeUI();
  if (wakeActive) {
    micFatal = false;
    if (voiceState === VoiceState.IDLE) startWakeListener();
    else startMic();
    vcLog('sys', 'Ascolto attivo: di\' "Hey Savia" per chiamarmi.');
  } else {
    if (voiceState === VoiceState.WAKE_LISTEN || voiceState === VoiceState.CAPTURING || voiceState === VoiceState.WAKE_HEARD) stopWakeListener();
    else if (voiceState === VoiceState.IDLE) stopMic();
    vcLog('sys', 'Ascolto disattivato: il microfono è spento.');
  }
  return wakeActive;
}

function toggleContinuous(force) {
  continuousMode = typeof force === 'boolean' ? force : !continuousMode;
  try { localStorage.setItem('vc-continuous', String(continuousMode)); } catch (e) { /* ignore */ }
  updateWakeUI();
  vcLog('sys', 'Conversazione continua: ' + (continuousMode ? 'attiva' : 'disattiva'));
  return continuousMode;
}

function toggleBargeIn(force) {
  bargeInEnabled = typeof force === 'boolean' ? force : !bargeInEnabled;
  try { localStorage.setItem('vc-barge', String(bargeInEnabled)); } catch (e) { /* ignore */ }
  updateWakeUI();
  applyGate();
  return bargeInEnabled;
}

function toggleWakeRequired(force) {
  wakeRequired = typeof force === 'boolean' ? force : !wakeRequired;
  try { localStorage.setItem('vc-wake-required', String(wakeRequired)); } catch (e) { /* ignore */ }
  updateWakeUI();
  return wakeRequired;
}

window.saviaVoice = {
  state: () => voiceState,
  settings: () => ({ wakeActive, continuousMode, bargeInEnabled, wakeRequired, supported: voiceSupported }),
  toggleWakeRequired,
  _isDirected: isDirected,
  toggleWake, toggleContinuous, toggleBargeIn,
  pushToTalk: pushToTalkOnce,
  // ascolta subito (senza alternare come il pulsante): usato dalla barra rapida
  listen: () => (voiceState === VoiceState.CAPTURING ? { ok: true } : pushToTalkOnce()),
  restartMic: () => { stopMic(); micFatal = false; if (micWanted()) return startMic(); return Promise.resolve(false); },
  // esposti per i test
  _parseWake: parseWake, _isStopPhrase: isStopPhrase
};

// ── Avvio ───────────────────────────────────────────────────────────
function initVoiceControl() {
  if (voiceControlInitialized) return;
  voiceControlInitialized = true;

  if (!voiceSupported) {
    if (vcStatusText) vcStatusText.textContent = 'Non disponibile';
    if (chatVcLabel) chatVcLabel.textContent = 'N/D';
    vcEmit('savia-voice-error', { code: 'unsupported' });
    return;
  }

  try {
    continuousMode = localStorage.getItem('vc-continuous') !== 'false';
    wakeActive = localStorage.getItem('vc-wake') !== 'false';
    bargeInEnabled = localStorage.getItem('vc-barge') !== 'false';
    wakeRequired = localStorage.getItem('vc-wake-required') === 'true';
  } catch (e) { /* default */ }

  const click = () => { if (typeof playAudio === 'function' && typeof audioClick !== 'undefined') playAudio(audioClick); };
  if (vcWakeToggle) vcWakeToggle.addEventListener('click', () => { click(); toggleWake(); });
  if (vcContinuousToggle) vcContinuousToggle.addEventListener('click', () => { click(); toggleContinuous(); });
  if (vcBargeToggle) vcBargeToggle.addEventListener('click', () => { click(); toggleBargeIn(); });
  if (chatVcMic) {
    chatVcMic.style.cursor = 'pointer';
    chatVcMic.title = 'Clicca e parla';
    chatVcMic.addEventListener('click', () => pushToTalkOnce());
  }

  updateWakeUI();
  setVoiceState(VoiceState.IDLE);

  // Stato del modello (primo avvio = download): l'HUD lo mostra all'utente
  if (window.electronAPI && window.electronAPI.onSttEvent) {
    window.electronAPI.onSttEvent((ev) => {
      if (!ev) return;
      if (ev.status === 'ready') sttReady = true;
      vcEmit('savia-stt-status', ev);
      if (ev.status === 'error') vcLog('warn', ev.message);
    });
  }
  window.LocalSTT.ensureModel().then((r) => {
    if (r && r.ok) { sttReady = true; vcEmit('savia-stt-status', { status: 'ready', model: r.model }); }
  });

  if (wakeActive) {
    startWakeListener();
    vcLog('sys', 'Controllo vocale attivo.');
  }

  // Cambio dispositivi audio (cuffie collegate/scollegate): riapri il microfono
  if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) {
    let devTimer = null;
    navigator.mediaDevices.addEventListener('devicechange', () => {
      clearTimeout(devTimer);
      devTimer = setTimeout(() => {
        if (!micWanted() || voiceState === VoiceState.SPEAKING || voiceState === VoiceState.PROCESSING) return;
        if (window.LocalSTT.isSpeechActive()) return;
        window.saviaVoice.restartMic();
      }, 1200);
    });
  }

  // Heartbeat: se il microfono si è chiuso da solo, riaprilo
  setInterval(() => {
    if (!micWanted() || micFatal || micStarting) return;
    if (!window.LocalSTT.isRunning()) startMic();
  }, 5000);
}

document.addEventListener('DOMContentLoaded', () => {
  // dopo la sequenza di avvio, così il saluto iniziale non rientra nel microfono
  let started = false;
  const go = () => { if (started) return; started = true; initVoiceControl(); };
  document.addEventListener('savia-boot-complete', () => setTimeout(go, 400));
  setTimeout(go, 6000);

  // Comandi vocali inoltrati dalle altre finestre (terminale, mondo, …)
  if (window.electronAPI && window.electronAPI.onVoiceFromPage) {
    window.electronAPI.onVoiceFromPage((payload) => {
      if (!payload || !payload.command) return;
      if (voiceState === VoiceState.SPEAKING || voiceState === VoiceState.PROCESSING) interruptAll();
      processVoiceCommand(payload.command, payload.page);
    });
  }
});

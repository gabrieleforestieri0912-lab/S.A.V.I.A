'use strict';

// ============================================================
// PC CONTROL — il motore dei comandi istantanei
//
// Le azioni sono le stesse su ogni sistema; il lavoro sul sistema lo
// fa il motore giusto: windows.js (PowerShell residente con funzioni
// native), mac.js (AppleScript, Spotlight) o linux.js (wmctrl,
// xdotool, pactl, playerctl…).
//
//   pc-run      { action, ... } → { ok, say, data, error }
//   pc-suggest  { query }       → app per la barra rapida
//   pc-confirm-reply { id, ok } → risposta alle conferme
//
// Le azioni irreversibili (spegnere, eliminare, comandi di shell
// che modificano il sistema) chiedono conferma nella finestra che
// ha fatto la richiesta. Tutto finisce nel registro di audit.
// ============================================================

const path = require('path');
const fs = require('fs');
const os = require('os');
const { app, ipcMain, shell, clipboard, desktopCapturer, BrowserWindow, dialog } = require('electron');
const { norm, score } = require('./text');
const { shellRisk, isDangerous } = require('./risk');

const PLATFORM = process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'mac' : 'linux';
const B = require('./' + PLATFORM);

const AUDIT_LOG = path.join(app.getPath('userData'), 'savia-system-audit.log');
const APP_CACHE = path.join(app.getPath('userData'), 'savia-apps.json');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

function audit(action, details, result) {
  const line = JSON.stringify({ ts: new Date().toISOString(), action, details, result: String(result == null ? '' : result).slice(0, 400) });
  fs.appendFile(AUDIT_LOG, line + '\n', () => {});
}

// ── Indice delle applicazioni ────────────────────────────────────────
// Nomi italiani e alias detti a voce → come si chiamano le app (su ogni sistema)
const APP_ALIASES = {
  'calcolatrice': ['Calcolatrice', 'Calculator', 'Calcolatrice di GNOME', 'gnome-calculator', 'KCalc'],
  'blocco note': ['Blocco note', 'Notepad', 'TextEdit', 'Editor di testo', 'Text Editor', 'gedit', 'Kate'],
  'editor di testo': ['Blocco note', 'Notepad', 'TextEdit', 'Editor di testo', 'Text Editor', 'gedit'],
  'note': ['Note', 'Notes', 'Blocco note', 'Notepad'],
  'paint': ['Paint'],
  'esplora risorse': ['__explorer'],
  'esplora file': ['__explorer'],
  'file': ['__explorer'],
  'cartelle': ['__explorer'],
  'finder': ['__explorer'],
  'gestione attivita': ['__taskmgr'],
  'task manager': ['__taskmgr'],
  'monitoraggio attivita': ['__taskmgr'],
  'monitor di sistema': ['__taskmgr'],
  'pannello di controllo': ['__control'],
  'impostazioni': ['__settings'],
  'impostazioni di sistema': ['__settings'],
  'preferenze di sistema': ['__settings'],
  'prompt dei comandi': ['__cmd'],
  'cmd': ['__cmd'],
  'powershell': ['Windows PowerShell', 'PowerShell'],
  'terminale': ['Terminale', 'Windows Terminal', 'Terminal', '__cmd'],
  'browser': ['__browser'],
  'internet': ['__browser'],
  'vs code': ['Visual Studio Code'],
  'vscode': ['Visual Studio Code'],
  'visual studio code': ['Visual Studio Code'],
  'code': ['Visual Studio Code'],
  'word': ['Word', 'Microsoft Word', 'LibreOffice Writer'],
  'excel': ['Excel', 'Microsoft Excel', 'LibreOffice Calc'],
  'powerpoint': ['PowerPoint', 'Microsoft PowerPoint', 'LibreOffice Impress'],
  'outlook': ['Outlook', 'Outlook (new)', 'Microsoft Outlook'],
  'posta': ['Posta', 'Mail', 'Outlook', 'Thunderbird'],
  'mail': ['Mail', 'Posta', 'Outlook', 'Thunderbird'],
  'foto': ['Foto', 'Photos'],
  'fotocamera': ['Fotocamera', 'Camera', 'Photo Booth', 'Cheese'],
  'orologio': ['Orologio', 'Clock', 'Orologi'],
  'sveglia': ['Orologio', 'Clock', 'Orologi'],
  'calendario': ['Calendario', 'Calendar', 'Outlook (new)'],
  'promemoria': ['Promemoria', 'Reminders'],
  'messaggi': ['Messaggi', 'Messages'],
  'mappe': ['Mappe', 'Maps'],
  'meteo': ['Meteo', 'Weather'],
  'store': ['Microsoft Store', 'App Store', 'Ubuntu Software', 'Software'],
  'app store': ['App Store', 'Microsoft Store'],
  'strumento di cattura': ['Strumento di cattura', 'Snipping Tool', 'Screenshot'],
  'registratore': ['Registratore di suoni', 'Sound Recorder', 'Memo Vocali', 'Voice Memos'],
  'chrome': ['Google Chrome'],
  'google chrome': ['Google Chrome'],
  'edge': ['Microsoft Edge'],
  'firefox': ['Firefox', 'Mozilla Firefox', 'Firefox Web Browser'],
  'safari': ['Safari'],
  'whatsapp': ['WhatsApp'],
  'spotify': ['Spotify'],
  'discord': ['Discord'],
  'telegram': ['Telegram', 'Telegram Desktop'],
  'teams': ['Microsoft Teams', 'Teams'],
  'steam': ['Steam'],
  'obs': ['OBS Studio']
};

let apps = [];          // [{ name, id, exec? }]
let appsLoadedAt = 0;
let appsLoading = null;

function loadAppCache() {
  try {
    const cached = JSON.parse(fs.readFileSync(APP_CACHE, 'utf8'));
    if (Array.isArray(cached.apps) && cached.platform === PLATFORM) { apps = cached.apps; appsLoadedAt = cached.at || 0; }
  } catch (e) { /* primo avvio */ }
}

function refreshApps() {
  if (appsLoading) return appsLoading;
  appsLoading = Promise.resolve().then(() => B.listApps())
    .then((list) => {
      if (list && list.length) {
        apps = list;
        appsLoadedAt = Date.now();
        fs.writeFile(APP_CACHE, JSON.stringify({ at: appsLoadedAt, platform: PLATFORM, apps }), () => {});
      }
      return apps;
    })
    .catch(() => apps)
    .finally(() => { appsLoading = null; });
  return appsLoading;
}

const asLaunch = (a) => ({ name: a.name, launch: { type: 'appid', id: a.id }, entry: a });

function findApp(query) {
  const q = norm(query);
  if (!q) return null;
  const alias = APP_ALIASES[q];
  if (alias) {
    for (const target of alias) {
      if (B.builtins[target]) return Object.assign({ score: 100 }, B.builtins[target]);
      const hit = apps.find(a => norm(a.name) === norm(target)) || apps.find(a => norm(a.name).startsWith(norm(target)));
      if (hit) return Object.assign({ score: 99 }, asLaunch(hit));
    }
  }
  let best = null;
  for (const a of apps) {
    const s = score(q, a.name);
    if (s > (best ? best.score : 0)) best = Object.assign({ score: s }, asLaunch(a));
  }
  return best && best.score >= 60 ? best : null;
}

function suggestApps(query, limit) {
  const q = norm(query);
  if (!q) return [];
  return apps.map(a => ({ name: a.name, score: score(q, a.name) }))
    .filter(a => a.score >= 60).sort((a, b) => b.score - a.score).slice(0, limit || 6);
}

// ── Finestre ─────────────────────────────────────────────────────────
function ownPids() {
  const pids = new Set([process.pid]);
  try { for (const m of app.getAppMetrics()) pids.add(m.pid); } catch (e) { /* ignore */ }
  return pids;
}
const isOurs = (pid) => ownPids().has(pid);

let lastExternal = null;   // ultima finestra (o app) in primo piano che non è SAVIA
let lastExternalAt = 0;

async function trackForeground() {
  try {
    const fg = await B.foreground();
    if (fg && fg.id && !isOurs(fg.pid) && fg.title && !/^Program Manager$/.test(fg.title)) {
      lastExternal = fg;
      lastExternalAt = Date.now();
    }
  } catch (e) { /* ignore */ }
}

async function windowsList() {
  return (await B.windows()).filter(w => !isOurs(w.pid));
}

// trova la finestra di un'app ("chrome", "spotify", "il documento word")
async function findWindow(query) {
  const list = await windowsList();
  let best = null;
  for (const w of list) {
    const s = Math.max(score(query, w.process), score(query, w.title) - 4,
      ...w.title.split(/ [-–—|] /).map(part => score(query, part) - 2));
    if (s > (best ? best.score : 0)) best = Object.assign({ score: s }, w);
  }
  return best && best.score >= 60 ? best : null;
}

function prettyName(w) {
  const own = B.displayName(w);
  if (own) return own;
  const fromApp = apps.find(a => score(w.process, a.name) >= 84);
  if (fromApp) return fromApp.name;
  return w.process ? w.process.charAt(0).toUpperCase() + w.process.slice(1) : w.title;
}

// ── Ricerca file (indice del sistema, poi scansione veloce) ──────────
const NOISY_PATH = /[\\/](node_modules|\.git|\.next|\.cache|AppData|Library|__pycache__|\.venv|venv|dist|build|\.local|\.Trash)[\\/]/i;

async function searchFiles(query, limit) {
  limit = Math.max(1, Math.min(30, limit || 12));
  const q = String(query || '').trim();
  if (!q) return [];
  const words = q.replace(/["'*%_[\]]/g, ' ').split(/\s+/).filter(w => w.length > 1);
  if (!words.length) return [];
  try {
    const found = await B.searchFiles(words, limit);
    const clean = (found || []).filter(p => !NOISY_PATH.test(p));
    if (clean.length) return clean.slice(0, limit).map(p => ({ path: p, name: path.basename(p) }));
  } catch (e) { /* indice non disponibile: si scansiona */ }
  return walkSearch(q, limit);
}

function userFolders() {
  const list = [];
  for (const key of ['desktop', 'documents', 'downloads', 'pictures', 'music', 'videos']) {
    try { list.push(app.getPath(key)); } catch (e) { /* ignore */ }
  }
  list.push(path.join(os.homedir(), 'OneDrive'));
  return [...new Set(list)].filter(d => fs.existsSync(d));
}

function walkSearch(query, limit) {
  const words = norm(query).split(' ').filter(Boolean);
  const results = [];
  const deadline = Date.now() + 1800;
  const skip = /^(node_modules|\.git|AppData|Library|\$Recycle\.Bin|\.cache|venv|\.venv|__pycache__|\.Trash)$/i;
  const stack = userFolders().map(r => ({ dir: r, depth: 0 }));
  while (stack.length && results.length < limit && Date.now() < deadline) {
    const { dir, depth } = stack.shift();
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { continue; }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      const n = norm(e.name);
      if (words.every(w => n.includes(w))) results.push({ path: full, name: e.name });
      if (e.isDirectory() && depth < 6 && !skip.test(e.name)) stack.push({ dir: full, depth: depth + 1 });
      if (results.length >= limit) break;
    }
  }
  return results;
}

// ── Cartelle note ────────────────────────────────────────────────────
const FOLDERS = {
  download: 'downloads', downloads: 'downloads', scaricati: 'downloads',
  documenti: 'documents', documents: 'documents',
  desktop: 'desktop', scrivania: 'desktop',
  immagini: 'pictures', foto: 'pictures', pictures: 'pictures',
  musica: 'music', music: 'music',
  video: 'videos', videos: 'videos', filmati: 'videos',
  home: 'home', utente: 'home'
};

function folderPath(name) {
  const key = FOLDERS[norm(name).replace(/^(la |le |i |il |cartella |cartella dei |cartella delle )/, '')];
  if (!key) return null;
  try { return app.getPath(key); } catch (e) { return null; }
}

// ── Scorciatoie con nome: [Windows e Linux, macOS] ───────────────────
const SHORTCUTS = {
  copy: ['ctrl+c', 'meta+c'], paste: ['ctrl+v', 'meta+v'], cut: ['ctrl+x', 'meta+x'], select_all: ['ctrl+a', 'meta+a'],
  undo: ['ctrl+z', 'meta+z'], redo: ['ctrl+y', 'meta+shift+z'], save: ['ctrl+s', 'meta+s'], refresh: ['f5', 'meta+r'],
  new_tab: ['ctrl+t', 'meta+t'], close_tab: ['ctrl+w', 'meta+w'], reopen_tab: ['ctrl+shift+t', 'meta+shift+t'],
  next_tab: ['ctrl+tab', 'ctrl+tab'], prev_tab: ['ctrl+shift+tab', 'ctrl+shift+tab'], switch_window: ['alt+tab', 'meta+tab'],
  fullscreen: ['f11', 'ctrl+meta+f'], zoom_in: ['ctrl+plus', 'meta+plus'], zoom_out: ['ctrl+minus', 'meta+minus'], find: ['ctrl+f', 'meta+f'],
  back: ['alt+left', 'meta+left'], forward: ['alt+right', 'meta+right'], scroll_down: ['pagedown', 'pagedown'], scroll_up: ['pageup', 'pageup'],
  top: ['ctrl+home', 'meta+up'], bottom: ['ctrl+end', 'meta+down'], address_bar: ['ctrl+l', 'meta+l'], new_window: ['ctrl+n', 'meta+n']
};

// ── Conferme nella finestra che ha chiesto ───────────────────────────
const pendingConfirms = new Map();
let confirmSeq = 0;

function confirm(sender, request) {
  const id = ++confirmSeq;
  return new Promise((resolve) => {
    const done = (ok) => {
      if (!pendingConfirms.has(id)) return;
      pendingConfirms.delete(id);
      clearTimeout(timer);
      // la scheda di conferma sparisce ovunque fosse mostrata
      for (const w of BrowserWindow.getAllWindows()) { try { w.webContents.send('pc-confirm-closed', { id, ok: !!ok }); } catch (e) { /* ignore */ } }
      resolve(!!ok);
    };
    const timer = setTimeout(() => done(false), 45000);
    pendingConfirms.set(id, done);
    const target = sender && !sender.isDestroyed() ? sender : null;
    if (target) {
      target.send('pc-confirm-request', Object.assign({ id }, request));
    } else {
      dialog.showMessageBox({ type: 'warning', buttons: ['Annulla', 'Esegui'], defaultId: 0, cancelId: 0, title: request.title, message: request.title, detail: request.detail || '' })
        .then(r => done(r.response === 1)).catch(() => done(false));
    }
  });
}

// ── Guarda lo schermo (modello di visione locale) ────────────────────
async function lookScreen(question) {
  const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 1600, height: 900 } });
  if (!sources.length) throw new Error('nessuno schermo trovato');
  const jpeg = sources[0].thumbnail.toJPEG(82).toString('base64');
  let models = [];
  try {
    const r = await fetch('http://127.0.0.1:11434/api/tags', { signal: AbortSignal.timeout(2500) });
    models = ((await r.json()).models || []).map(m => m.name);
  } catch (e) { throw new Error('per guardare lo schermo serve Ollama acceso'); }
  const prefer = ['qwen2.5vl', 'gemma3', 'minicpm-v', 'llava', 'granite3.2-vision', 'llama3.2-vision', 'moondream'];
  const model = prefer.map(p => models.find(m => m.startsWith(p))).find(Boolean);
  if (!model) throw new Error('nessun modello di visione installato in Ollama');
  const prompt = (question && question.trim() ? question.trim() + '\n\n' : 'Descrivi cosa c\'è sullo schermo: quale programma è aperto, cosa mostra e i testi importanti.\n\n') +
    'Rispondi in italiano, in modo conciso e preciso.';
  const res = await fetch('http://127.0.0.1:11434/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, stream: false, keep_alive: '10m', messages: [{ role: 'user', content: prompt, images: [jpeg] }] }),
    signal: AbortSignal.timeout(120000)
  });
  if (!res.ok) throw new Error('il modello di visione ha risposto ' + res.status);
  const data = await res.json();
  return { model, text: (data.message && data.message.content || '').trim() };
}

// ── Azioni ───────────────────────────────────────────────────────────
const MEDIA_SAY = { playpause: 'Play/pausa.', play: 'Riprendo.', pause: 'In pausa.', next: 'Traccia successiva.', prev: 'Traccia precedente.', stop: 'Fermato.' };
const cap = (s) => String(s).charAt(0).toUpperCase() + String(s).slice(1);

const ACTIONS = {
  async open_app({ name, fallbackUrl }) {
    const hit = findApp(name);
    // un sito noto vince su un'app che gli somiglia soltanto ("google" ≠ Google Chrome)
    if (fallbackUrl && (!hit || hit.score < 95)) {
      await shell.openExternal(fallbackUrl);
      return { ok: true, say: 'Apro ' + cap(name) + '.', data: { url: fallbackUrl } };
    }
    if (!hit) {
      if (!appsLoadedAt || Date.now() - appsLoadedAt > 600000) refreshApps();
      return { ok: false, error: `Non trovo un'app chiamata «${name}».` };
    }
    await B.launch(hit.launch, hit.entry);
    return { ok: true, say: `Avvio ${hit.name}.`, data: { name: hit.name } };
  },

  async open_target({ target }) {
    const t = String(target || '').trim();
    if (!t) return { ok: false, error: 'Niente da aprire.' };
    if (/^(https?:|mailto:|ms-[a-z-]+:|x-apple[a-z.-]*:|spotify:|whatsapp:|steam:|tel:)/i.test(t)) {
      await shell.openExternal(t);
      return { ok: true, say: 'Fatto.' };
    }
    const folder = folderPath(t);
    const p = folder || t.replace(/^~(?=[\\/]|$)/, os.homedir());
    if (fs.existsSync(p)) {
      // openPath ritorna solo quando il programma è partito (anche 10 s): un errore arriva subito, il resto no
      const err = await Promise.race([shell.openPath(p), sleep(400).then(() => '')]);
      if (err) return { ok: false, error: err };
      return { ok: true, say: `Apro ${path.basename(p) || p}.`, data: { path: p } };
    }
    return { ok: false, error: `Non trovo «${t}».` };
  },

  async open_settings({ page }) {
    await B.settings(page || null);
    return { ok: true, say: '' };
  },

  async reveal({ path: p }) {
    if (!p || !fs.existsSync(p)) return { ok: false, error: 'File non trovato.' };
    shell.showItemInFolder(p);
    return { ok: true, say: 'Ecco la cartella.' };
  },

  async close_app({ name }) {
    if (/^(questa|la|questa finestra|finestra|attiva)$/i.test(String(name || '').trim()) || !name) {
      if (B.name !== 'windows') await trackForeground();
      const w = lastExternal;
      if (!w) return { ok: false, error: 'Non so quale finestra chiudere.' };
      await B.close(w);
      return { ok: true, say: B.name === 'mac' ? `Chiudo ${w.title}.` : 'Finestra chiusa.', data: { title: w.title } };
    }
    const all = await windowsList();
    const w = await findWindow(name);
    if (!w) return { ok: false, error: `${cap(name)} non sembra aperto.` };
    // chiusura gentile (come la X della finestra: l'app può chiedere di salvare)
    const count = await B.closeApp(w, all);
    return { ok: true, say: `Chiudo ${prettyName(w)}.`, data: { process: w.process, windows: count } };
  },

  async focus_app({ name, fallbackUrl }) {
    const w = await findWindow(name).catch(() => null);
    if (!w) {
      const opened = await ACTIONS.open_app({ name, fallbackUrl });
      return opened.ok ? opened : { ok: false, error: `${cap(name)} non è aperto.` };
    }
    await B.focus(w);
    lastExternal = w;
    lastExternalAt = Date.now();
    return { ok: true, say: `Ecco ${prettyName(w)}.`, data: { title: w.title } };
  },

  async window({ op, name }) {
    if (op === 'minimize_all') { await B.minimizeAll(); return { ok: true, say: 'Ecco il desktop.' }; }
    if (op === 'switch') { await B.keys(SHORTCUTS.switch_window[B.name === 'mac' ? 1 : 0]); return { ok: true, say: '' }; }
    if (!name && B.name !== 'windows') await trackForeground();
    const w = name ? await findWindow(name) : lastExternal;
    if (!w) return { ok: false, error: 'Non so quale finestra.' };
    await B.windowOp(w, op);
    return { ok: true, say: { minimize: 'Ridotta a icona.', maximize: 'Ingrandita.', restore: 'Ripristinata.', snap_left: 'Fatto.', snap_right: 'Fatto.' }[op] || 'Fatto.' };
  },

  async volume({ op, value }) {
    if (op === 'get') {
      const v = await B.volumeGet();
      return { ok: true, say: v.muted ? `Volume al ${v.value}%, in muto.` : `Volume al ${v.value}%.`, data: v };
    }
    if (op === 'mute' || op === 'unmute') {
      await B.mute(op === 'mute');
      return { ok: true, say: op === 'mute' ? 'Audio disattivato.' : 'Audio riattivato.' };
    }
    let target = Number(value);
    if (op === 'up' || op === 'down') {
      const v = await B.volumeGet();
      const step = Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : 10;
      target = v.value + (op === 'up' ? step : -step);
    }
    if (!Number.isFinite(target)) return { ok: false, error: 'Volume non valido.' };
    target = Math.max(0, Math.min(100, Math.round(target)));
    await B.volumeSet(target);
    return { ok: true, say: `Volume al ${target}%.`, data: { value: target } };
  },

  async brightness({ op, value }) {
    let target = Number(value);
    if (op === 'up' || op === 'down' || op === 'get') {
      const cur = await B.brightnessGet();
      if (op === 'get') return { ok: true, say: `Luminosità al ${cur}%.`, data: { value: cur } };
      target = cur + (op === 'up' ? 1 : -1) * (Number(value) > 0 ? Number(value) : 15);
    }
    if (!Number.isFinite(target)) return { ok: false, error: 'Luminosità non valida.' };
    target = Math.max(0, Math.min(100, Math.round(target)));
    await B.brightnessSet(target);
    return { ok: true, say: `Luminosità al ${target}%.`, data: { value: target } };
  },

  async media({ op }) {
    await B.media(op);
    return { ok: true, say: MEDIA_SAY[op] || 'Fatto.' };
  },

  async keys({ combo, shortcut }) {
    const keys = shortcut ? (SHORTCUTS[shortcut] || [])[B.name === 'mac' ? 1 : 0] : combo;
    if (!keys) return { ok: false, error: 'Scorciatoia sconosciuta.' };
    const target = await B.focusExternal(lastExternal, isOurs);
    if (target && B.name === 'windows' && !(await isFront(target))) return { ok: false, error: frontError(target) };
    await B.keys(keys);
    return { ok: true, say: '' };
  },

  async type({ text, enter }) {
    const t = String(text || '');
    if (!t) return { ok: false, error: 'Niente da scrivere.' };
    const target = await B.focusExternal(lastExternal, isOurs);
    if (!target && B.name === 'windows') return { ok: false, error: 'Non c\'è una finestra in cui scrivere.' };
    if (target && B.name === 'windows' && !(await isFront(target))) return { ok: false, error: frontError(target) };
    await B.typeText(t + (enter ? '\n' : ''));
    return { ok: true, say: '', data: { window: target ? target.title : '' } };
  },

  async clipboard({ op, text }) {
    if (op === 'set') { clipboard.writeText(String(text || '')); return { ok: true, say: 'Copiato negli appunti.' }; }
    return { ok: true, say: '', data: { text: clipboard.readText() } };
  },

  async lock() {
    await B.lock();
    return { ok: true, say: B.name === 'mac' ? 'Schermo spento.' : 'PC bloccato.' };
  },

  async power({ op }, sender) {
    const labels = { shutdown: 'Spegnere il computer', restart: 'Riavviare il computer', sleep: 'Mettere il computer in sospensione', logoff: 'Disconnettere l\'utente' };
    if (!labels[op]) return { ok: false, error: 'Operazione non valida.' };
    const ok = await confirm(sender, { title: labels[op] + '?', detail: op === 'sleep' ? '' : 'I programmi aperti verranno chiusi: salva prima il lavoro.', risk: 'high', confirmLabel: labels[op].split(' ')[0] });
    if (!ok) return { ok: false, cancelled: true, error: 'Annullato.' };
    await B.power(op);
    const soon = B.name === 'windows' ? ' tra cinque secondi' : '';
    return { ok: true, say: { shutdown: `Spengo${soon}.`, restart: `Riavvio${soon}.`, sleep: 'Buonanotte.', logoff: 'Disconnessione.' }[op] };
  },

  async empty_bin(args, sender) {
    const ok = await confirm(sender, { title: 'Svuotare il cestino?', detail: 'I file nel cestino verranno eliminati per sempre.', risk: 'high', confirmLabel: 'Svuota' });
    if (!ok) return { ok: false, cancelled: true, error: 'Annullato.' };
    await B.emptyBin();
    return { ok: true, say: 'Cestino svuotato.' };
  },

  async screenshot({ open }) {
    const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 3840, height: 2160 } });
    if (!sources.length) return { ok: false, error: 'Nessuno schermo trovato.' };
    const dir = path.join(app.getPath('pictures'), 'SAVIA');
    fs.mkdirSync(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
    const file = path.join(dir, `schermata-${stamp}.png`);
    fs.writeFileSync(file, sources[0].thumbnail.toPNG());
    clipboard.writeImage(sources[0].thumbnail);
    if (open) shell.showItemInFolder(file);
    return { ok: true, say: 'Schermata salvata e copiata.', data: { path: file } };
  },

  async snip() {
    await B.snip();
    return { ok: true, say: '' };
  },

  async search_files({ query, limit }) {
    const results = await searchFiles(query, limit);
    if (!results.length) return { ok: true, say: `Nessun file trovato per «${query}».`, data: { results } };
    return { ok: true, say: results.length === 1 ? `Trovato: ${results[0].name}.` : `Trovati ${results.length} file.`, data: { results } };
  },

  async list_windows() {
    const list = await windowsList();
    return { ok: true, say: '', data: { windows: list.map(w => ({ app: w.process, title: w.title, minimized: w.minimized })) } };
  },

  async active_window() {
    await trackForeground();
    return { ok: true, say: '', data: lastExternal ? { title: lastExternal.title } : {} };
  },

  async list_dir({ path: p }) {
    const dir = folderPath(p) || String(p || os.homedir()).replace(/^~/, os.homedir());
    const entries = fs.readdirSync(dir, { withFileTypes: true }).slice(0, 200).map(e => (e.isDirectory() ? '📁 ' : '') + e.name);
    return { ok: true, say: '', data: { path: dir, entries } };
  },

  async read_file({ path: p }) {
    const file = String(p || '').replace(/^~/, os.homedir());
    const stat = fs.statSync(file);
    if (stat.size > 2 * 1024 * 1024) return { ok: false, error: 'File troppo grande da leggere qui.' };
    return { ok: true, say: '', data: { path: file, content: fs.readFileSync(file, 'utf8').slice(0, 20000) } };
  },

  async write_file({ path: p, content }, sender) {
    const file = String(p || '').replace(/^~/, os.homedir());
    if (!file || !path.isAbsolute(file)) return { ok: false, error: 'Serve un percorso completo.' };
    if (fs.existsSync(file)) {
      const ok = await confirm(sender, { title: 'Sovrascrivere ' + path.basename(file) + '?', detail: file, risk: 'medium', confirmLabel: 'Sovrascrivi' });
      if (!ok) return { ok: false, cancelled: true, error: 'Annullato.' };
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, String(content || ''), 'utf8');
    return { ok: true, say: `${path.basename(file)} salvato.`, data: { path: file } };
  },

  async exec({ command, cwd }, sender) {
    const cmd = String(command || '').trim();
    if (!cmd) return { ok: false, error: 'Comando vuoto.' };
    if (shellRisk(cmd) !== 'safe') {
      const ok = await confirm(sender, { title: 'Eseguire questo comando?', detail: cmd, code: true, risk: isDangerous(cmd) ? 'high' : 'medium', confirmLabel: 'Esegui' });
      if (!ok) return { ok: false, cancelled: true, error: 'Comando annullato.' };
    }
    const r = await B.shell(cmd, cwd, 60000);
    const output = (r.out + (r.err ? '\n' + r.err : '')).trim().slice(0, 8000);
    return { ok: r.code === 0, say: r.code === 0 ? 'Fatto.' : 'Il comando ha dato errore.', data: { output, code: r.code }, error: r.code === 0 ? undefined : (r.err || output || 'codice ' + r.code).slice(0, 400) };
  },

  // ── dentro le finestre: pulsanti, link, campi, testo (anche nel browser) ──
  async ui_click({ name }, sender) {
    const w = await uiTarget();
    let hit = await B.uiClick(w, String(name || ''), false);
    // l'elemento si preme solo col mouse: serve la finestra davanti
    if (hit && hit.needFront) {
      if (!(await isFront(w))) return { ok: false, error: frontError(w) };
      hit = await B.uiClick(w, String(name || ''), true);
    }
    if (!hit) return { ok: false, error: `Non trovo «${name}» in questa finestra.` };
    return { ok: true, say: hit.name ? `Premo «${hit.name}».` : 'Fatto.', data: hit };
  },

  async ui_type({ field, text, enter, replace }) {
    const t = String(text || '');
    if (!t) return { ok: false, error: 'Niente da scrivere.' };
    const w = await uiTarget();
    if (field) {
      let hit = null;
      for (const name of fieldNames(field)) { hit = await B.uiSetField(w, name, t, replace !== false); if (hit) break; }
      if (!hit) return { ok: false, error: `Non trovo il campo «${field}».` };
      if (hit.mode === 'set') {
        if (enter) { if (await isFront(w)) await B.keys('enter'); else return { ok: false, error: frontError(w) }; }
        return { ok: true, say: '', data: { field: hit.name } };
      }
      // il campo vuole la tastiera: solo se la finestra è davvero davanti
      if (!(await isFront(w))) return { ok: false, error: frontError(w) };
      await sleep(80);
      if (replace !== false) await B.keys(SHORTCUTS.select_all[B.name === 'mac' ? 1 : 0]);
    } else if (!(await isFront(w))) {
      return { ok: false, error: frontError(w) };
    }
    await B.typeText(t + (enter ? '\n' : ''));
    return { ok: true, say: '', data: { field: field || '' } };
  },

  async ui_read({ max }) {
    const w = await uiTarget(false);
    const text = String(await B.uiRead(w, Math.min(20000, max || 8000)) || '').replace(/\r/g, '').replace(/\n{3,}/g, '\n\n').trim();
    if (!text) return { ok: false, error: 'In questa finestra non trovo testo da leggere.' };
    return { ok: true, say: text, data: { title: w.title, text } };
  },

  async ui_elements({ max }) {
    const w = await uiTarget(false);
    const list = await B.uiList(w, max || 80);
    if (!list.length) return { ok: false, error: 'In questa finestra non trovo pulsanti o campi.' };
    return { ok: true, say: list.map(e => `${e.kind}: ${e.name || '(senza nome)'}`).join('\n'), data: { title: w.title, elements: list } };
  },

  async look_screen({ question }) {
    const r = await lookScreen(question);
    return { ok: true, say: r.text, data: r };
  }
};

// nomi con cui un campo può comparire nella pagina ("ricerca" → "Cerca", "Search"…)
const FIELD_SYNONYMS = [
  [/^(ricerca|cerca|search)$/i, ['cerca', 'ricerca', 'search', 'cerca su google']],
  [/^(indirizzo|barra degli indirizzi|url)$/i, ['barra degli indirizzi e di ricerca', 'indirizzo', 'address and search bar', 'url']],
  [/^(e-?mail|mail|posta)$/i, ['email', 'e-mail', 'indirizzo email', 'posta elettronica', 'mail']],
  [/^(password|parola d'ordine)$/i, ['password', 'passwd']],
  [/^(utente|nome utente|username)$/i, ['nome utente', 'username', 'utente', 'email o nome utente']],
  [/^(messaggio|testo)$/i, ['messaggio', 'scrivi un messaggio', 'testo', 'message']],
  [/^(oggetto)$/i, ['oggetto', 'subject']],
  [/^(destinatario|a)$/i, ['a', 'destinatari', 'to']]
];
function fieldNames(field) {
  const f = String(field).trim();
  for (const [rx, names] of FIELD_SYNONYMS) if (rx.test(f)) return [f].concat(names.filter(n => n !== f.toLowerCase()));
  return [f];
}

// la finestra è davvero in primo piano? (Windows non sempre concede il primo piano a chi è dietro)
async function isFront(w) {
  if (B.name !== 'windows') return true;
  const fg = await B.foreground().catch(() => null);
  return !!(fg && fg.id && fg.id === w.id);
}
function frontError(w) {
  return `Windows non mi lascia portare davanti «${String(w.title || '').slice(0, 60)}»: cliccaci sopra e ripeti il comando.`;
}

// la finestra su cui agire: quella in primo piano che non è SAVIA (portata davanti se serve)
async function uiTarget(bringFront) {
  if (!B.uiClick) throw new Error(`Su ${B.label} premere pulsanti e leggere le pagine non è ancora disponibile.`);
  let w = bringFront === false ? (await trackForeground(), lastExternal) : await B.focusExternal(lastExternal, isOurs);
  // nessuna finestra in primo piano (per esempio appena dopo lo sblocco): la prima visibile dall'alto
  if (!w || !w.id) {
    const top = (await windowsList().catch(() => [])).find(x => !x.minimized);
    if (top) { w = top; lastExternal = top; lastExternalAt = Date.now(); if (bringFront !== false) await B.focus(top).catch(() => {}); }
  }
  if (!w || !w.id) throw new Error('Non c\'è una finestra su cui agire.');
  if (bringFront !== false) await sleep(120);
  return w;
}

async function run(req, sender) {
  const action = req && req.action;
  const fn = ACTIONS[action];
  if (!fn) return { ok: false, error: `Azione sconosciuta: ${action}` };
  const t0 = Date.now();
  try {
    const result = await fn(req, sender);
    result.ms = Date.now() - t0;
    if (!['list_windows', 'active_window', 'search_files', 'list_dir', 'read_file', 'look_screen', 'clipboard', 'ui_read', 'ui_elements'].includes(action)) {
      audit('pc:' + action, Object.assign({}, req, { content: undefined }), result.ok ? 'ok' : (result.error || 'errore'));
    }
    return result;
  } catch (e) {
    audit('pc:' + action, req, 'errore: ' + e.message);
    return { ok: false, error: e.message, ms: Date.now() - t0 };
  }
}

function suggest(query) {
  return { apps: suggestApps(query, 6).map(a => ({ kind: 'app', name: a.name, score: a.score })) };
}

let trackTimer = null;

function init() {
  loadAppCache();
  Promise.resolve(B.start()).then(() => {
    refreshApps();
    searchFiles('savia-warmup', 1).catch(() => {});
    trackTimer = setInterval(trackForeground, B.trackInterval || 2000);
  });

  ipcMain.handle('pc-run', (event, req) => run(req || {}, event.sender));
  ipcMain.handle('pc-suggest', (event, { query } = {}) => suggest(query));
  ipcMain.handle('pc-context', async () => {
    const age = Date.now() - lastExternalAt;
    return { activeWindow: lastExternal && age < 10 * 60000 ? lastExternal.title : '', apps: apps.length, platform: PLATFORM, os: B.label, shell: B.shellName };
  });
  ipcMain.handle('pc-refresh-apps', async () => ({ count: (await refreshApps()).length }));
  ipcMain.handle('pc-confirm-reply', (event, { id, ok } = {}) => {
    const done = pendingConfirms.get(id);
    if (done) done(ok);
    return true;
  });
}

function stop() {
  if (trackTimer) clearInterval(trackTimer);
  B.stop();
}

module.exports = {
  init, stop, run, shellRisk, score, findApp, searchFiles, PLATFORM,
  _backend: B, _ps: B._ps, _setApps: (a) => { apps = a; }
};

'use strict';

// ============================================================
// Motore macOS: AppleScript (osascript), Spotlight (mdfind), open.
// Tasti e testo simulati richiedono il permesso «Accessibilità»;
// il primo controllo di un'app chiede il permesso «Automazione».
// ============================================================

const fs = require('fs');
const os = require('os');
const path = require('path');
const { app, shell } = require('electron');
const { run, must, detached, has } = require('./proc');
const { parseKeys, MODIFIERS } = require('./text');

const ACCESSIBILITY_HINT = 'Consenti a SAVIA di controllare il computer: Impostazioni di Sistema › Privacy e sicurezza › Accessibilità.';

const asq = (s) => '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';

async function osa(script, timeout) {
  const r = await run('osascript', ['-'], { input: script, timeout: timeout || 8000 });
  if (r.code !== 0) {
    if (/not allowed assistive access|non è consentito|-1719|-25211/i.test(r.err)) throw new Error(ACCESSIBILITY_HINT);
    if (/-1743|not authorized to send Apple events|non autorizzat/i.test(r.err)) throw new Error('Consenti a SAVIA di controllare le altre app: Impostazioni di Sistema › Privacy e sicurezza › Automazione.');
    throw new Error(r.err || 'AppleScript non riuscito');
  }
  return r.out;
}

// codici tasto di macOS per i tasti che non sono lettere
const KEY_CODES = {
  enter: 36, esc: 53, tab: 48, space: 49, backspace: 51, delete: 117, home: 115, end: 119, pageup: 116, pagedown: 121,
  up: 126, down: 125, left: 123, right: 124,
  f1: 122, f2: 120, f3: 99, f4: 118, f5: 96, f6: 97, f7: 98, f8: 100, f9: 101, f10: 109, f11: 103, f12: 111
};
const MOD_NAMES = { ctrl: 'control down', shift: 'shift down', alt: 'option down', meta: 'command down' };

function keyScript(keys) {
  const mods = keys.filter(k => MODIFIERS.has(k)).map(k => MOD_NAMES[k]);
  const main = keys.filter(k => !MODIFIERS.has(k));
  if (main.length !== 1) throw new Error('Combinazione di tasti non valida.');
  const k = main[0];
  const using = mods.length ? ` using {${mods.join(', ')}}` : '';
  if (KEY_CODES[k] != null) return `tell application "System Events" to key code ${KEY_CODES[k]}${using}`;
  const ch = k === 'plus' ? '+' : k === 'minus' ? '-' : k;
  if (!/^[a-z0-9+-]$/.test(ch)) throw new Error('Tasto non supportato su macOS: ' + k);
  return `tell application "System Events" to keystroke ${asq(ch)}${using}`;
}

const SETTINGS = {
  wifi: 'com.apple.wifi-settings-extension', bluetooth: 'com.apple.BluetoothSettings', sound: 'com.apple.Sound-Settings.extension',
  microphone: 'com.apple.settings.PrivacySecurity.extension?Privacy_Microphone', camera: 'com.apple.settings.PrivacySecurity.extension?Privacy_Camera',
  display: 'com.apple.Displays-Settings.extension', notifications: 'com.apple.Notifications-Settings.extension',
  updates: 'com.apple.Software-Update-Settings.extension', battery: 'com.apple.Battery-Settings.extension', power: 'com.apple.Battery-Settings.extension',
  printers: 'com.apple.Print-Scan-Settings.extension', startup: 'com.apple.LoginItems-Settings.extension',
  privacy: 'com.apple.settings.PrivacySecurity.extension', account: 'com.apple.Users-Groups-Settings.extension',
  wallpaper: 'com.apple.Wallpaper-Settings.extension', theme: 'com.apple.Appearance-Settings.extension',
  mouse: 'com.apple.Mouse-Settings.extension', keyboard: 'com.apple.Keyboard-Settings.extension',
  language: 'com.apple.Localization-Settings.extension', datetime: 'com.apple.Date-Time-Settings.extension',
  storage: 'com.apple.settings.Storage', vpn: 'com.apple.NetworkExtensionSettingsUI.NESettingsUIExtension',
  network: 'com.apple.Network-Settings.extension', hotspot: 'com.apple.Sharing-Settings.extension',
  airplane: 'com.apple.wifi-settings-extension', accessibility: 'com.apple.Accessibility-Settings.extension'
};

const MEDIA_CMD = { playpause: 'playpause', play: 'play', pause: 'pause', next: 'next track', prev: 'previous track', stop: 'pause' };

const APP_DIRS = ['/Applications', '/Applications/Utilities', '/System/Applications', '/System/Applications/Utilities', path.join(os.homedir(), 'Applications')];

const backend = {
  name: 'mac',
  label: 'macOS',
  shellName: 'zsh',
  trackInterval: 4000,

  start() { return Promise.resolve(true); },
  stop() {},

  async listApps() {
    const list = [];
    const seen = new Set();
    const add = (full) => {
      const name = path.basename(full, '.app');
      if (seen.has(name)) return;
      seen.add(name);
      list.push({ name, id: full });
    };
    for (const dir of APP_DIRS) {
      let entries = [];
      try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { continue; }
      for (const e of entries) {
        const full = path.join(dir, e.name);
        if (e.name.endsWith('.app')) add(full);
        else if (e.isDirectory() && !e.name.startsWith('.')) {
          // cartelle di suite (es. Microsoft Office, Adobe)
          try { for (const s of fs.readdirSync(full)) if (s.endsWith('.app')) add(path.join(full, s)); } catch (err) { /* ignore */ }
        }
      }
    }
    if (fs.existsSync('/System/Library/CoreServices/Finder.app')) add('/System/Library/CoreServices/Finder.app');
    return list;
  },

  builtins: {
    __explorer: { name: 'Finder', launch: { type: 'appid', id: 'Finder' } },
    __taskmgr: { name: 'Monitoraggio Attività', launch: { type: 'appid', id: 'Activity Monitor' } },
    __control: { name: 'Impostazioni di Sistema', launch: { type: 'settings' } },
    __settings: { name: 'Impostazioni di Sistema', launch: { type: 'settings' } },
    __cmd: { name: 'Terminale', launch: { type: 'appid', id: 'Terminal' } },
    __browser: { name: 'Browser', launch: { type: 'uri', uri: 'https://www.google.com' } }
  },

  async launch(l) {
    if (l.type === 'uri') return shell.openExternal(l.uri);
    if (l.type === 'settings') return this.settings(null);
    if (l.type === 'exe') return detached(l.file, l.args);
    await must('open', ['-a', l.id], { timeout: 8000 });
  },

  // su macOS si lavora per app (i titoli delle finestre richiederebbero più permessi)
  async foreground() {
    const out = await osa('tell application "System Events"\nset p to first application process whose frontmost is true\nreturn ((unix id of p) as text) & tab & (name of p)\nend tell', 4000);
    const [pid, ...name] = out.split('\t');
    const title = name.join('\t').trim();
    return { id: title, pid: Number(pid), title };
  },

  async windows() {
    const out = await osa('set out to ""\ntell application "System Events"\nrepeat with p in (every application process whose background only is false)\nset out to out & ((unix id of p) as text) & tab & (name of p) & linefeed\nend repeat\nend tell\nreturn out', 6000);
    return out.split('\n').map(l => l.split('\t')).filter(p => p.length >= 2 && p[1].trim())
      .map(([pid, name]) => ({ id: name.trim(), pid: Number(pid), process: name.trim(), title: name.trim(), minimized: false }));
  },

  isHosted() { return false; },
  displayName(w) { return w.process; },

  focus(w) { return osa(`tell application ${asq(w.process)} to activate`); },
  close(w) { return osa(`tell application ${asq(w.process)} to quit`); },
  async closeApp(w) { await this.close(w); return 1; },
  async windowOp(w, op) {
    if (op === 'minimize') return osa(`tell application "System Events" to set visible of process ${asq(w.process)} to false`);
    if (op === 'restore') return this.focus(w);
    throw new Error('Su macOS posso nascondere o mostrare un\'app, non ingrandirla o affiancarla.');
  },
  minimizeAll() {
    return osa(`tell application "System Events" to set visible of (every process whose visible is true and name is not "Finder") to false`);
  },

  async keys(combo) {
    const keys = parseKeys(combo);
    if (!keys) throw new Error('Combinazione di tasti non riconosciuta: ' + combo);
    return osa(keyScript(keys));
  },
  typeText(text) {
    const lines = String(text).split('\n');
    const script = lines.map((l, i) => (l ? `tell application "System Events" to keystroke ${asq(l)}` : '') + (i < lines.length - 1 ? '\ntell application "System Events" to key code 36' : '')).filter(Boolean).join('\n');
    return osa(script, 20000);
  },

  async volumeGet() {
    const out = await osa('set s to get volume settings\nreturn ((output volume of s) as text) & "|" & ((output muted of s) as text)');
    const [v, m] = out.split('|');
    return { value: Number(v) || 0, muted: /true/i.test(m) };
  },
  volumeSet(n) { return osa(`set volume output volume ${n}\nset volume without output muted`); },
  mute(on) { return osa(`set volume ${on ? 'with' : 'without'} output muted`); },

  // macOS non ha un comando di sistema per la luminosità: serve l'utilità "brightness" (Homebrew)
  async brightnessGet() {
    if (!has('brightness')) throw new Error('Su macOS per la luminosità serve l\'utilità «brightness»: brew install brightness');
    const out = await must('brightness', ['-l']);
    const m = out.match(/brightness\s+([\d.]+)/);
    return m ? Math.round(Number(m[1]) * 100) : 0;
  },
  async brightnessSet(n) {
    if (!has('brightness')) throw new Error('Su macOS per la luminosità serve l\'utilità «brightness»: brew install brightness');
    await must('brightness', [String(n / 100)]);
  },

  // Spotify o Musica, quello aperto
  async media(op) {
    const cmd = MEDIA_CMD[op];
    if (!cmd) throw new Error('Comando musicale non valido.');
    const out = await osa(`if application "Spotify" is running then
tell application "Spotify" to ${cmd}
return "ok"
else if application "Music" is running then
tell application "Music" to ${cmd}
return "ok"
end if
return "none"`);
    if (out.trim() === 'none') throw new Error('Nessun lettore aperto: apri Spotify o Musica.');
  },

  // spegne lo schermo: con la password «subito» richiesta, il Mac si blocca
  lock() { return must('pmset', ['displaysleepnow']); },
  power(op) {
    const cmd = { shutdown: 'shut down', restart: 'restart', sleep: 'sleep', logoff: 'log out' }[op];
    return osa(`tell application "System Events" to ${cmd}`);
  },
  emptyBin() { return osa('tell application "Finder" to empty trash', 60000); },

  // Spotlight
  async searchFiles(words) {
    const r = await run('mdfind', ['-onlyin', os.homedir(), '-name', words[0]], { timeout: 6000 });
    if (r.code !== 0) return null;
    const lower = words.map(w => w.toLowerCase());
    return r.out.split('\n').filter(Boolean).filter(p => lower.every(w => path.basename(p).toLowerCase().includes(w)));
  },

  shell(command, cwd, timeoutMs) {
    const sh = fs.existsSync('/bin/zsh') ? '/bin/zsh' : '/bin/bash';
    return run(sh, ['-c', command], { cwd: cwd || os.homedir(), timeout: timeoutMs || 60000 });
  },

  snip() { detached('screencapture', ['-i', '-c']); },
  settings(page) {
    const id = page && SETTINGS[page];
    return shell.openExternal(id ? 'x-apple.systempreferences:' + id : 'x-apple.systempreferences:');
  },

  // nascondendo SAVIA, macOS ridà il primo piano all'app di prima
  async focusExternal(lastExternal, isOurs) {
    const fg = await this.foreground().catch(() => null);
    if (fg && !isOurs(fg.pid)) return fg;
    try { app.hide(); } catch (e) { /* ignore */ }
    await new Promise(r => setTimeout(r, 250));
    return (await this.foreground().catch(() => null)) || lastExternal;
  }
};

module.exports = backend;

'use strict';

// ============================================================
// Motore Linux: strumenti standard del desktop.
//   app        file .desktop  (gtk-launch o il loro Exec)
//   finestre   wmctrl, xdotool (X11; su Wayland solo le app XWayland)
//   audio      pactl (PipeWire/PulseAudio) o amixer
//   musica     playerctl          luminosità  brightnessctl
//   file       plocate/locate, altrimenti scansione delle cartelle
// Se uno strumento manca, l'errore dice come installarlo.
// ============================================================

const fs = require('fs');
const os = require('os');
const path = require('path');
const { shell } = require('electron');
const { run, must, detached, has, firstAvailable } = require('./proc');
const { parseKeys } = require('./text');

const wayland = () => /wayland/i.test(process.env.XDG_SESSION_TYPE || '') || !!process.env.WAYLAND_DISPLAY;

function need(cmd, pkg) {
  if (has(cmd)) return;
  throw new Error(`Su Linux per questo serve «${cmd}»: installalo (es. sudo apt install ${pkg || cmd}).`);
}

// ── App dai file .desktop ────────────────────────────────────────────
const DESKTOP_DIRS = [
  '/usr/share/applications', '/usr/local/share/applications',
  path.join(os.homedir(), '.local/share/applications'),
  '/var/lib/flatpak/exports/share/applications', path.join(os.homedir(), '.local/share/flatpak/exports/share/applications'),
  '/var/lib/snapd/desktop/applications'
];

function parseDesktop(text) {
  const lines = text.split(/\r?\n/);
  const entry = {};
  let inMain = false;
  for (const line of lines) {
    if (/^\[.*\]$/.test(line)) { inMain = line === '[Desktop Entry]'; continue; }
    if (!inMain) continue;
    const m = line.match(/^([A-Za-z]+(?:\[[^\]]+\])?)\s*=\s*(.*)$/);
    if (m) entry[m[1]] = m[2];
  }
  if (entry.Type && entry.Type !== 'Application') return null;
  if (/^true$/i.test(entry.NoDisplay || '') || /^true$/i.test(entry.Hidden || '')) return null;
  const name = entry['Name[it]'] || entry['Name[it_IT]'] || entry.Name;
  if (!name || !entry.Exec) return null;
  return { name, exec: entry.Exec, generic: entry['GenericName[it]'] || entry.GenericName || '' };
}

// Exec senza i codici %f %U ecc.
function cleanExec(exec) {
  return String(exec).replace(/\s%[fFuUdDnNickvm]/g, '').replace(/%%/g, '%').trim();
}

const SETTINGS = {
  wifi: 'wifi', bluetooth: 'bluetooth', sound: 'sound', microphone: 'sound', camera: 'privacy', display: 'display',
  notifications: 'notifications', battery: 'power', power: 'power', printers: 'printers', apps: 'applications',
  privacy: 'privacy', account: 'user-accounts', wallpaper: 'background', theme: 'background', mouse: 'mouse',
  keyboard: 'keyboard', language: 'region', datetime: 'datetime', vpn: 'network', hotspot: 'wifi', airplane: 'wifi',
  network: 'network', accessibility: 'universal-access'
};

const XDO_KEYS = {
  ctrl: 'ctrl', shift: 'shift', alt: 'alt', meta: 'super', enter: 'Return', esc: 'Escape', tab: 'Tab', space: 'space',
  backspace: 'BackSpace', delete: 'Delete', insert: 'Insert', home: 'Home', end: 'End', pageup: 'Prior', pagedown: 'Next',
  up: 'Up', down: 'Down', left: 'Left', right: 'Right', printscreen: 'Print', plus: 'plus', minus: 'minus'
};

const PLAYERCTL = { playpause: 'play-pause', play: 'play', pause: 'pause', next: 'next', prev: 'previous', stop: 'stop' };

function procName(pid) {
  try { return fs.readFileSync(`/proc/${pid}/comm`, 'utf8').trim(); } catch (e) { return ''; }
}

const backend = {
  name: 'linux',
  label: 'Linux',
  shellName: 'bash',
  trackInterval: 4000,

  start() { return Promise.resolve(true); },
  stop() {},

  async listApps() {
    const list = [];
    const seen = new Set();
    for (const dir of DESKTOP_DIRS) {
      let files = [];
      try { files = fs.readdirSync(dir).filter(f => f.endsWith('.desktop')); } catch (e) { continue; }
      for (const f of files) {
        const id = path.basename(f, '.desktop');
        if (seen.has(id)) continue;
        try {
          const d = parseDesktop(fs.readFileSync(path.join(dir, f), 'utf8'));
          if (!d) continue;
          seen.add(id);
          list.push({ name: d.name, id: path.join(dir, f), exec: d.exec });
        } catch (e) { /* ignore */ }
      }
    }
    return list;
  },

  builtins: {
    __explorer: { name: 'File', launch: { type: 'path', path: os.homedir() } },
    __taskmgr: { name: 'Monitor di sistema', launch: { type: 'first', list: ['gnome-system-monitor', 'plasma-systemmonitor', 'ksysguard', 'xfce4-taskmanager', 'mate-system-monitor'] } },
    __control: { name: 'Impostazioni', launch: { type: 'settings' } },
    __settings: { name: 'Impostazioni', launch: { type: 'settings' } },
    __cmd: { name: 'Terminale', launch: { type: 'first', list: ['x-terminal-emulator', 'gnome-terminal', 'konsole', 'xfce4-terminal', 'kitty', 'alacritty', 'xterm'] } },
    __browser: { name: 'Browser', launch: { type: 'uri', uri: 'https://www.google.com' } }
  },

  async launch(l, entry) {
    if (l.type === 'uri') return shell.openExternal(l.uri);
    if (l.type === 'path') return shell.openPath(l.path);
    if (l.type === 'settings') return this.settings(null);
    if (l.type === 'exe') return detached(l.file, l.args);
    if (l.type === 'first') {
      const cmd = firstAvailable(l.list);
      if (!cmd) throw new Error('Nessun programma adatto installato.');
      return detached(cmd, []);
    }
    // voce .desktop: gtk-launch la apre come il menu delle applicazioni
    const id = path.basename(l.id, '.desktop');
    if (has('gtk-launch')) return detached('gtk-launch', [id]);
    const exec = entry && entry.exec ? entry.exec : (parseDesktop(fs.readFileSync(l.id, 'utf8')) || {}).exec;
    if (!exec) throw new Error('Non riesco ad avviare questa app.');
    detached('sh', ['-c', cleanExec(exec)]);
  },

  async foreground() {
    if (!has('xdotool')) return null;
    const pid = await run('xdotool', ['getactivewindow', 'getwindowpid'], { timeout: 2000 });
    const name = await run('xdotool', ['getactivewindow', 'getwindowname'], { timeout: 2000 });
    const id = await run('xdotool', ['getactivewindow'], { timeout: 2000 });
    if (id.code !== 0) return null;
    return { id: '0x' + Number(id.out).toString(16), pid: Number(pid.out) || 0, title: name.out };
  },

  async windows() {
    need('wmctrl');
    const out = await must('wmctrl', ['-lp'], { timeout: 4000 });
    return out.split('\n').map(l => l.match(/^(0x[0-9a-f]+)\s+(-?\d+)\s+(\d+)\s+\S+\s+(.*)$/i)).filter(Boolean)
      .filter(m => m[2] !== '-1')                                   // pannelli e desktop
      .map(m => ({ id: m[1], pid: Number(m[3]), process: procName(m[3]) || '', title: m[4].trim(), minimized: false }));
  },

  isHosted() { return false; },
  displayName() { return null; },

  focus(w) { need('wmctrl'); return must('wmctrl', ['-ia', w.id]); },
  close(w) { need('wmctrl'); return must('wmctrl', ['-ic', w.id]); },
  async closeApp(w, all) {
    const targets = all.filter(x => x.process && x.process === w.process);
    const list = targets.length ? targets : [w];
    for (const t of list) await this.close(t).catch(() => {});
    return list.length;
  },
  async windowOp(w, op) {
    need('wmctrl');
    if (op === 'maximize') return must('wmctrl', ['-ir', w.id, '-b', 'add,maximized_vert,maximized_horz']);
    if (op === 'restore') return must('wmctrl', ['-ir', w.id, '-b', 'remove,maximized_vert,maximized_horz']);
    if (op === 'minimize') { need('xdotool'); return must('xdotool', ['windowminimize', String(parseInt(w.id, 16))]); }
    if (op === 'snap_left' || op === 'snap_right') {
      await this.focus(w);
      return this.keys(op === 'snap_left' ? 'meta+left' : 'meta+right');
    }
    throw new Error('Operazione sulla finestra non valida.');
  },
  minimizeAll() { need('wmctrl'); return must('wmctrl', ['-k', 'on']); },

  async keys(combo) {
    const keys = parseKeys(combo);
    if (!keys) throw new Error('Combinazione di tasti non riconosciuta: ' + combo);
    if (wayland() && !has('xdotool') && has('wtype')) {
      // wtype: modificatori con -M/-m, tasto con -k
      const mods = keys.filter(k => ['ctrl', 'shift', 'alt', 'meta'].includes(k)).map(k => (k === 'meta' ? 'logo' : k));
      const main = keys.filter(k => !['ctrl', 'shift', 'alt', 'meta'].includes(k)).map(k => XDO_KEYS[k] || (/^f\d+$/.test(k) ? k.toUpperCase() : k));
      const args = [].concat(...mods.map(m => ['-M', m]), ...main.map(k => ['-k', k]), ...mods.map(m => ['-m', m]));
      return must('wtype', args);
    }
    need('xdotool');
    const xdo = keys.map(k => XDO_KEYS[k] || (/^f\d+$/.test(k) ? k.toUpperCase() : k)).join('+');
    return must('xdotool', ['key', '--clearmodifiers', xdo]);
  },
  typeText(text) {
    if (wayland() && !has('xdotool') && has('wtype')) return must('wtype', [text], { timeout: 20000 });
    need('xdotool');
    return must('xdotool', ['type', '--clearmodifiers', '--delay', '4', '--', text], { timeout: 20000 });
  },

  async volumeGet() {
    if (has('pactl')) {
      const v = await must('pactl', ['get-sink-volume', '@DEFAULT_SINK@']);
      const m = await run('pactl', ['get-sink-mute', '@DEFAULT_SINK@']);
      const pct = v.match(/(\d+)%/);
      return { value: pct ? Number(pct[1]) : 0, muted: /yes|sì|si/i.test(m.out) };
    }
    need('amixer', 'alsa-utils');
    const out = await must('amixer', ['-M', 'get', 'Master']);
    const pct = out.match(/\[(\d+)%\]/);
    return { value: pct ? Number(pct[1]) : 0, muted: /\[off\]/.test(out) };
  },
  async volumeSet(n) {
    if (has('pactl')) { await must('pactl', ['set-sink-volume', '@DEFAULT_SINK@', n + '%']); await run('pactl', ['set-sink-mute', '@DEFAULT_SINK@', '0']); return; }
    need('amixer', 'alsa-utils');
    await must('amixer', ['-q', '-M', 'set', 'Master', n + '%', 'unmute']);
  },
  mute(on) {
    if (has('pactl')) return must('pactl', ['set-sink-mute', '@DEFAULT_SINK@', on ? '1' : '0']);
    need('amixer', 'alsa-utils');
    return must('amixer', ['-q', 'set', 'Master', on ? 'mute' : 'unmute']);
  },

  async brightnessGet() {
    need('brightnessctl');
    const out = await must('brightnessctl', ['-m']);
    const m = out.match(/,(\d+)%/);
    return m ? Number(m[1]) : 0;
  },
  async brightnessSet(n) {
    need('brightnessctl');
    await must('brightnessctl', ['set', n + '%']);
  },

  async media(op) {
    const cmd = PLAYERCTL[op];
    if (!cmd) throw new Error('Comando musicale non valido.');
    need('playerctl');
    const r = await run('playerctl', [cmd]);
    if (r.code !== 0) throw new Error(/No players/i.test(r.err) ? 'Nessun lettore musicale aperto.' : (r.err || 'Comando non riuscito.'));
  },

  async lock() {
    if (has('loginctl')) { const r = await run('loginctl', ['lock-session']); if (r.code === 0) return; }
    if (has('xdg-screensaver')) return must('xdg-screensaver', ['lock']);
    throw new Error('Non trovo un modo per bloccare lo schermo su questo sistema.');
  },
  power(op) {
    if (op === 'logoff') {
      if (has('gnome-session-quit')) return detached('gnome-session-quit', ['--logout', '--no-prompt']);
      if (has('qdbus')) return detached('qdbus', ['org.kde.ksmserver', '/KSMServer', 'logout', '0', '0', '0']);
      return detached('loginctl', ['terminate-user', os.userInfo().username]);
    }
    const cmd = { shutdown: 'poweroff', restart: 'reboot', sleep: 'suspend' }[op];
    return detached('systemctl', [cmd]);
  },
  async emptyBin() {
    if (has('gio')) return must('gio', ['trash', '--empty'], { timeout: 60000 });
    const trash = path.join(os.homedir(), '.local/share/Trash');
    for (const sub of ['files', 'info']) fs.rmSync(path.join(trash, sub), { recursive: true, force: true });
  },

  async searchFiles(words, limit) {
    const tool = firstAvailable(['plocate', 'locate']);
    if (!tool) return null;
    const r = await run(tool, ['-i', '-l', String(limit * 20), '-b', words[0]], { timeout: 6000 });
    if (r.code !== 0 && !r.out) return null;
    const home = os.homedir();
    const lower = words.map(w => w.toLowerCase());
    return r.out.split('\n').filter(p => p.startsWith(home)).filter(p => lower.every(w => path.basename(p).toLowerCase().includes(w)));
  },

  shell(command, cwd, timeoutMs) {
    return run('/bin/bash', ['-c', command], { cwd: cwd || os.homedir(), timeout: timeoutMs || 60000 });
  },

  snip() {
    if (has('gnome-screenshot')) return detached('gnome-screenshot', ['-a', '-c']);
    if (has('spectacle')) return detached('spectacle', ['-r', '-c', '-b']);
    if (has('flameshot')) return detached('flameshot', ['gui']);
    throw new Error('Per ritagliare lo schermo installa gnome-screenshot, spectacle o flameshot.');
  },

  settings(page) {
    if (has('gnome-control-center')) return detached('gnome-control-center', page && SETTINGS[page] ? [SETTINGS[page]] : []);
    if (has('systemsettings')) return detached('systemsettings', []);
    if (has('xfce4-settings-manager')) return detached('xfce4-settings-manager', []);
    throw new Error('Non trovo le impostazioni di sistema su questo desktop.');
  },

  async focusExternal(lastExternal, isOurs) {
    const fg = await this.foreground().catch(() => null);
    if (fg && !isOurs(fg.pid)) return fg;
    if (lastExternal && has('wmctrl')) {
      await this.focus(lastExternal).catch(() => {});
      await new Promise(r => setTimeout(r, 150));
      return lastExternal;
    }
    return lastExternal;
  },

  _parseDesktop: parseDesktop,
  _cleanExec: cleanExec
};

module.exports = backend;

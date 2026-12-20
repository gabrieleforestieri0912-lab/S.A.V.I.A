'use strict';

// Testo: normalizzazione e somiglianza tra la richiesta e un nome (app, finestra).

function norm(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ').trim();
}

function editDistance(a, b) {
  if (a === b) return 0;
  const m = a.length, n = b.length;
  if (!m) return n; if (!n) return m;
  let prev = new Array(n + 1), cur = new Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    cur[0] = i;
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    [prev, cur] = [cur, prev];
  }
  return prev[n];
}

// punteggio 0..100 tra la richiesta e un nome
function score(query, name) {
  const q = norm(query), n = norm(name);
  if (!q || !n) return 0;
  if (q === n) return 100;
  const compactQ = q.replace(/ /g, ''), compactN = n.replace(/ /g, '');
  if (compactQ === compactN) return 97;
  if (n.startsWith(q + ' ') || n.startsWith(q)) return 90 - Math.min(20, (n.length - q.length) / 2);
  const words = n.split(' ');
  if (words.some(w => w === q)) return 84;
  if (words.some(w => w.startsWith(q)) && q.length >= 3) return 76;
  if (n.includes(q) && q.length >= 3) return 68;
  // ogni parola della richiesta trovata nel nome
  const qWords = q.split(' ');
  if (qWords.length > 1 && qWords.every(w => words.some(x => x.startsWith(w)))) return 72;
  // errori di battitura o di trascrizione
  if (q.length >= 4) {
    let best = 0;
    for (const w of [compactN].concat(words)) {
      const d = editDistance(compactQ, w);
      const tol = compactQ.length <= 5 ? 1 : 2;
      if (d <= tol) best = Math.max(best, 70 - d * 5);
    }
    if (best) return best;
  }
  return 0;
}

// Combinazione di tasti in forma canonica: "ctrl+shift+esc" → ['ctrl','shift','esc']
// (meta = tasto Windows / Command / Super)
const KEY_ALIASES = {
  control: 'ctrl', ctl: 'ctrl', ctrl: 'ctrl', controllo: 'ctrl',
  shift: 'shift', maiusc: 'shift',
  alt: 'alt', option: 'alt', opt: 'alt', opzione: 'alt',
  win: 'meta', windows: 'meta', meta: 'meta', super: 'meta', cmd: 'meta', command: 'meta', comando: 'meta',
  enter: 'enter', invio: 'enter', return: 'enter',
  esc: 'esc', escape: 'esc', tab: 'tab', space: 'space', spazio: 'space',
  backspace: 'backspace', canc: 'delete', delete: 'delete', del: 'delete', ins: 'insert', insert: 'insert',
  home: 'home', end: 'end', fine: 'end', pageup: 'pageup', pgup: 'pageup', pagedown: 'pagedown', pgdn: 'pagedown',
  up: 'up', su: 'up', down: 'down', giu: 'down', left: 'left', sinistra: 'left', right: 'right', destra: 'right',
  printscreen: 'printscreen', stamp: 'printscreen', plus: 'plus', minus: 'minus'
};

function parseKeys(combo) {
  const keys = String(combo || '').toLowerCase().replace(/\s+/g, '').split('+').filter(Boolean);
  const out = [];
  for (const k of keys) {
    if (KEY_ALIASES[k]) out.push(KEY_ALIASES[k]);
    else if (/^f([1-9]|1[0-9]|2[0-4])$/.test(k)) out.push(k);
    else if (/^[a-z0-9]$/.test(k)) out.push(k);
    else return null;
  }
  return out.length ? out : null;
}

const MODIFIERS = new Set(['ctrl', 'shift', 'alt', 'meta']);

module.exports = { norm, editDistance, score, parseKeys, MODIFIERS };

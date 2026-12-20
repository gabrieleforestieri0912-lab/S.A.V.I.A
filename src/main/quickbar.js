'use strict';

// ============================================================
// BARRA RAPIDA — SAVIA da qualunque programma
//
//   Alt+Spazio          apre/chiude la barra (scrivi un comando o una domanda)
//   Ctrl+Alt+Spazio     apre la barra già in ascolto (parla subito)
//
// La barra è solo un'interfaccia: i comandi li esegue la finestra
// principale (stesso interprete, stessa AI, stessa memoria), che
// rimanda alla barra stato, testo della risposta e conferme.
// ============================================================

const path = require('path');
const { BrowserWindow, ipcMain, globalShortcut, screen } = require('electron');

const WIDTH = 760;
const MIN_HEIGHT = 84;
const MAX_HEIGHT = 620;

let bar = null;
let getMain = () => null;
let accelerators = { open: '', talk: '' };
let lastShownAt = 0;

function create() {
  if (bar && !bar.isDestroyed()) return bar;
  bar = new BrowserWindow({
    width: WIDTH,
    height: MIN_HEIGHT,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    show: false,
    hasShadow: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, '..', '..', 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      backgroundThrottling: false
    }
  });
  bar.setAlwaysOnTop(true, 'pop-up-menu');
  bar.loadURL('savia://src/quickbar.html');
  // cliccare altrove la chiude: si torna subito al lavoro
  bar.on('blur', () => {
    if (Date.now() - lastShownAt < 250) return;
    hide();
  });
  bar.on('closed', () => { bar = null; });
  return bar;
}

function place() {
  const cursor = screen.getCursorScreenPoint();
  const display = screen.getDisplayNearestPoint(cursor);
  const area = display.workArea;
  const x = Math.round(area.x + (area.width - WIDTH) / 2);
  const y = Math.round(area.y + area.height * 0.2);
  bar.setBounds({ x, y, width: WIDTH, height: bar.getBounds().height || MIN_HEIGHT });
}

function show(mode) {
  create();
  place();
  lastShownAt = Date.now();
  bar.show();
  bar.focus();
  bar.webContents.send('quick-show', { mode: mode || 'type', shortcut: accelerators.open });
}

function hide() {
  if (bar && !bar.isDestroyed() && bar.isVisible()) bar.hide();
}

function toggle() {
  if (bar && !bar.isDestroyed() && bar.isVisible() && bar.isFocused()) hide();
  else show('type');
}

function talk() {
  show('talk');
  const main = getMain();
  if (main && !main.isDestroyed()) main.webContents.send('quick-ask', { mode: 'talk' });
}

function register(candidates, fn) {
  for (const acc of candidates) {
    try {
      if (globalShortcut.register(acc, fn)) return acc;
    } catch (e) { /* già in uso */ }
  }
  return '';
}

function init(ctx) {
  getMain = ctx.getMainWindow;

  ipcMain.on('quick-hide', () => hide());
  ipcMain.on('quick-open', (event, mode) => (mode === 'talk' ? talk() : show('type')));
  ipcMain.on('quick-resize', (event, height) => {
    if (!bar || bar.isDestroyed()) return;
    const h = Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, Math.round(Number(height) || MIN_HEIGHT)));
    const b = bar.getBounds();
    if (b.height !== h) bar.setBounds({ x: b.x, y: b.y, width: WIDTH, height: h });
  });
  // barra → finestra principale (che esegue)
  ipcMain.on('quick-ask', (event, payload) => {
    const main = getMain();
    if (main && !main.isDestroyed()) main.webContents.send('quick-ask', payload || {});
  });
  // finestra principale → barra (stato, risposta, conferme)
  ipcMain.on('quick-reply', (event, payload) => {
    if (bar && !bar.isDestroyed()) bar.webContents.send('quick-reply', payload || {});
  });
  ipcMain.handle('quick-shortcut', () => accelerators);

  accelerators.open = register(['Alt+Space', 'Control+Shift+Space'], toggle);
  accelerators.talk = register(['Control+Alt+Space', 'Control+Shift+Alt+Space'], talk);

  // pronta in anticipo: Alt+Spazio deve mostrarla all'istante
  setTimeout(create, 2500);
}

function destroy() {
  if (bar && !bar.isDestroyed()) bar.destroy();
  bar = null;
}

module.exports = { init, show, hide, toggle, destroy };

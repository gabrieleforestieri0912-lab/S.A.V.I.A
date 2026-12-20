'use strict';

/**
 * S.A.V.I.A — Provider AI (OpenAI-compatible) + cervello locale di riserva
 *
 * Il provider primario è configurabile (aiBaseUrl / aiApiKey / activeModel in
 * savia-config.json; i vecchi campi xkiro* restano letti per compatibilità).
 * Quando il primario non risponde, il renderer chiede `ai-local-ensure`:
 * se Ollama è installato viene usato (e avviato, se serve) come riserva
 * locale, così l'assistente non resta mai senza "cervello".
 */

const { ipcMain } = require('electron');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');

const DEFAULT_BASE_URL = 'https://api.xkiro.com/v1';
const DEFAULT_MODEL = 'qwen/qwen3.7-max:free';
const LOCAL_HOST = 'http://127.0.0.1:11434';

let ctx = null;
let ollamaProc = null;

function resolve(cfg) {
  cfg = cfg || {};
  return {
    baseUrl: String(cfg.aiBaseUrl || cfg.xkiroBaseUrl || DEFAULT_BASE_URL).replace(/\/+$/, ''),
    apiKey: cfg.aiApiKey || cfg.xkiroApiKey || cfg.openrouterApiKey || process.env.XKIRO_API_KEY || '',
    model: cfg.activeModel || DEFAULT_MODEL
  };
}

async function fetchJson(url, ms) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms || 2500);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) return null;
    return await res.json();
  } catch (e) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function localModels() {
  const data = await fetchJson(LOCAL_HOST + '/api/tags');
  if (!data || !Array.isArray(data.models)) return null;
  return data.models.map(m => m.name).filter(Boolean);
}

// Modelli di chat generici prima; visione/embedding esclusi; "reasoning" per ultimi
function pickLocalModel(models, preferred) {
  if (!models || !models.length) return null;
  if (preferred && models.includes(preferred)) return preferred;
  const usable = models.filter(m => !/embed|bge|minilm|vision|llava|minicpm|moondream|clip/i.test(m));
  const order = [/^qwen/i, /^llama3/i, /^gemma/i, /^mistral/i, /^phi/i, /^llama/i];
  for (const re of order) {
    const hit = usable.find(m => re.test(m));
    if (hit) return hit;
  }
  return usable.find(m => !/deepseek-r1|qwq/i.test(m)) || usable[0] || null;
}

function findOllamaExe() {
  const candidates = [
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs', 'Ollama', 'ollama.exe'),
    process.env.ProgramFiles && path.join(process.env.ProgramFiles, 'Ollama', 'ollama.exe'),
    // macOS (app o Homebrew) e Linux
    '/Applications/Ollama.app/Contents/Resources/ollama',
    '/opt/homebrew/bin/ollama', '/usr/local/bin/ollama', '/usr/bin/ollama',
    path.join(require('os').homedir(), '.local', 'bin', 'ollama')
  ].filter(Boolean);
  for (const c of candidates) { try { if (fs.existsSync(c)) return c; } catch (e) { /* ignore */ } }
  return null;
}

async function ensureLocal() {
  let models = await localModels();
  if (!models) {
    const exe = findOllamaExe();
    if (!exe) return { ok: false, reason: 'not-installed' };
    if (!ollamaProc) {
      try {
        ollamaProc = spawn(exe, ['serve'], { windowsHide: true, stdio: 'ignore' });
        ollamaProc.on('exit', () => { ollamaProc = null; });
        ollamaProc.on('error', () => { ollamaProc = null; });
      } catch (e) {
        return { ok: false, reason: 'spawn-failed', error: e.message };
      }
    }
    for (let i = 0; i < 16 && !models; i++) {
      await new Promise(r => setTimeout(r, 500));
      models = await localModels();
    }
    if (!models) return { ok: false, reason: 'not-responding' };
  }
  const cfg = ctx && ctx.loadConfig ? ctx.loadConfig() : {};
  const model = pickLocalModel(models, cfg.localModel);
  if (!model) return { ok: false, reason: 'no-model', models };
  return { ok: true, baseUrl: LOCAL_HOST + '/v1', apiKey: 'ollama', model, models };
}

function stop() {
  // termina solo l'istanza di Ollama avviata da S.A.V.I.A
  if (ollamaProc) { try { ollamaProc.kill(); } catch (e) { /* ignore */ } ollamaProc = null; }
}

function init(context) {
  ctx = context;
  ipcMain.handle('ai-local-ensure', () => ensureLocal());
  ipcMain.handle('ai-local-status', async () => {
    const models = await localModels();
    return { running: !!models, installed: !!models || !!findOllamaExe(), models: models || [] };
  });
}

module.exports = { init, stop, resolve, ensureLocal, pickLocalModel, DEFAULT_BASE_URL, DEFAULT_MODEL };

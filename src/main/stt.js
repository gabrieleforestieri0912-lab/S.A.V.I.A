'use strict';

/**
 * S.A.V.I.A — STT locale (Whisper via transformers.js + onnxruntime-node)
 *
 * Unico motore di riconoscimento vocale dell'app: gira nel processo main,
 * funziona offline e non dipende dallo Speech API cloud di Chromium (che in
 * Electron non è utilizzabile e va sempre in errore "network").
 *
 * - modello configurabile (default whisper-base: ~1,5 s per frase su CPU)
 * - caricamento unico con eventi di avanzamento (download al primo avvio)
 * - trascrizioni serializzate (una alla volta) con normalizzazione del volume
 * - filtro delle "allucinazioni" tipiche di Whisper su silenzio/rumore
 */

const MODEL_PRESETS = {
  fast: 'Xenova/whisper-base',
  accurate: 'Xenova/whisper-small',
  tiny: 'Xenova/whisper-tiny'
};
const DEFAULT_MODEL = MODEL_PRESETS.fast;

let cfg = { model: DEFAULT_MODEL, cacheDir: null, language: 'italian' };
let pipe = null;
let loadedModel = null;
let loading = null;
let sink = null;
let queue = Promise.resolve();
let lastError = null;

function emit(payload) {
  if (sink) { try { sink(payload); } catch (e) { /* ignore */ } }
}

function resolveModel(name) {
  if (!name) return DEFAULT_MODEL;
  if (MODEL_PRESETS[name]) return MODEL_PRESETS[name];
  // whisper-tiny sbaglia troppo in italiano: promosso al modello base
  if (name === MODEL_PRESETS.tiny) return DEFAULT_MODEL;
  return name;
}

function setConfig(patch) {
  const next = { ...cfg, ...(patch || {}) };
  next.model = resolveModel(next.model);
  cfg = next;
}

function setEventSink(cb) { sink = cb; }

function status() {
  return {
    ready: !!pipe && loadedModel === cfg.model,
    loading: !!loading,
    model: cfg.model,
    language: cfg.language,
    error: lastError
  };
}

async function load() {
  const model = cfg.model;
  emit({ status: 'loading', model, message: 'Carico il modello vocale…' });
  const { pipeline, env } = await import('@huggingface/transformers');
  if (cfg.cacheDir) env.cacheDir = cfg.cacheDir;

  let lastPct = -1;
  const p = await pipeline('automatic-speech-recognition', model, {
    dtype: 'q8',
    device: 'cpu',
    // pochi core veloci battono tutti i core: sui processori ibridi i core
    // "efficienti" rallentano l'encoder (misurato: 1,3 s contro 1,7 s)
    session_options: { intraOpNumThreads: Math.max(2, Math.min(4, Math.floor(require('os').cpus().length / 2))) },
    progress_callback: (info) => {
      if (!info || info.status !== 'progress' || !info.total) return;
      // segnala solo i file grossi (i pesi), a passi del 5%
      if (info.total < 5 * 1024 * 1024) return;
      const pct = Math.floor((info.loaded / info.total) * 20) * 5;
      if (pct === lastPct) return;
      lastPct = pct;
      emit({ status: 'downloading', model, file: info.file, progress: pct, message: 'Scarico il modello vocale… ' + pct + '%' });
    }
  });

  // Riscaldamento: la prima inferenza alloca i buffer ed è molto più lenta
  try { await p(new Float32Array(16000), { language: cfg.language, task: 'transcribe' }); } catch (e) { /* ignore */ }

  pipe = p;
  loadedModel = model;
  lastError = null;
  emit({ status: 'ready', model, message: 'Riconoscimento vocale pronto' });
}

function ensure() {
  if (pipe && loadedModel === cfg.model) return Promise.resolve({ ok: true, model: loadedModel });
  if (!loading) {
    loading = load()
      .then(() => ({ ok: true, model: loadedModel }))
      .catch((e) => {
        lastError = (e && e.message) || String(e);
        emit({ status: 'error', model: cfg.model, message: 'Riconoscimento vocale non disponibile: ' + lastError });
        return { ok: false, error: lastError };
      })
      .finally(() => { loading = null; });
  }
  return loading;
}

function toFloat32(input) {
  if (!input) return new Float32Array(0);
  if (input instanceof Float32Array) return input;
  let pcm = input;
  if (!(pcm instanceof Int16Array)) {
    if (ArrayBuffer.isView(pcm)) pcm = new Int16Array(pcm.buffer, pcm.byteOffset, Math.floor(pcm.byteLength / 2));
    else if (pcm instanceof ArrayBuffer) pcm = new Int16Array(pcm);
    else if (Array.isArray(pcm)) pcm = Int16Array.from(pcm);
    else return new Float32Array(0);
  }
  const out = new Float32Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) out[i] = pcm[i] / 32768;
  return out;
}

// Porta il picco a ~0.9: i microfoni dei portatili sono spesso molto bassi
function normalize(audio) {
  let peak = 0;
  for (let i = 0; i < audio.length; i++) {
    const a = Math.abs(audio[i]);
    if (a > peak) peak = a;
  }
  if (peak < 0.002) return null; // silenzio digitale
  const gain = Math.min(12, 0.9 / peak);
  if (gain > 1.05) for (let i = 0; i < audio.length; i++) audio[i] *= gain;
  return audio;
}

// Frasi che Whisper inventa su silenzio, rumore o musica
const HALLUCINATIONS = [
  /sottotitoli (creati|a cura|e revisione)/i,
  /amara\.?org/i,
  /qtss/i,
  /grazie (a tutti )?per (la visione|l'attenzione|aver guardato|aver visto|la vostra attenzione)/i,
  /iscrivetevi al canale/i,
  /iscriviti al canale/i,
  /al prossimo (video|episodio)/i,
  /^(thank you|thanks for watching)[.! ]*$/i,
  /^\W*$/
];

function cleanText(raw) {
  let text = String(raw || '')
    .replace(/\[[^\]]*\]/g, ' ')   // [Musica], [BLANK_AUDIO]
    .replace(/\([^)]*\)/g, ' ')    // (risate)
    .replace(/[♪♫]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return '';
  for (const re of HALLUCINATIONS) if (re.test(text)) return '';
  // stessa parola ripetuta molte volte = loop del decoder
  const words = text.toLowerCase().split(' ');
  if (words.length >= 6 && new Set(words).size <= 2) return '';
  return text;
}

function transcribe(input) {
  const run = async () => {
    const r = await ensure();
    if (!r.ok) return { ok: false, text: '', error: r.error };
    const audio = normalize(toFloat32(input));
    if (!audio || audio.length < 3200) return { ok: true, text: '', ms: 0 }; // < 0,2 s
    const t0 = Date.now();
    try {
      const out = await pipe(audio, { language: cfg.language, task: 'transcribe' });
      return { ok: true, text: cleanText(out && out.text), ms: Date.now() - t0 };
    } catch (e) {
      return { ok: false, text: '', error: (e && e.message) || String(e) };
    }
  };
  const result = queue.then(run, run);
  queue = result.catch(() => {});
  return result;
}

module.exports = {
  setConfig, setEventSink, status, ensure, transcribe,
  MODEL_PRESETS, DEFAULT_MODEL,
  _internal: { cleanText, normalize, toFloat32, resolveModel }
};

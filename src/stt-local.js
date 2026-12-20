/**
 * S.A.V.I.A — Ascolto locale (microfono + VAD + Whisper)
 *
 * Mic (getUserMedia) → AudioWorklet → VAD adattivo → PCM16 @16 kHz → IPC →
 * Whisper nel main process. Nessuna dipendenza dal cloud.
 *
 * Rispetto alla versione precedente:
 *  - il microfono resta aperto (niente riaperture a ogni frase)
 *  - VAD con soglia adattiva al rumore di fondo e isteresi
 *  - pre-roll: l'inizio della frase non viene più tagliato
 *  - l'audio della frase è continuo (prima venivano scartati i frame
 *    sotto soglia, e Whisper riceveva parole spezzate)
 *  - si può continuare a parlare mentre la frase precedente viene trascritta
 *
 * API: window.LocalSTT
 *   supported() · ensureModel() · start(opts) · stop() · isRunning()
 *   setGate('open'|'barge'|'muted') · setEndSilence(ms) · level() · devices()
 *   opts: { onUtterance(text, meta), onSpeechStart(), onSpeechEnd(), onStatus(s), onError(err) }
 */
(function () {
  'use strict';

  const TARGET_RATE = 16000;
  const PRE_ROLL_MS = 450;       // audio conservato prima dell'attacco della voce
  const START_MS = 90;           // voce continua necessaria per aprire una frase
  const MIN_SPEECH_MS = 280;     // sotto questa durata è un rumore, non una frase
  const MAX_UTTER_MS = 20000;
  const ABS_MIN_THRESHOLD = 0.006;
  const NOISE_MULT = 3.2;        // soglia = rumore di fondo × NOISE_MULT
  const BARGE_MULT = 2.6;        // moltiplicatore extra mentre SAVIA parla

  let stream = null;
  let audioCtx = null;
  let source = null;
  let node = null;
  let sink = null;
  let running = false;
  let starting = null;
  let modelPromise = null;
  let callbacks = {};
  let gate = 'open';
  let endSilenceMs = 750;

  // stato VAD
  let noiseFloor = 0.003;
  let preRoll = [];
  let preRollMs = 0;
  let utterance = [];
  let inSpeech = false;
  let aboveMs = 0;
  let voicedMs = 0;
  let voicedEnergy = 0;   // somma dell'energia dei pezzi con voce
  let voicedChunks = 0;
  let silenceMs = 0;
  let utterMs = 0;
  let smoothLevel = 0;
  let pending = 0;

  function cb(name, a, b) {
    const fn = callbacks && callbacks[name];
    if (typeof fn === 'function') { try { fn(a, b); } catch (e) { console.error('LocalSTT callback', name, e); } }
  }

  function supported() {
    return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia &&
      window.electronAPI && window.electronAPI.sttTranscribe);
  }

  function ensureModel() {
    if (modelPromise) return modelPromise;
    modelPromise = (async () => {
      if (!window.electronAPI || !window.electronAPI.sttLoad) return { ok: false };
      try {
        const r = await window.electronAPI.sttLoad();
        if (!r || r.ok !== true) modelPromise = null; // riprova alla prossima richiesta
        return { ok: !!(r && r.ok), model: r && r.model, error: r && r.error };
      } catch (e) {
        modelPromise = null;
        return { ok: false, error: e.message };
      }
    })();
    return modelPromise;
  }

  // Trascrizione anticipata: dopo una breve pausa si comincia a trascrivere;
  // se la pausa diventa la fine della frase il testo è già (quasi) pronto.
  const SPEC_SILENCE_MS = 320;
  let spec = null;

  function startSpec(sampleRate) {
    const pcm = floatToInt16(resampleTo16k(concat(utterance), sampleRate));
    const job = { stale: false, promise: null };
    job.promise = window.electronAPI.sttTranscribe(pcm).catch((e) => ({ ok: false, error: e.message }));
    return job;
  }

  function resetVad() {
    if (spec) { spec.stale = true; spec = null; }
    utterance = [];
    inSpeech = false;
    aboveMs = 0;
    voicedMs = 0;
    voicedEnergy = 0;
    voicedChunks = 0;
    silenceMs = 0;
    utterMs = 0;
  }

  function concat(chunks) {
    let total = 0;
    for (const c of chunks) total += c.length;
    const out = new Float32Array(total);
    let off = 0;
    for (const c of chunks) { out.set(c, off); off += c.length; }
    return out;
  }

  // Ricampionamento a 16 kHz con media dei campioni (anti-alias semplice)
  function resampleTo16k(data, sampleRate) {
    if (sampleRate === TARGET_RATE) return data;
    const ratio = sampleRate / TARGET_RATE;
    const outLen = Math.floor(data.length / ratio);
    const out = new Float32Array(outLen);
    for (let i = 0; i < outLen; i++) {
      const a = Math.floor(i * ratio);
      const b = Math.min(data.length, Math.floor((i + 1) * ratio));
      let sum = 0;
      for (let j = a; j < b; j++) sum += data[j];
      out[i] = b > a ? sum / (b - a) : data[a] || 0;
    }
    return out;
  }

  function floatToInt16(f) {
    const out = new Int16Array(f.length);
    for (let i = 0; i < f.length; i++) {
      const s = Math.max(-1, Math.min(1, f[i]));
      out[i] = Math.round(s * 32767);
    }
    return out;
  }

  async function finishUtterance(sampleRate) {
    const chunks = utterance;
    const voiced = voicedMs;
    const voicedEnergyAtEnd = voicedEnergy;
    const voicedChunksAtEnd = voicedChunks;
    const duration = utterMs;
    const early = spec && !spec.stale ? spec : null;
    spec = null;
    resetVad();
    cb('onSpeechEnd');
    if (voiced < MIN_SPEECH_MS) return;

    pending++;
    cb('onStatus', 'Trascrivo…');
    let text = '';
    // rapporto voce/rumore: chi parla vicino al microfono sta molto sopra il fondo
    const snr = voicedChunksAtEnd ? (voicedEnergyAtEnd / voicedChunksAtEnd) / Math.max(0.0008, noiseFloor) : 0;
    let meta = { durationMs: Math.round(duration), ms: 0, ok: true, early: !!early, snr: Math.round(snr * 10) / 10 };
    try {
      // dopo l'inizio della trascrizione anticipata è arrivato solo silenzio: vale quella
      const r = early ? await early.promise : await window.electronAPI.sttTranscribe(floatToInt16(resampleTo16k(concat(chunks), sampleRate)));
      if (r && r.ok) { text = (r.text || '').trim(); meta.ms = r.ms || 0; meta.engine = r.engine; }
      else { meta.ok = false; meta.error = r && r.error; cb('onError', new Error((r && r.error) || 'trascrizione fallita')); }
    } catch (e) {
      meta.ok = false; meta.error = e.message;
      cb('onError', e);
    }
    pending--;
    if (running) cb('onUtterance', text, meta);
  }

  function onChunk(data, sampleRate) {
    if (!running) return;
    const durMs = (data.length / sampleRate) * 1000;

    let sum = 0;
    for (let i = 0; i < data.length; i++) sum += data[i] * data[i];
    const rms = Math.sqrt(sum / data.length);
    smoothLevel += (Math.min(1, rms * 9) - smoothLevel) * 0.35;

    if (gate === 'muted') {
      if (inSpeech || utterance.length) resetVad();
      preRoll = []; preRollMs = 0;
      return;
    }

    let threshold = Math.max(ABS_MIN_THRESHOLD, noiseFloor * NOISE_MULT);
    if (gate === 'barge') threshold *= BARGE_MULT;

    if (!inSpeech) {
      // il rumore di fondo si aggiorna solo fuori dalle frasi: sale piano, scende in fretta
      if (rms < noiseFloor) noiseFloor += (rms - noiseFloor) * 0.25;
      else if (rms < threshold) noiseFloor += (rms - noiseFloor) * 0.02;
      noiseFloor = Math.max(0.0008, Math.min(0.05, noiseFloor));

      preRoll.push(data);
      preRollMs += durMs;
      while (preRollMs > PRE_ROLL_MS && preRoll.length > 1) preRollMs -= (preRoll.shift().length / sampleRate) * 1000;

      if (rms > threshold) aboveMs += durMs; else aboveMs = Math.max(0, aboveMs - durMs * 0.5);
      if (aboveMs >= START_MS) {
        inSpeech = true;
        utterance = preRoll;
        utterMs = preRollMs;
        voicedMs = aboveMs;
        silenceMs = 0;
        preRoll = []; preRollMs = 0;
        cb('onSpeechStart');
      }
      return;
    }

    utterance.push(data);
    utterMs += durMs;
    if (rms > threshold * 0.6) { // isteresi: per restare "in voce" basta meno energia
      voicedMs += durMs;
      voicedEnergy += rms;
      voicedChunks++;
      silenceMs = 0;
      if (spec) { spec.stale = true; spec = null; }   // ha ripreso a parlare
    } else {
      silenceMs += durMs;
      if (!spec && silenceMs >= SPEC_SILENCE_MS && voicedMs >= MIN_SPEECH_MS && endSilenceMs > SPEC_SILENCE_MS + 150 && pending === 0) {
        spec = startSpec(sampleRate);
      }
    }
    if (silenceMs >= endSilenceMs || utterMs >= MAX_UTTER_MS) finishUtterance(sampleRate);
  }

  async function openGraph() {
    const deviceId = (function () { try { return localStorage.getItem('savia-mic-device') || ''; } catch (e) { return ''; } })();
    const audio = { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 };
    if (deviceId) audio.deviceId = { exact: deviceId };
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio });
    } catch (e) {
      if (!deviceId) throw e;
      // il dispositivo salvato non c'è più: torna a quello di sistema
      try { localStorage.removeItem('savia-mic-device'); } catch (_) { /* ignore */ }
      delete audio.deviceId;
      stream = await navigator.mediaDevices.getUserMedia({ audio });
    }

    const Ctx = window.AudioContext || window.webkitAudioContext;
    try { audioCtx = new Ctx({ sampleRate: TARGET_RATE }); } catch (e) { audioCtx = new Ctx(); }
    if (audioCtx.state === 'suspended') { try { await audioCtx.resume(); } catch (e) { /* ignore */ } }
    const sampleRate = audioCtx.sampleRate || 48000;

    source = audioCtx.createMediaStreamSource(stream);
    sink = audioCtx.createGain();
    sink.gain.value = 0; // il microfono non deve mai uscire dalle casse
    sink.connect(audioCtx.destination);

    let worklet = false;
    if (audioCtx.audioWorklet && typeof AudioWorkletNode !== 'undefined') {
      try {
        await audioCtx.audioWorklet.addModule('vad-worklet.js');
        node = new AudioWorkletNode(audioCtx, 'savia-capture', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1 });
        node.port.onmessage = (e) => onChunk(e.data, sampleRate);
        worklet = true;
      } catch (e) {
        console.warn('LocalSTT: AudioWorklet non disponibile, uso ScriptProcessor', e);
      }
    }
    if (!worklet) {
      node = audioCtx.createScriptProcessor(1024, 1, 1);
      node.onaudioprocess = (e) => onChunk(new Float32Array(e.inputBuffer.getChannelData(0)), sampleRate);
    }
    source.connect(node);
    node.connect(sink);

    // Microfono scollegato/sostituito: chiudi e segnala, chi ascolta riapre
    stream.getAudioTracks().forEach((t) => {
      t.onended = () => { if (running) { stop(); cb('onError', Object.assign(new Error('microfono scollegato'), { name: 'TrackEnded' })); } };
    });
  }

  function start(opts) {
    callbacks = opts || callbacks || {};
    if (running) return Promise.resolve(true);
    if (starting) return starting;
    starting = (async () => {
      try {
        await openGraph();
        resetVad();
        preRoll = []; preRollMs = 0;
        running = true;
        cb('onStatus', 'In ascolto');
        ensureModel();
        return true;
      } catch (e) {
        closeGraph();
        throw e;
      } finally {
        starting = null;
      }
    })();
    return starting;
  }

  function closeGraph() {
    if (node) {
      try { node.disconnect(); } catch (e) { /* ignore */ }
      if (node.port) node.port.onmessage = null;
      node.onaudioprocess = null;
      node = null;
    }
    if (source) { try { source.disconnect(); } catch (e) { /* ignore */ } source = null; }
    if (sink) { try { sink.disconnect(); } catch (e) { /* ignore */ } sink = null; }
    if (audioCtx) { try { audioCtx.close(); } catch (e) { /* ignore */ } audioCtx = null; }
    if (stream) {
      try { stream.getTracks().forEach((t) => { t.onended = null; t.stop(); }); } catch (e) { /* ignore */ }
      stream = null;
    }
  }

  function stop() {
    running = false;
    closeGraph();
    resetVad();
    preRoll = []; preRollMs = 0;
    smoothLevel = 0;
  }

  function setGate(mode) {
    gate = (mode === 'muted' || mode === 'barge') ? mode : 'open';
    if (gate === 'muted') { resetVad(); preRoll = []; preRollMs = 0; }
  }

  // Scarta la frase in corso (es. quando SAVIA inizia a parlare)
  function flush() { resetVad(); preRoll = []; preRollMs = 0; }

  function setEndSilence(ms) { endSilenceMs = Math.max(300, Math.min(2500, ms || 750)); }

  async function devices() {
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      return list.filter(d => d.kind === 'audioinput' && d.deviceId !== 'communications')
        .map(d => ({ id: d.deviceId, label: d.label || 'Microfono' }));
    } catch (e) { return []; }
  }

  window.LocalSTT = {
    supported, ensureModel, start, stop, flush, setGate, setEndSilence, devices,
    isRunning: () => running,
    isSpeechActive: () => inSpeech,
    isBusy: () => pending > 0,
    level: () => (running && gate !== 'muted' ? smoothLevel : 0),
    noiseFloor: () => noiseFloor
  };
})();

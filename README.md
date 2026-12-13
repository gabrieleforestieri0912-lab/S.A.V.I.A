# S.A.V.I.A — Cognitive HUD & AI Assistant

**S.A.V.I.A** = **Smart Artificial Virtual Intelligence Assistant**

**Versione:** 4.0.0
**Runtime:** Electron 31 + Node.js
**AI Engine:** xKiro (https://api.xkiro.com/v1, OpenAI-compatible) — modello selezionabile
**Tema:** Cyberpunk HUD — Ispirato a JARVIS

---

> **English.** S.A.V.I.A is a JARVIS-style AI assistant for Windows built with Electron: a
> holographic HUD, voice commands with a wake word, multi-shell terminals, a RAG knowledge base,
> multi-agent routing, reminders, and MCP servers to connect other apps. It talks to any
> OpenAI-compatible API (xKiro by default). Install it with `npm install` and `npm start`, then
> put your API key in `%APPDATA%\savia\savia-config.json` (see below).

## Installazione

### Requisiti

- **Windows 10/11** (molte funzioni di sistema usano PowerShell, CoreAudio e la tray di Windows)
- **Node.js 20+** e npm
- **Git**
- Facoltativi: webcam (login con riconoscimento facciale), microfono (comandi vocali),
  Python 3 con `pip install bleak` (scansione Bluetooth di prossimità in `tools/ble-scan.py`)

Non servono strumenti di compilazione: `node-pty` e `onnxruntime-node` scaricano binari già pronti per Windows.

### Passi

```powershell
git clone https://github.com/gabrieleforestieri0912-lab/S.A.V.I.A.git
cd S.A.V.I.A
npm install
npm start
```

Al primo avvio si apre la schermata di login: puoi registrare il volto da **face-training** oppure, dopo
qualche secondo, usare **Accesso manuale**.

### Configurazione delle chiavi

Nessuna chiave è scritta nel codice. S.A.V.I.A legge le impostazioni da `savia-config.json`,
nella cartella dati dell'app: `%APPDATA%\savia\savia-config.json`. Il file viene creato
dall'app; puoi anche crearlo a mano:

```json
{
  "xkiroApiKey": "la-tua-chiave-xkiro",
  "activeModel": "qwen/qwen3.7-max:free",
  "elevenLabsKey": "",
  "hotlineVoiceId": "",
  "twilioAccountSid": "",
  "twilioAuthToken": "",
  "twilioPhoneNumber": ""
}
```

| Chiave | Serve per | Obbligatoria |
| --- | --- | --- |
| `xkiroApiKey` | Chat, agenti ed embedding (API compatibile OpenAI su `api.xkiro.com`). In alternativa la variabile d'ambiente `XKIRO_API_KEY` | Sì, per le risposte AI |
| `activeModel` | Modello AI attivo (si cambia anche dal menu **AI MODEL**) | No |
| `elevenLabsKey`, `hotlineVoiceId` | Voce sintetica ElevenLabs | No: senza chiave usa la voce locale |
| `twilioAccountSid`, `twilioAuthToken`, `twilioPhoneNumber` | Hotline telefonica | No |

La chiave xKiro si può inserire anche dall'interfaccia: viene salvata nello stesso file.

---

## Indice

1. [Architettura Generale](#1-architettura-generale)
2. [Struttura del Progetto](#2-struttura-del-progetto)
3. [Main Process (main.js) — Backend Node.js](#3-main-process)
4. [Preload — Ponte IPC](#4-preload)
5. [Pagine HTML — Le Interfacce](#5-pagine-html)
6. [Moduli Renderer — Il Cuore dell'App](#6-moduli-renderer)
7. [Flusso AI — Dalla domanda alla risposta](#7-flusso-ai)
8. [Sistema Vocale](#8-sistema-vocale)
9. [API Esterne](#9-api-esterne)
10. [Novità v4.0.0](#10-novità-v400)
11. [Dipendenze](#11-dipendenze)

---

## 1. Architettura Generale

```
┌─────────────────────────────────────────────────────────────────┐
│                    MAIN PROCESS (Node.js)                        │
│  main.js                                                         │
│  ┌───────────────────────────────────────────────────────────┐   │
│  │ Servizi: Telemetry, File System, Terminal, Memoria,       │   │
│  │ System Ops, RAG Pipeline, Agenti (calendar/todo/reminder), │   │
│  │ STT Whisper, MCP Servers                                   │   │
│  └───────────────────────────────────────────────────────────┘   │
└──────────────────────────┬──────────────────────────────────────┘
                           │ IPC (contextBridge)
                           │
┌──────────────────────────▼──────────────────────────────────────┐
│                    RENDERER PROCESS (Chromium)                    │
│                                                                   │
│  ┌───────────────────────────────────────────────────────────┐   │
│  │ Pagine: index.html  terminal.html  globe.html  knowledge.html         │   │
│  │         news.html  face-training.html                           │   │
│  └───────────────────────────────────────────────────────────┘   │
│                                                                   │
│  ┌───────────────────────────────────────────────────────────┐   │
│  │ Moduli Renderer:                                            │   │
│  │ shared.js  agents.js  cognitive.js  telemetry.js            │   │
│  │ memory.js  system-ops.js  voice-control.js                  │   │
│  │ commander.js  knowledge-base.js                            │   │
│  └───────────────────────────────────────────────────────────┘   │
└─────────────────────────────────────────────────────────────────┘
```

**Pattern di comunicazione:**

- **Richiesta/Risposta** (`ipcMain.handle` / `ipcRenderer.invoke`): per query e comandi che richiedono un risultato (listDirectory, kbSearch, systemOpenApp)
- **Push in tempo reale** (`webContents.send` / `ipcRenderer.on`): telemetry (ogni 2s), eventi file system, output terminale
- **Eventi DOM personalizzati**: `savia-response-complete` dispatcato da cognitive.js e ascoltato da voice-control.js e system-ops.js

---

## 2. Struttura del Progetto

```
S.A.V.I.A/
├── package.json              # Metadati progetto, entry point Electron
├── main.js                   # Processo principale Electron (2236 righe)
├── preload.js                # Ponte IPC contextBridge (187 righe)
├── public/
│   └── savia.png             # Icona dell'app
│
├── src/
│   ├── index.html            # HUD principale — Chat + Editor
│   ├── terminal.html         # Terminali PTY multi-tab con shell selezionabile
│   ├── news.html             # News Feed Tech & AI (watchdog disattivato di default)
│   ├── globe.html            # Mappa mondiale 3D con meteo
│   ├── knowledge.html        # Knowledge Base RAG
│   │
│   ├── style.css             # Foglio di stile cyberpunk HUD (2700+ righe)
│   │
│   ├── shared.js             # Utility condivise tra tutte le pagine
│   ├── agents.js             # Router multi-agente e definizioni
│   ├── cognitive.js          # Ponte AI multi-provider + chat + TTS + STAND BY
│   ├── telemetry.js          # Monitoraggio sistema in tempo reale
│   ├── memory.js             # Memoria contestuale personale
│   ├── system-ops.js         # Esecuzione comandi di sistema
│   ├── voice-control.js      # Wake word e speech-to-text
│   ├── commander.js          # Terminali PTY multi-tab
│   ├── knowledge-base.js     # Interfaccia RAG
│   ├── globe.js              # Visualizzazione 3D Terra
│   ├── mcp-servers.js        # Servizio MCP (main process) — client SDK
│   └── news.js               # Feed notizie + watchdog Tech/AI (condiviso index/news)
```

---

## 3. Main Process

**File:** `main.js`

Il processo principale Electron. Crea la finestra, gestisce i servizi di sistema e tutti gli handler IPC.

### Servizi esposti

| Servizio | Canali IPC | Descrizione |
|----------|-----------|-------------|
| **Finestra** | `window-minimize`, `window-maximize`, `window-close` | Gestione finestra frameless |
| **Telemetry** | `telemetry-update` (push) | Ogni 2 secondi: CPU%, RAM, frequenza, carico, uptime |
| **File Indexing** | `fs-index-start/stop/status`, `fs-event` (push) | Scansione ricorsiva directory + fs.watch |
| **File Explorer** | `list-directory`, `delete-item`, `rename-item`, `select-directory-dialog`, `get-home-dir`, `open-in-explorer`, `get-drives` | CRUD file system |
| **Terminale** | `terminal-pty-create`, `terminal-pty-write`, `terminal-pty-resize`, `terminal-pty-kill`, `terminal-pty-cwd`, `terminal-shells`, `terminal-env-check`, `terminal-pty-data` (push) | PTY reale con shell selezionabile (CMD/PowerShell/pwsh/Git Bash/WSL o bash/zsh), PATH arricchito per node/npm, quick-install CLI da palette |
| **Memoria** | `memory-load`, `memory-save`, `memory-scan-projects`, `memory-add-conversation`, `memory-daily-summary` | Persistenza JSON in `savia-memory.json` |
| **System Ops** | `system-open-app`, `system-close-app`, `system-move-file`, `system-search-files`, `system-screenshot`, `system-volume`, `system-brightness`, `system-list-processes` | Controllo completo del computer |
| **Telemetry Estesa** | `get-extended-telemetry`, `get-process-list` | GPU, rete, dischi, processi (PowerShell WMI) |
| **Agenti** | `agent-tool` | CRUD calendario, todo, reminder (JSON) |
| **RAG** | `kb-index-file`, `kb-index-directory`, `kb-search`, `kb-list`, `kb-delete`, `kb-status` | Pipeline RAG completa |
| **MCP Servers** | `mcp-status`, `mcp-save`, `mcp-remove`, `mcp-start`, `mcp-stop`, `mcp-list-tools`, `mcp-call-tool`, `mcp-event` (push) | Client MCP (stdio/SSE/HTTP) → tool esposti all'agente AI |

### Servizio MCP (Model Context Protocol)

`src/mcp-servers.js` è un servizio del main process costruito sull'SDK ufficiale `@modelcontextprotocol/sdk`. Gestisce la connessione a qualunque server MCP e ne espone i tool all'intero sistema:

- **Trasporti supportati**: `stdio` (processo locale: `npx`, `node`, `python`...), `sse` (Server-Sent Events) e `streamable-http`.
- **Discovery tool**: ogni server connesso espone la sua lista `tools/list`; i tool confluiscono in una lista piatta disponibile all'agente cognitivo (`listTools`).
- **Chiamata tool**: `callTool` inoltra la richiesta al server e converte la risposta (testo, immagini, risorse) in testo leggibile per l'AI.
- **Eventi**: `status` e `tools` vengono inoltrati a tutta la UI via `mcp-event` (push) — la cache `window.MCP_TOOL_DOCS` in `cognitive.js` si aggiorna live.
- **Config + autostart**: l'elenco server vive in `savia-config.json` (`mcpServers`); all'avvio di S.A.V.I.A vengono connessi automaticamente i server con `enabled: true`.
- **Agent tool**: l'AI può chiamare qualunque tool MCP con `[TOOL] mcp:<serverId> <toolName> <json>` (vedi `parseAgentTools`).
- **UI**: i server si configurano in `savia-config.json` (chiave `mcpServers`); i tool MCP restano utilizzabili dall'agente AI con `[TOOL] mcp:...`.

### Pipeline RAG (Knowledge Base)

```
File (txt/md/pdf/docx/code)
    │
    ▼
Estrazione testo (per tipo file)
    │
    ▼
Chunking (1500 caratteri, 200 overlap)
    │
    ▼
Embedding via xKiro (`/v1/embeddings`) con fallback hash offline (nessun server locale richiesto)
    │
    ▼
Salvataggio in knowledge-base.json
    │
    ▼
Ricerca: query → embedding → cosine similarity → risultati ordinati
```

---

## 4. Preload

**File:** `preload.js`

Usa `contextBridge.exposeInMainWorld` per esporre `window.electronAPI` al renderer. Ogni metodo IPC è esposto come funzione asincrona, mantenendo l'isolamento del contesto (`contextIsolation: true`, `nodeIntegration: false`).

---

## 5. Pagine HTML

### `index.html` — HUD Principale

Layout a 3 pannelli:
- **Sinistra:** Navigazione moduli, link progetti, indicatori servizi
- **Centro:** Animazione reattore SVG + Terminale Cognitivo (chat)
- **Destra:** telemetria live, memoria progetti, log eventi

**Scripts caricati:**
```
shared.js → agents.js → cognitive.js → telemetry.js → memory.js
→ system-ops.js → voice-control.js → knowledge-base.js
```

**Viste:**
- `Chat` (default) — chat con AI
- `Editor` — editor codice integrato

### `terminal.html` — Command Center

- **Centro:** terminali PTY multi-tab con shell selezionabile + installazione rapida CLI
- **Destra:** stato shell/npm + log ticker

### `news.html` — News Feed Tech & AI

- Feed unificato da **Hacker News** (Algolia), **DEV Community** e **Google News IT** (via proxy allorigins) — senza API key
- Categorie **TUTTE / AI / TECH** (classificazione automatica del titolo), ricerca, selezione sorgenti
- **Watchdog S.A.V.I.A**: nella finestra principale controlla le sorgenti ogni N minuti (configurabile); quando trova notizie nuove avvisa con notifica di sistema + toast + voce e logga le segnalazioni
- Dedup tramite cursor in localStorage: le notizie già viste non vengono ripetute
- Salvataggio locale "per dopo" delle notizie
- Comandi vocali/testo dall'index: `apri le notizie`, `ultime notizie`, `vai alle notizie`…

### `globe.html` — Mappa Mondiale 3D

- Three.js: Terra texturizzata con atmosfera, nuvole, stelle
- 15 città mondiali con orario locale e meteo (Open-Meteo API)
- Gesture: mano ruota globo, pinch zoom, puntamento seleziona città

### `knowledge.html` — Knowledge Base

- Lista documenti indicizzati con eliminazione
- Ricerca semantica con punteggio di similarità (cosine similarity)

- **UI**: i tool MCP restano utilizzabili dall'agente AI con `[TOOL] mcp:...` (i server si configurano in `savia-config.json` → `mcpServers`).

---

## 6. Moduli Renderer

### `shared.js` — Utility Condivise

Caricato da ogni pagina HTML. Gestisce:
- Stato globale: `soundEnabled`, `overclockEnabled`, `scanlinesEnabled`, `aiOnline`
- `updateClock()` — aggiorna orologio HUD ogni secondo
- `addTickerEvent(prefix, msg)` — eventi nel ticker e log modale
- `setServiceStatus(el, status)` — indicatori stato servizi
- `initSystemInfo()` — rileva hostname, OS, CPU, RAM all'avvio
- Log modale con filtri

### `agents.js` — Router Multi-Agente

Definisce 4 agenti specializzati + routing automatico.

| Agente | Colore | Keywords | Competenze |
|--------|--------|----------|------------|
| **TECNICO** | `#00ff88` | codice, programma, debug, bug, errore, git, npm | Programmazione, debug, analisi codice |
| **RICERCATORE** | `#9d4edd` | cerca, ricerca, web, notizie, meteo, wikipedia | Ricerca web, sintesi documenti |
| **ORGANIZZATORE** | `#ffb703` | calendario, agenda, todo, task, promemoria | Gestione tempo e attività |
| **CREATIVO** | `#ff2a5f` | crea, disegna, immagine, design, brainstorming | Design, immagini, idee |

**Routing (routeQuery):**
```
1. Override manuale dell'utente → usa quello
2. Keyword matching (≥2 match) → agente selezionato
3. LLM classifier (llama3) → classifica la richiesta
```

**Tools eseguibili dall'AI:**
- `[TOOL] websearch:query` — cerca su DuckDuckGo
- `[TOOL] webfetch:url` — legge contenuto pagina
- `[TOOL] kbsearch:query` — cerca nella knowledge base
- `[TOOL] calendar:list|add|...` — gestione calendario
- `[TOOL] todo:list|add|done` — gestione task
- `[TOOL] reminder:set|...` — promemoria
- `[TOOL] imagine:descrizione` — genera prompt immagini
- `[TOOL] mcp:<serverId> <toolName> {json}` — chiama un tool di un server MCP connesso (server/args autodiscovery)

### `cognitive.js` — Ponte AI (brain multi-provider)

Il modulo centrale. Si connette a xKiro (OpenAI-compatible), gestisce chat streaming, input vocale, comandi azione e TTS.

**Flusso chat (submit del form):**

```
Input utente
    │
    ▼
detectAndExecuteAction() ─── se comando diretto → esegue azione UI
    │ (non è un comando azione)
    ▼
routeQuery() → seleziona agente
    │
    ▼
POST /api/chat (llama3) → stream risposta
    │
    ▼
Parsing risposta:
    ├── [TOOL ...] → executeAgentTool()
    ├── [ACTION:...] → executeAction() (click UI)
    └── [CMD ...] → processSystemCommands()
    │
    ▼
Pulisce tag [TOOL]/[ACTION] dal testo
    │
    ▼
Auto-speak (ElevenLabs TTS) + log conversazione in memoria
```

**Action Mappings:** L'AI può eseguire azioni UI scrivendo `[ACTION:nome]` nella risposta. Oltre 30 azioni mappate: navigazione pagine, toggle modalità, comandi terminale, controllo globe/particelle.

**STAND BY (pausa/ripresa):** mentre una risposta viene generata o letta ad alta voce, S.A.V.I.A può essere messa in pausa e ripresa **esattamente dal punto in cui era rimasta**:
- Comandi rapidi: **"mettiti in pausa" / "pausa" / "standby"** e **"ricomincia" / "riprendi" / "riparti"** — intercettati come fast-path *prima* di `stopSpeaking()`, per non cancellare la sintesi in corso.
- **TTS in corso** → pausa/ripresa nativa (`synth.pause()/resume()` su Web Speech, `audio.pause()/play()` su ElevenLabs): la voce riprende dalla parola esatta.
- **Stream AI in corso** → il loop di generazione si blocca su un gate (`waitIfStandby`) e riprende dal token successivo; `streamActive` viene azzerato nei `catch` e da `resetStandby()` quando arriva una nuova query.
- **UI**: pulsante `STAND BY (PAUSA)` ⇄ `RIPRENDI (RICOMINCIA)` nel pannello VOICE INTERFACE, indicatore gold su `agent-status-text`/`agent-dot`, ticker + notifica.
- **API**: `window.saviaStandbyPause()` / `window.saviaStandbyResume()`.
- Stato vocale: il consumo di un comando standby emette `savia-standby-command`, che ripristina il riconoscimento vocale (evita di restare bloccati in `PROCESSING`).

### `telemetry.js` — Monitoraggio Sistema

Riceve push ogni 2 secondi dal main process e aggiorna:
- Barra CPU (fill + percentuale)
- Barra RAM (fill + percentuale)
- Frequenza CPU
- Temperatura (stimata dal carico)
- Stato servizi (online/offline)

### `memory.js` — Memoria Contestuale

Persiste in `savia-memory.json`:
- **Conversazioni:** ultime 50, con riassunto
- **Progetti:** scansione automatica da `~/Documents/Progetti`
- **Obiettivi:** short-term e long-term (solo dati)
- **Persone:** contatti con contesto e ultimo contatto
- **Riassunti giornalieri:** ultimi 30

Il contesto viene iniettato nel prompt di sistema dell'AI via `buildMemoryContext()`:
progetti attivi, persone chiave, attività odierna.

### `system-ops.js` — Operazioni di Sistema

Esegue comandi reali sul computer. L'AI può usare `[CMD]`:
- `[CMD] open:chrome/vscode/spotify/...` — apre applicazioni
- `[CMD] close:nome_processo` — chiude processi
- `[CMD] search:query` — cerca file
- `[CMD] screenshot` — cattura schermo
- `[CMD] volume:su/giù/mute`
- `[CMD] brightness:70`

Include scenari predefiniti: `python-dev`, `web-dev`, `node-dev`, `work`, `gaming`, `cleanup`

### `voice-control.js` — Controllo Vocale

Macchina a stati:

```
IDLE → WAKE_LISTEN → "Hey SAVIA" → WAKE_HEARD
    └── se già ho comando → PROCESSING
    └── altrimenti → CAPTURING (ascolta comando) → PROCESSING
                                              → AI risponde → SPEAKING (TTS)
                                                              → se modalità continua → CAPTURING
                                                              → altrimenti → WAKE_LISTEN
```

- Wake word: "hey savia", "ehi savia", "savia", "s.a.v.i.a."
- Riconoscimento: Web Speech API, italiano (`it-IT`)
- Heartbeat ogni 5s che riavvia il recognizer se morto silenziosamente
- Modalità continua: dopo la risposta, riascolta subito senza wake word

### `commander.js` — Terminali PTY

**Terminali multi-tab + split:**
- Shell selezionabile, PATH arricchito per node/npm, installazione rapida CLI
- Controllo vocale integrato, palette comandi

**Terminale Emulatore:**
- Shell reale via IPC (cmd.exe/bash)
- Output stdout/stderr in tempo reale
- Cronologia comandi (freccia su/giù)
- `cd` sincronizzato con file explorer
- Clear output, kill processo

### `knowledge-base.js` — Interfaccia RAG

- `kbRefreshStatus()` — conteggio documenti/chunk
- `kbIndexDirectory()` — indicizzazione directory
- `kbSearchInput(query)` — ricerca semantica con debounce 400ms
- Risultati con punteggio di similarità

### `globe.js` — Terra 3D

- Three.js: Earth texture + atmosphere glow + clouds + 2000 stelle
- 15 città con marker cliccabili, orario locale, meteo (Open-Meteo)
- Camera zoom animata su città selezionata
- MediaPipe: mano ruota globo, pinch zoom, puntamento seleziona città

---

## 7. Flusso AI

*Nota: prima ancora del routing, i comandi STAND BY (`pausa`/`ricomincia`) vengono intercettati come fast-path nel submit handler — gestiti in modo sincrono, senza passare dall'AI né fermare la sintesi in corso.*

```
          ┌───────────────┐
          │  Input utente  │  (testo o voce)
          └───────┬───────┘
                  │
          ┌───────▼───────┐
          │   È un'azione  │─── Sì → Esegui azione UI
          │   diretta?     │      (es. "apri terminale")
          └───────┬───────┘
                  │ No
                  │
          ┌───────▼───────┐
          │ Classifica con │─── Keyword match ≥ 2
          │  keywords      │      → seleziona agente
          └───────┬───────┘
                  │ Low confidence
                  │
          ┌───────▼───────┐
          │ Classifica con │─── llama3 classifica
          │  LLM           │      in 5 categorie
          └───────┬───────┘
                  │
          ┌───────▼───────┐
          │ Costruisci     │─── Prompt = agente + contesto
          │ system prompt  │      + comandi disponibili
          └───────┬───────┘
                  │
          ┌───────▼───────┐
          │  Chat con      │─── POST /api/chat → llama3
          │  AI Provider   │      Stream risposta JSON
          └───────┬───────┘
                  │
          ┌───────▼───────┐
          │  Esegui tools  │─── websearch, webfetch,
          │  e azioni      │      kbsearch, calendar,
          │                │      todo, [ACTION], [CMD]
          └───────┬───────┘
                  │
          ┌───────▼───────┐
          │  Pulisci tag   │─── Rimuove [TOOL] e
          │  e mostra      │      [ACTION] dal testo
          └───────┬───────┘
                  │
          ┌───────▼───────┐
          │  TTS + Memoria │─── ElevenLabs (se attivo)
          │                │      + salva conversazione
          └───────────────┘
```

---

## 8. Sistema Vocale

```
Wake Word: "Hey SAVIA" / "Ehi SAVIA" / "SAVIA"

Stati: IDLE → WAKE_LISTEN → WAKE_HEARD → CAPTURING
       → PROCESSING → SPEAKING → IDLE o WAKE_LISTEN

- Riconoscitore continuo con heartbeat (riavvio ogni 5s)
- Se il wake word contiene già il comando, salta CAPTURING
- Modalità continua: dopo TTS, riascolta immediatamente
- TTS: ElevenLabs multilingua, voce persistente in localStorage
- Engine STT a cascata: Web Speech API (cloud) → Whisper locale automatico
  (su protocollo savia:// lo Speech cloud non risponde: si passa subito al locale)
- Click sul microfono in chat = push-to-talk (parla subito, senza wake word)
- Diagnostica in console: `await window.saviaVoiceDiag()` · test: `window.saviaVoiceTest()`
- Pagine secondarie: ascolto leggero (page-voice.js) + Whisper locale, comandi
  inoltrati alla chat di index.html via IPC; nel terminale "esegui <cmd>" corre
  nel pane attivo
- Un comando STAND BY consumato emette `savia-standby-command`, che riporta lo stato vocale a IDLE e riavvia l'ascolto (wake o continuo) senza rimanere bloccati in PROCESSING
- **Power-on vocale**: quando la finestra è nascosta nella tray, chiamarla ("Hey SAVIA") la riapre e la porta in primo piano via IPC `window-reveal`; `backgroundThrottling: false` mantiene l'ascolto attivo anche a finestra nascosta
- **STT locale (fallback Whisper)**: se lo Speech API cloud va in "retry" di rete (3 errori consecutivi) o non è disponibile, S.A.V.I.A passa automaticamente alla trascrizione locale (`src/stt-local.js`: mic + VAD → IPC → Whisper `Xenova/whisper-tiny` via transformers.js nel main process) — nessuna dipendenza dal cloud, riusa il pipeline STT della hotline (`call-server.transcribe`)
```

---

## 9. API Esterne

| Servizio | Endpoint | Utilizzo | Modulo |
|----------|----------|----------|--------|
| **xKiro** | `api.xkiro.com/v1/models` | Health check + lista modelli | cognitive.js |
| **xKiro** | `api.xkiro.com/v1/chat/completions` | Chat completion (stream) | cognitive.js, commander.js, call-server.js |
| **xKiro** | `api.xkiro.com/v1/embeddings` | Embedding testi (con fallback offline) | main.js (RAG) |
| **ElevenLabs** | `api.elevenlabs.io/v1/text-to-speech/{voice}` | Text-to-speech | cognitive.js |
| **DuckDuckGo** | `api.duckduckgo.com` | Instant answer search | agents.js |
| **Open-Meteo** | `api.open-meteo.com/v1/forecast` | Meteo città | globe.js |
| **MediaPipe** | CDN `@mediapipe/hands` | Riconoscimento mani | globe.js |
| **Three.js** | `src/lib/three.min.js` (locale) | Grafica 3D | orb.js, globe.js |

---

## 10. Novità v4.0.0

- **Boot sequence JARVIS**: overlay di accensione con log di sistema scorrevoli, reattore animato e suono sintetizzato (WebAudio, nessuna risorsa esterna).
- **Tray icon + hotkey globale**: S.A.V.I.A. vive nella system tray; `Ctrl+Alt+S` la mostra/nasconde da qualsiasi applicazione. Il pulsante di chiusura minimizza in tray invece di uscire.
- **Avvio con Windows (tray)**: voce "Avvia con Windows" nel menu della tray (persistita in registro). All'avvio di Windows S.A.V.I.A parte direttamente in background (flag `--savia-hidden`, nessuna finestra all'apertura di sessione) con ascolto vocale e watchdog attivi: basta chiamarla con "Hey SAVIA" o usare `Ctrl+Alt+S`.
- **Scheduler promemoria/calendario**: promemoria ed eventi salvati ora scattano davvero — notifica nativa Windows + toast in-app all'orario stabilito, anche a finestra nascosta.
- **Controllo media**: `[CMD] media:play/pausa/next/prev/stop` per il controllo riproduzione (VK codes).
- **Screenshot reale**: `[CMD] screenshot` cattura lo schermo e salva in `Pictures/SAVIA` (desktopCapturer).
- **Volume reale (CoreAudio)**: get/set volume tramite P/Invoke PowerShell (Add-Type), niente più hack SendKeys.
- **Batteria in telemetria**: Power Cell gauge nella sidebar con percentuale/stato di carica (Win32_Battery).
- **Modello AI selezionabile**: menu `AI MODEL` popolato da `/api/tags` — scegli il modello AI attivo (persistito in config).
- **Config file**: `savia-config.json` (userData) per chiavi API e impostazioni — la chiave ElevenLabs non è più hardcoded nel codice.
- **Saluto contestuale**: benvenuto JARVIS basato sull'ora del giorno (buongiorno/pomeriggio/sera) con fallback vocale locale.
- Eventi e promemoria si gestiscono via chat/voce (agente ORGANIZZATORE) e scattano via scheduler con notifica.
- **MCP Servers (Connect Any App)**: connessione a qualunque app/agent tramite Model Context Protocol (stdio / SSE / HTTP) con l'SDK ufficiale. Pagina `mcp.html` per gestire i server e testare i tool; i tool MCP diventano utilizzabili dall'agente AI con `[TOOL] mcp:...` e dai comandi vocali.
- **STAND BY**: pausa/ripresa dell'azione in corso (generazione streaming + TTS) esattamente dal punto in cui era rimasta — via chat ("pausa"/"ricomincia"), pulsante HUD o API `saviaStandbyPause/Resume`.

## 11. Dipendenze

Dipendenza principale in dev: `electron ^31.0.0`. Dipendenze runtime (pure JavaScript/node):
- `@modelcontextprotocol/sdk` — client MCP (stdio/SSE/streamable-http) per il servizio `mcp-servers.js`
- `@huggingface/transformers` + `onnxruntime-node` — STT locale (Whisper) per la Hotline
- `ws` — WebSocket server per la Hotline (Twilio media stream)
- `@vladmandic/face-api` — riconoscimento facciale (login/faccia)

Le librerie di rendering (Three.js, MediaPipe, Font Awesome, Monaco) sono caricate via CDN dalle pagine HTML.

## Licenza

Rilasciato sotto licenza **MIT**. Vedi [LICENSE](LICENSE).

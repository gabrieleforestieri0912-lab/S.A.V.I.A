# S.A.V.I.A — automatizza la tua vita con la voce

**Dillo e il computer lo fa.** S.A.V.I.A è un assistente vocale per Windows, macOS e Linux, ispirato a JARVIS: apre e chiude programmi, gestisce finestre, musica e volume, trova i tuoi file, risponde alle domande e, quando serve, usa il computer al posto tuo. Il suo obiettivo è uno solo: farti perdere meno tempo possibile.

![Il nucleo di SAVIA in ascolto](docs/screenshots/nucleo.jpg)

- **Parli, e succede.** «Apri Spotify e metti play», «chiudi Chrome», «abbassa il volume al 30». Non serve chiamarla per nome: capisce da sola quando parli a lei. I comandi comuni partono in pochi millisecondi, senza aspettare l'intelligenza artificiale.
- **Anche dentro il browser e le app.** «Clicca su Accedi», «scrivi mario@esempio.it nel campo email», «leggi la pagina», «torna indietro»: preme pulsanti, compila moduli e legge il testo al posto tuo.
- **Da qualunque programma.** Una barra rapida, in stile Spotlight, si apre con una scorciatoia sopra quello che stai facendo: scrivi o parli, e lei esegue e sparisce.
- **Un'AI che agisce, non solo risponde.** Per le richieste più complesse l'AI usa davvero il computer (terminale, file, ricerche), legge i risultati e ti risponde.
- **Ti capisce anche quando scandisci.** Con la chiave ElevenLabs il riconoscimento «Preciso» capisce nomi, sigle e parole lettera per lettera; se preferisci che la voce non lasci il computer, scegli «Privato» (Whisper, in locale).
- **Nulla di irreversibile senza il tuo sì.** Spegnere il computer, eliminare file o eseguire comandi che modificano il sistema chiedono conferma, anche a voce.

> **English.** S.A.V.I.A is a JARVIS-style voice assistant for Windows, macOS and Linux that automates your computer by voice: just talk to it (no wake word needed) and it opens and closes apps, manages windows, music and volume, clicks buttons and fills in forms in the browser, finds your files and answers questions, using an AI that can run commands on your machine. Common commands run locally in milliseconds; speech recognition uses ElevenLabs Scribe for accuracy, or Whisper on your computer for privacy. It works with any OpenAI-compatible API (xKiro, OpenRouter, OpenAI) or a local Ollama model. The interface and voice commands are in Italian. Download it from [Releases](https://github.com/gabrieleforestieri0912-lab/S.A.V.I.A/releases/latest).

## Scarica

**[⬇ Scarica l'ultima versione](https://github.com/gabrieleforestieri0912-lab/S.A.V.I.A/releases/latest)** e scegli il file per il tuo sistema:

| Sistema | File | Come si installa |
|---|---|---|
| **Windows 10 / 11** (64 bit) | `SAVIA-…-win-x64.exe` | Apri il file: si installa e parte da solo |
| **macOS** (Apple Silicon: M1, M2, M3, M4) | `SAVIA-…-mac-arm64.dmg` | Apri il file e trascina SAVIA in Applicazioni |
| **Linux** (64 bit) | `SAVIA-…-linux-x86_64.AppImage` | Rendilo eseguibile e aprilo (vedi sotto) |

Al primo avvio SAVIA scarica anche il modello vocale Whisper (circa 80–150 MB): è la riserva che le permette di capirti anche senza internet.

Si apre prima la schermata di accesso: puoi registrare il tuo volto oppure, dopo qualche secondo, scegliere **Accesso manuale**. Poi apri **Impostazioni › Nucleo AI** e incolla la chiave del fornitore AI (vedi [Configurazione](#configurazione)).

<details>
<summary><b>Windows: «Windows ha protetto il PC»</b></summary>

L'installer non è ancora firmato digitalmente, quindi SmartScreen lo segnala al primo avvio. Clicca **Ulteriori informazioni › Esegui comunque**.
</details>

<details>
<summary><b>macOS: primo avvio e permessi</b></summary>

L'app non è ancora firmata da Apple. Al primo avvio fai **clic destro su SAVIA › Apri › Apri**. Se macOS dice che l'app «è danneggiata», esegui una volta nel Terminale:

```bash
xattr -cr /Applications/SAVIA.app
```

Poi concedi i permessi che SAVIA chiede:

- **Microfono**: per sentirti.
- **Accessibilità** (Impostazioni di Sistema › Privacy e sicurezza): per premere tasti e scrivere al posto tuo.
- **Automazione**: per controllare le altre app (aprire, chiudere, musica).

I Mac con processore Intel non sono supportati: la libreria del riconoscimento vocale esiste solo per Apple Silicon.
</details>

<details>
<summary><b>Linux: avvio e strumenti consigliati</b></summary>

```bash
chmod +x SAVIA-*.AppImage
./SAVIA-*.AppImage
```

- Su Ubuntu 22.04 e successive l'AppImage richiede `libfuse2` (`sudo apt install libfuse2`).
- Su Ubuntu 24.04, se l'app non parte per un errore della «sandbox», avviala con `--no-sandbox`.
- In alternativa scarica il `.tar.gz`, estrailo e avvia `savia`.

SAVIA usa gli strumenti standard del desktop. Installa quelli che ti servono:

```bash
sudo apt install wmctrl xdotool playerctl brightnessctl plocate
```

| Strumento | Serve per |
|---|---|
| `wmctrl` | elencare, chiudere e passare tra le finestre |
| `xdotool` | tasti e testo |
| `playerctl` | musica |
| `brightnessctl` | luminosità |
| `plocate` | ricerca file veloce |

Il volume usa `pactl` (già presente con PipeWire e PulseAudio). Su Wayland finestre e tasti funzionano solo con le app XWayland; per i tasti puoi installare `wtype`.
</details>

---

## Cosa puoi chiederle

Puoi dirlo a voce, scriverlo nella barra in basso o nella barra rapida. Più comandi si concatenano con «e» o «poi».

| Ambito | Esempi |
|---|---|
| **Programmi** | «apri Spotify e Chrome» · «chiudi Word» · «passa a Visual Studio Code» · «chiudi questa finestra» |
| **Finestre** | «mostra il desktop» · «riduci a icona Chrome» · «affianca Word a sinistra» · «ingrandisci questa finestra» |
| **Musica e audio** | «metti in pausa» · «canzone successiva» · «volume al 30» · «alza il volume» · «muto» |
| **Schermo** | «luminosità al 60» · «fai uno screenshot» · «ritaglia lo schermo» |
| **File e cartelle** | «cerca il file preventivo» e poi «apri il secondo» · «apri la cartella download» · «apri relazione.docx» |
| **Web** | «apri YouTube» · «cerca su YouTube musica lofi» · «metti Bohemian Rhapsody su Spotify» · «dove si trova il Colosseo» |
| **Dentro le pagine** (Windows) | «clicca su Accedi» · «scrivi mario@esempio.it nel campo email» · «scrivi ciao nella ricerca» · «leggi la pagina» · «cosa posso cliccare» · «torna indietro» · «scorri giù» |
| **Impostazioni del sistema** | «apri le impostazioni del Wi-Fi» · «impostazioni bluetooth» · «impostazioni audio» |
| **Tastiera** | «copia» · «incolla» · «salva» · «premi ctrl shift esc» · «digita ci vediamo alle cinque» |
| **Tempo** | «che ore sono» · «che giorno è» · «timer 10 minuti» · «svegliami tra 20 minuti» |
| **Sistema** | «blocca il PC» · «svuota il cestino» · «spegni il computer» · «riavvia il PC» |
| **Tutto il resto** | «quanti file ci sono nei Download?» · «che versione di Node ho?» · «scrivimi una mail per disdire la palestra» |

Le richieste dell'ultima riga le gestisce l'AI, che può lanciare comandi sul computer e leggerne i risultati prima di risponderti. Scorciatoie come «copia» o «salva» usano automaticamente Cmd su Mac e Ctrl su Windows e Linux.

### Cosa fa su ogni sistema

| | Windows | macOS | Linux |
|---|---|---|---|
| Aprire, chiudere e passare tra le app | ✓ | ✓ | ✓ (`wmctrl`) |
| Ridurre, ingrandire e affiancare finestre | ✓ | solo nascondere e mostrare | ✓ (`wmctrl`, `xdotool`) |
| Volume e muto | ✓ | ✓ | ✓ (`pactl` o `amixer`) |
| Musica: play, pausa, avanti, indietro | ✓ tutti i lettori | Spotify e Musica | ✓ (`playerctl`) |
| Luminosità | ✓ schermo del portatile | con `brightness` (Homebrew) | ✓ (`brightnessctl`) |
| Tasti e testo | ✓ | ✓ (permesso Accessibilità) | ✓ (`xdotool` o `wtype`) |
| Ricerca file | indice di Windows | Spotlight | `plocate`, oppure scansione delle cartelle |
| Blocca, spegni, riavvia, sospendi | ✓ | ✓ (blocco: spegne lo schermo) | ✓ (`loginctl`, `systemctl`) |
| Comandi dell'AI | PowerShell | zsh | bash |

## Veloce davvero

Tempi misurati sull'app in esecuzione (portatile con Intel i7-13620H, Windows 11):

| Azione | Tempo |
|---|---|
| «che ore sono» | 44 ms |
| «apri la calcolatrice» | 54 ms |
| «volume al 60» dalla barra rapida | 76 ms |
| «cerca il file package.json» | 0,4 s |
| Trascrizione di una frase detta a voce | circa 1,2–1,3 s |
| Domanda all'AI che esegue un comando sul PC | 4–6 s, dipende dal fornitore AI |

Perché è così rapida:

- i comandi comuni sono riconosciuti direttamente in italiano, senza passare dall'AI;
- su Windows un PowerShell resta sempre acceso con le funzioni di sistema già pronte, quindi non si paga l'avvio di un processo a ogni comando;
- la trascrizione inizia già durante la pausa alla fine della frase;
- l'AI esegue ogni azione appena l'ha scritta, mentre il resto della risposta sta ancora arrivando.

## La barra rapida

![La barra rapida con i suggerimenti](docs/screenshots/barra-rapida.png)

Si apre sopra qualunque programma. Mentre scrivi propone le app installate e i comandi recenti, con **Invio** esegue e, se il comando è riuscito, si chiude da sola.

| Scorciatoia (Windows e Linux) | Su Mac | Cosa fa |
|---|---|---|
| **Alt + Spazio** | **Option + Spazio** | apre la barra rapida |
| **Ctrl + Alt + Spazio** | **Ctrl + Option + Spazio** | apre la barra già in ascolto: parla subito |
| **Ctrl + Alt + S** | **Cmd + Option + S** | mostra o nasconde la finestra principale |

Se una scorciatoia è già usata da un altro programma, SAVIA ne sceglie una di riserva (Ctrl + Maiusc + Spazio, Ctrl + Maiusc + Alt + Spazio) e la mostra in Impostazioni.

## Sicurezza e privacy

![La conferma prima di un comando che elimina file](docs/screenshots/conferma.jpg)

- **Conferma solo quando serve.** Le azioni che leggono o aprono qualcosa partono subito. Spegnere o riavviare, svuotare il cestino, sovrascrivere file ed eseguire comandi che eliminano, installano o modificano il sistema mostrano una scheda di conferma. Puoi rispondere con un clic o dicendo «sì» o «no».
- **Registro di tutto.** Ogni azione eseguita sul computer finisce in `savia-system-audit.log`, nella cartella dei dati di SAVIA:

  | Sistema | Cartella dei dati |
  |---|---|
  | Windows | `%APPDATA%\SAVIA` |
  | macOS | `~/Library/Application Support/SAVIA` |
  | Linux | `~/.config/SAVIA` |

- **Voce: scegli tu.** Con «Preciso» le frasi rivolte a SAVIA vengono trascritte da ElevenLabs; con «Privato» restano sul computer (Whisper). Se internet non risponde, passa da sola al riconoscimento in locale. Al fornitore AI arriva solo il testo delle richieste che i comandi istantanei non gestiscono da soli.
- **Chiavi fuori dal codice.** Le chiavi API restano in `savia-config.json`, nella stessa cartella dei dati, e non fanno parte del repository.

## Configurazione

Tutto si regola da **Impostazioni** (icona in alto a destra, oppure **Ctrl + ,**).

**Nucleo AI.** Funziona con qualunque servizio compatibile con le API di OpenAI. Sono già pronti:

- xKiro;
- OpenRouter;
- OpenAI;
- Ollama, in locale e gratuito.

Incolla la chiave, scegli il modello e premi **Salva e riconnetti**. Con **Riserva locale** attiva, se il fornitore non risponde o rifiuta la chiave, SAVIA passa da sola a un modello [Ollama](https://ollama.com) installato sul computer.

**Voce di SAVIA.** Con una chiave [ElevenLabs](https://elevenlabs.io) parla con una voce naturale; senza chiave usa le voci del sistema.

**Ascolto.** Scegli come riconoscere la voce, **Preciso** (online, con la stessa chiave ElevenLabs della voce) o **Privato** (sul computer), e il microfono. Poi puoi attivare:

- **Chiamala per nome**: risponde solo alle frasi che iniziano con «Savia». È spento di serie: SAVIA risponde alle frasi dette a lei (comandi e domande) e ignora i rumori e le voci lontane; accendilo se in stanza c'è la TV o altre persone che parlano;
- **Conversazione continua**: dopo una risposta aspetta qualche secondo il seguito;
- **Interrompi a voce**: mentre parla, «basta» o «stop» la fermano.

Per avviarla insieme al sistema, nascosta e già in ascolto: clic destro sull'icona nell'area di notifica › **Avvia con Windows** (su macOS **Avvia al login**, su Linux **Avvia con il sistema**).

## Per chi sviluppa

Serve [Node.js](https://nodejs.org) 20 o superiore.

```bash
git clone https://github.com/gabrieleforestieri0912-lab/S.A.V.I.A.git
cd S.A.V.I.A
npm install
npm start
```

**Creare gli installer.** Ogni sistema crea il proprio:

```bash
npm run dist:win     # su Windows → dist/SAVIA-…-win-x64.exe
npm run dist:mac     # su macOS   → dist/SAVIA-…-mac-arm64.dmg
npm run dist:linux   # su Linux   → dist/SAVIA-…-linux-x86_64.AppImage e .tar.gz
```

**Pubblicare una versione.** Aggiorna `version` in `package.json`, poi crea il tag e pubblicalo. Il workflow [Installer](.github/workflows/release.yml) costruisce su GitHub i tre installer e li mette nella pagina Releases.

```bash
git tag v4.1.0
git push origin v4.1.0
```

### Come è fatta

S.A.V.I.A è un'app [Electron](https://www.electronjs.org): il processo principale (Node.js) fa il lavoro sul sistema, l'interfaccia (HTML e JavaScript, senza framework) mostra il nucleo e gestisce voce e conversazione.

| File | Ruolo |
|---|---|
| [`src/main/pc/index.js`](src/main/pc/index.js) | Controllo del computer: azioni comuni, indice delle app, ricerca file, conferme, registro |
| [`src/main/pc/windows.js`](src/main/pc/windows.js) · [`mac.js`](src/main/pc/mac.js) · [`linux.js`](src/main/pc/linux.js) | Il lavoro vero su ogni sistema: PowerShell residente con funzioni native, AppleScript e Spotlight, strumenti del desktop Linux |
| [`src/main/pc/risk.js`](src/main/pc/risk.js) | Quali comandi dell'AI partono subito e quali chiedono conferma |
| [`src/intents.js`](src/intents.js) | Riconosce i comandi in italiano e li esegue senza AI |
| [`src/cognitive.js`](src/cognitive.js) | Conversazione con l'AI, azioni durante la risposta, passaggio automatico al modello locale |
| [`src/main/stt.js`](src/main/stt.js) · [`src/stt-local.js`](src/stt-local.js) | Riconoscimento vocale (ElevenLabs Scribe, con Whisper in locale come riserva); rilevamento delle frasi dal microfono |
| [`src/voice-control.js`](src/voice-control.js) | Parola di attivazione, ascolto continuo, interruzioni, risposte «sì / no» |
| [`src/tts.js`](src/tts.js) | Voce di SAVIA (ElevenLabs, con le voci del sistema come riserva) |
| [`src/main/quickbar.js`](src/main/quickbar.js) · [`src/quickbar.js`](src/quickbar.js) | Barra rapida e scorciatoie globali |
| [`src/orb.js`](src/orb.js) · [`src/hud.js`](src/hud.js) | Il nucleo olografico e l'interfaccia attorno |

Le pagine Terminale, Editor, Mondo, Conoscenza e Notizie si aprono come finestre separate dalla barra a sinistra.

## Stato del progetto

S.A.V.I.A è un progetto personale in sviluppo attivo, pensato per l'italiano. La versione per Windows è quella provata a fondo; quelle per macOS e Linux sono nuove: se qualcosa non va, apri una issue.

Rilasciato sotto licenza **MIT**: vedi [LICENSE](LICENSE).

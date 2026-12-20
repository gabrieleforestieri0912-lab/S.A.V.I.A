/**
 * S.A.V.I.A — Comandi istantanei
 *
 * Riconosce in italiano le richieste che non hanno bisogno di pensare
 * ("apri Spotify", "volume al 30", "chiudi Chrome", "passa a Word",
 * "cerca il file preventivo", "timer 5 minuti", "blocca il PC"…) e le
 * esegue subito, senza passare dall'AI.
 *
 *   SaviaIntents.parse(text)        → piano { steps, label } oppure null
 *   SaviaIntents.run(text, opts)    → { handled, ok, say, detail, results }
 *   SaviaIntents.examples           → frasi d'esempio per i suggerimenti
 */
(function () {
  'use strict';

  const api = window.electronAPI || {};

  // ── Testo ────────────────────────────────────────────────────────
  function clean(text) {
    return String(text || '')
      .replace(/[“”«»"]/g, '"')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/[.!?…]+$/, '')
      .trim();
  }

  // via cortesie e riempitivi: "puoi aprirmi spotify per favore" → "aprimi spotify"
  function strip(text) {
    let t = clean(text).toLowerCase();
    t = t.replace(/^(ok|okay|ehi|ei|hey|allora|dai|senti|bene|per favore|perfavore)[,\s]+/g, '');
    t = t.replace(/^(savia|sabia|xavia)[,\s]+/, '');
    t = t.replace(/^(puoi|potresti|riesci a|riusciresti a|vorrei che|voglio che|mi|ti chiedo di|per favore)\s+/g, '');
    t = t.replace(/^(puoi|potresti)\s+/, '');
    t = t.replace(/[,\s]+(per favore|perfavore|grazie|subito|adesso|ora)$/g, '');
    // errori tipici della trascrizione
    t = t.replace(/\babba[çcs]+a\b/g, 'abbassa').replace(/\bcrom+[ei]?\b/g, 'chrome').replace(/\bspotifai\b/g, 'spotify');
    return t.trim();
  }

  // ── Numeri a parole ──────────────────────────────────────────────
  const UNITS = { zero: 0, un: 1, uno: 1, una: 1, due: 2, tre: 3, quattro: 4, cinque: 5, sei: 6, sette: 7, otto: 8, nove: 9,
    dieci: 10, undici: 11, dodici: 12, tredici: 13, quattordici: 14, quindici: 15, sedici: 16, diciassette: 17, diciotto: 18, diciannove: 19 };
  const TENS = [['novant', 90], ['ottant', 80], ['settant', 70], ['sessant', 60], ['cinquant', 50], ['quarant', 40], ['trent', 30], ['vent', 20]];

  function wordNumber(w) {
    w = String(w || '').toLowerCase().trim();
    if (/^\d+([.,]\d+)?$/.test(w)) return parseFloat(w.replace(',', '.'));
    if (w === 'cento' || w === 'massimo' || w === 'tutto') return 100;
    if (w === 'metà' || w === 'meta' || w === 'mezzo') return 50;
    if (w in UNITS) return UNITS[w];
    for (const [stem, val] of TENS) {
      if (!w.startsWith(stem)) continue;
      let rest = w.slice(stem.length).replace(/^[aei]/, '');
      if (!rest) return val;
      if (rest === 'tre' || rest === 'tré') return val + 3;
      if (rest === 'no') rest = 'uno';
      if (rest === 'to') rest = 'otto';
      if (rest in UNITS && UNITS[rest] < 10) return val + UNITS[rest];
    }
    return null;
  }

  const NUM = '(\\d+(?:[.,]\\d+)?|[a-zàé]+)';

  // ── Destinazioni note ────────────────────────────────────────────
  const SITES = {
    'youtube': 'https://www.youtube.com',
    'gmail': 'https://mail.google.com',
    'posta di google': 'https://mail.google.com',
    'google': 'https://www.google.com',
    'google drive': 'https://drive.google.com',
    'drive': 'https://drive.google.com',
    'google maps': 'https://www.google.com/maps',
    'maps': 'https://www.google.com/maps',
    'google calendar': 'https://calendar.google.com',
    'calendario google': 'https://calendar.google.com',
    'google traduttore': 'https://translate.google.com',
    'traduttore': 'https://translate.google.com',
    'facebook': 'https://www.facebook.com',
    'instagram': 'https://www.instagram.com',
    'twitter': 'https://x.com',
    'linkedin': 'https://www.linkedin.com',
    'netflix': 'https://www.netflix.com',
    'prime video': 'https://www.primevideo.com',
    'disney plus': 'https://www.disneyplus.com',
    'amazon': 'https://www.amazon.it',
    'ebay': 'https://www.ebay.it',
    'github': 'https://github.com',
    'chatgpt': 'https://chatgpt.com',
    'chat gpt': 'https://chatgpt.com',
    'claude': 'https://claude.ai',
    'wikipedia': 'https://it.wikipedia.org',
    'whatsapp web': 'https://web.whatsapp.com',
    'reddit': 'https://www.reddit.com',
    'twitch': 'https://www.twitch.tv',
    'notion': 'https://www.notion.so',
    'tiktok': 'https://www.tiktok.com'
  };

  const SEARCH_SITES = {
    google: (q) => 'https://www.google.com/search?q=' + encodeURIComponent(q),
    internet: (q) => 'https://www.google.com/search?q=' + encodeURIComponent(q),
    web: (q) => 'https://www.google.com/search?q=' + encodeURIComponent(q),
    youtube: (q) => 'https://www.youtube.com/results?search_query=' + encodeURIComponent(q),
    wikipedia: (q) => 'https://it.wikipedia.org/w/index.php?search=' + encodeURIComponent(q),
    amazon: (q) => 'https://www.amazon.it/s?k=' + encodeURIComponent(q),
    github: (q) => 'https://github.com/search?q=' + encodeURIComponent(q),
    maps: (q) => 'https://www.google.com/maps/search/' + encodeURIComponent(q),
    'google maps': (q) => 'https://www.google.com/maps/search/' + encodeURIComponent(q),
    immagini: (q) => 'https://www.google.com/search?tbm=isch&q=' + encodeURIComponent(q),
    spotify: (q) => 'spotify:search:' + encodeURIComponent(q)
  };

  const SETTINGS = [
    [/wi-?fi|wireless/, 'wifi', 'Wi-Fi'],
    [/bluetooth|dispositivi/, 'bluetooth', 'Bluetooth'],
    [/audio|suon[oi]|altoparlant|cuffie/, 'sound', 'audio'],
    [/microfono/, 'microphone', 'microfono'],
    [/fotocamera|webcam/, 'camera', 'fotocamera'],
    [/schermo|display|monitor|risoluzione/, 'display', 'schermo'],
    [/notifiche/, 'notifications', 'notifiche'],
    [/aggiornament|windows update|update|software update/, 'updates', 'aggiornamenti'],
    [/batteria|risparmio/, 'battery', 'batteria'],
    [/energia|alimentazione|sospensione/, 'power', 'alimentazione'],
    [/stampant/, 'printers', 'stampanti'],
    [/app all'avvio|avvio automatico|esecuzione automatica/, 'startup', 'app all\'avvio'],
    [/\bapp\b|applicazioni|programmi/, 'apps', 'app installate'],
    [/privacy/, 'privacy', 'privacy'],
    [/account/, 'account', 'account'],
    [/sfondo/, 'wallpaper', 'sfondo'],
    [/tem[ai]|modalità scura|tema scuro/, 'theme', 'colori e tema'],
    [/mouse|touchpad/, 'mouse', 'mouse'],
    [/tastiera|digitazione/, 'keyboard', 'tastiera'],
    [/lingua/, 'language', 'lingua'],
    [/data|ora\b|orario/, 'datetime', 'data e ora'],
    [/archiviazione|spazio|disco/, 'storage', 'archiviazione'],
    [/vpn/, 'vpn', 'VPN'],
    [/hotspot/, 'hotspot', 'hotspot'],
    [/modalità aereo|aereo/, 'airplane', 'modalità aereo'],
    [/rete|internet|connessione/, 'network', 'rete'],
    [/accessibilità/, 'accessibility', 'accessibilità']
  ];

  // pagine di SAVIA: il loro nome vince sul nome di un'app di Windows
  const SAVIA_PAGES = [
    [/^(il |lo |la )?(terminale|console)( di savia)?$/, 'terminal.html', 'Terminale'],
    [/^(le )?notizie$|^(le )?news$/, 'news.html', 'Notizie'],
    [/^(il )?(globo|mondo|mappamondo)$/, 'globe.html', 'Mondo'],
    [/^(la )?(conoscenza|knowledge base|base di conoscenza)$/, 'knowledge.html', 'Conoscenza'],
    [/^(le )?statistiche$/, 'stats.html', 'Statistiche'],
    [/^(l')?editor$/, 'editor', 'Editor']
  ];

  const FOLDER_WORDS = /^(?:la |le |i )?(?:cartella (?:dei |delle |di |del )?)?(download|scaricati|documenti|desktop|scrivania|immagini|foto|musica|video)$/;

  // gli articoli vogliono uno spazio dopo, tranne gli elisi (l'app, un'altra): "impostazioni" resta intera
const ARTICLE = /^(?:(?:il|lo|la|i|gli|le|un|uno|una)\s+|(?:l'|un')\s*)/;
  const dropArticle = (s) => String(s || '').trim().replace(ARTICLE, '').trim();

  // ── Piani ────────────────────────────────────────────────────────
  const step = (action, args, label) => ({ action, args: args || {}, label });
  const local = (fn, label) => ({ local: fn, label });

  function settingsTarget(rest) {
    for (const [rx, page, label] of SETTINGS) if (rx.test(rest)) return { page, label };
    return null;
  }

  // "spotify", "youtube", "la cartella download", "le impostazioni del wifi", "il file preventivo"
  function openPlan(rawTarget) {
    let target = dropArticle(rawTarget.replace(/^(l'app(licazione)?|il programma|il sito( di| web)?|la pagina( di)?)\s+/, ''));
    if (!target) return null;
    if (target.split(' ').length > 4 || /^(nuov[oaie]|un|uno|una|qualcosa|tutto|tutti|tutte)\b/.test(target)) return null;
    // "apri il blocco note e scrivi ciao": il secondo pezzo è un'altra richiesta → la gestisce l'AI
    if (/^(scrivi|digita|metti|cerca|trova|chiudi|premi|manda|invia|crea|fai|dimmi|leggi|copia|incolla|salva|riproduci|suona|vai|passa)\b/.test(target)) return null;

    for (const [rx, page, label] of SAVIA_PAGES) {
      if (rx.test(rawTarget.trim()) || rx.test(target)) return { steps: [local(() => openSaviaPage(page), label)], say: label + '.' };
    }

    const settingsM = target.match(/^impostazioni(?:\s+(?:del|della|dello|dei|delle|di|per|sul|sulla)?\s*(.+))?$/);
    if (settingsM) {
      const s = settingsM[1] ? settingsTarget(settingsM[1]) : null;
      if (s) return { steps: [step('open_settings', { page: s.page }, 'Impostazioni ' + s.label)], say: 'Impostazioni ' + s.label + '.' };
      return { steps: [step('open_app', { name: 'impostazioni' }, 'Impostazioni')] };
    }

    const folderM = target.match(FOLDER_WORDS);
    if (folderM) return { steps: [step('open_target', { target: folderM[1] }, 'Cartella ' + folderM[1])] };

    const fileM = target.match(/^(?:file|documento|foglio|presentazione|pdf|progetto)\s+(.+)$/) || (/\.[a-z0-9]{2,5}$/i.test(target) && !/^www\.|\.(com|it|org|net|io|ai|dev|app|tv|eu)$/i.test(target) ? [null, target] : null);
    if (fileM) return { steps: [step('search_files', { query: fileM[1], limit: 8 }, 'Cerco «' + fileM[1] + '»')], openFirst: true };

    if (/^(https?:\/\/|www\.)\S+$|^[a-z0-9-]+\.(com|it|org|net|io|ai|dev|app|tv|eu|co)(\/\S*)?$/i.test(target)) {
      const url = /^https?:/i.test(target) ? target : 'https://' + target.replace(/^www\./i, 'www.');
      return { steps: [step('open_target', { target: url }, target)] };
    }

    const site = SITES[target];
    // un'app installata con lo stesso nome vince sul sito (es. Netflix, WhatsApp)
    return { steps: [step('open_app', { name: target, fallbackUrl: site }, target)] };
  }

  function openSaviaPage(page) {
    if (page === 'editor') { if (typeof window.showEditorView === 'function') window.showEditorView(); return { ok: true, say: '' }; }
    if (typeof window.saviaOpen === 'function') window.saviaOpen(page);
    return { ok: true, say: '' };
  }

  // combinazioni dette a voce: "control shift esc", "alt f4", "freccia giù"
  function spokenCombo(text) {
    const map = { control: 'ctrl', controllo: 'ctrl', ctrl: 'ctrl', contrl: 'ctrl', maiusc: 'shift', maiuscolo: 'shift', shift: 'shift', alt: 'alt', windows: 'win', win: 'win', command: 'cmd', comando: 'cmd', cmd: 'cmd', opzione: 'alt', option: 'alt',
      invio: 'enter', enter: 'enter', esc: 'esc', escape: 'esc', tab: 'tab', spazio: 'space', canc: 'delete', cancella: 'delete', backspace: 'backspace',
      'freccia su': 'up', 'freccia giù': 'down', 'freccia giu': 'down', 'freccia sinistra': 'left', 'freccia destra': 'right', home: 'home', fine: 'end',
      'pagina su': 'pageup', 'pagina giù': 'pagedown', stamp: 'printscreen' };
    let t = String(text || '').toLowerCase().replace(/\b(il tasto|i tasti|tasto|tasti)\b/g, ' ').replace(/\s*\+\s*/g, ' ').replace(/\s+e\s+/g, ' ').trim();
    const parts = [];
    while (t) {
      let matched = false;
      for (const k of Object.keys(map).sort((a, b) => b.length - a.length)) {
        if (t === k || t.startsWith(k + ' ')) { parts.push(map[k]); t = t.slice(k.length).trim(); matched = true; break; }
      }
      if (matched) continue;
      const m = t.match(/^(f\s?\d{1,2}|[a-z0-9])(\s|$)/);
      if (m) { parts.push(m[1].replace(/\s/g, '')); t = t.slice(m[0].length).trim(); continue; }
      return null;
    }
    return parts.length ? parts.join('+') : null;
  }

  const SHORTCUTS = [
    [/^copia( tutto)?$/, 'copy', 'Copiato.'],
    [/^incolla$/, 'paste', 'Incollato.'],
    [/^taglia$/, 'cut', 'Tagliato.'],
    [/^seleziona tutto$/, 'select_all', ''],
    [/^(annulla l'ultima (azione|modifica)|torna indietro di una modifica)$/, 'undo', 'Annullato.'],
    [/^ripeti( l'ultima azione)?$/, 'redo', ''],
    [/^salva( il file| il documento| tutto)?$/, 'save', 'Salvato.'],
    [/^(aggiorna|ricarica)( la pagina)?$/, 'refresh', ''],
    [/^(apri una |apri )?nuova scheda$/, 'new_tab', ''],
    [/^chiudi (la |questa )?scheda$/, 'close_tab', ''],
    [/^(riapri (l'ultima |la )?scheda( chiusa)?)$/, 'reopen_tab', ''],
    [/^(scheda successiva|prossima scheda)$/, 'next_tab', ''],
    [/^(scheda precedente)$/, 'prev_tab', ''],
    [/^(cambia finestra|finestra successiva)$/, 'switch_window', ''],
    [/^(a )?schermo intero$/, 'fullscreen', ''],
    [/^(zoom avanti|ingrandisci il testo|aumenta lo zoom)$/, 'zoom_in', ''],
    [/^(zoom indietro|riduci il testo|diminuisci lo zoom)$/, 'zoom_out', ''],
    [/^(torna indietro|pagina precedente|indietro di una pagina|vai indietro)$/, 'back', ''],
    [/^(vai avanti di una pagina|pagina successiva|vai avanti)$/, 'forward', ''],
    [/^(scorri|scendi)( giù| giu| in basso| sotto| la pagina)?$|^scorri (la pagina )?(giù|giu|in basso)$|^vai giù$/, 'scroll_down', ''],
    [/^(scorri|sali)( su| in alto| sopra)$|^scorri (la pagina )?(su|in alto)$|^vai su$/, 'scroll_up', ''],
    [/^(vai|torna) (in cima|all'inizio)( della pagina)?$/, 'top', ''],
    [/^vai (in fondo|alla fine)( della pagina)?$/, 'bottom', ''],
    [/^(vai alla |apri la )?barra degli indirizzi$/, 'address_bar', ''],
    [/^(apri una )?nuova finestra$/, 'new_window', ''],
    [/^(trova|cerca) (nella|in questa) pagina$/, 'find', '']
  ];

  function parseOne(text) {
    const t = strip(text);
    if (!t) return null;
    let m;

    // ── risultati di una ricerca appena fatta ──
    if ((m = t.match(/^(?:apri|aprimi|mostrami|fammi vedere) (?:il |la |l')?(primo|prima|secondo|seconda|terzo|terza|quarto|quarta|quinto|quinta|sesto|sesta|ultimo|ultima)(?: file| risultato| documento| cartella)?$/)) && lastResults.length) {
      const i = /^ultim/.test(m[1]) ? lastResults.length - 1 : ORDINALS[m[1]];
      const hit = lastResults[i];
      if (hit) return { steps: [step('open_target', { target: hit.path }, hit.name)], say: 'Apro ' + hit.name + '.' };
    }
    if ((m = t.match(/^(?:mostra|apri) (?:la cartella del|dove si trova il) (primo|secondo|terzo|ultimo)(?: file| risultato)?$/)) && lastResults.length) {
      const hit = lastResults[/^ultim/.test(m[1]) ? lastResults.length - 1 : ORDINALS[m[1]]];
      if (hit) return { steps: [step('reveal', { path: hit.path }, hit.name)], say: 'Ecco la cartella.' };
    }

    // ── ora, data, batteria ──
    if (/^(che ore sono|che ora è|che ora e|dimmi l'ora|sai che ore sono|mi dici l'ora)$/.test(t)) {
      return { steps: [local(() => { const d = new Date(); return { ok: true, say: 'Sono le ' + d.getHours() + ':' + String(d.getMinutes()).padStart(2, '0') + '.' }; }, 'Ora')] };
    }
    if (/^(che giorno è|che giorno e|che giorno è oggi|che data è|che data è oggi|quanti ne abbiamo( oggi)?)$/.test(t)) {
      return { steps: [local(() => ({ ok: true, say: 'Oggi è ' + new Date().toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) + '.' }), 'Data')] };
    }
    if (/^(quanta batteria (ho|c'è|resta|rimane)|(com'è|come sta|livello( della)?) (la )?batteria|batteria)$/.test(t)) {
      return { steps: [local(async () => {
        if (!navigator.getBattery) return { ok: false, error: 'Batteria non disponibile.' };
        const b = await navigator.getBattery();
        return { ok: true, say: 'Batteria al ' + Math.round(b.level * 100) + '%' + (b.charging ? ', in carica.' : '.') };
      }, 'Batteria')] };
    }

    // ── volume ──
    // "abbassa il volume al 30", "alza il volume fino al 70": un valore preciso
    if ((m = t.match(new RegExp('^(?:alza|aumenta|abbassa|diminuisci|riduci|porta|metti|imposta|regola)(?: (?:il|l\'))? ?volume (?:a|al|allo|alla|fino a|fino al) ' + NUM + '(?: ?%| per ?cento)?$')))) {
      const v = wordNumber(m[1]);
      if (v != null) return { steps: [step('volume', { op: 'set', value: v }, 'Volume ' + v + '%')] };
    }
    if ((m = t.match(new RegExp('^(?:alza|aumenta|su)(?: (?:il|un po\' il|un po\'))? volume(?: (?:di|del) ' + NUM + '(?: ?%| per ?cento)?)?$'))) || /^(?:alza|aumenta)(?: il)? volume un po'?$|^più forte$|^alza$/.test(t)) {
      return { steps: [step('volume', { op: 'up', value: m && m[1] ? wordNumber(m[1]) : 10 }, 'Volume su')] };
    }
    if ((m = t.match(new RegExp('^(?:abbassa|diminuisci|riduci|giù)(?: (?:il|un po\' il|un po\'))? volume(?: (?:di|del) ' + NUM + '(?: ?%| per ?cento)?)?$'))) || /^(?:abbassa|diminuisci)(?: il)? volume un po'?$|^più piano$|^abbassa$/.test(t)) {
      return { steps: [step('volume', { op: 'down', value: m && m[1] ? wordNumber(m[1]) : 10 }, 'Volume giù')] };
    }
    if ((m = t.match(new RegExp('^(?:metti |imposta |porta )?(?:il )?volume (?:a|al|allo|alla) ' + NUM + '(?: ?%| per ?cento)?$'))) ||
        (m = t.match(new RegExp('^volume ' + NUM + '(?: ?%| per ?cento)?$')))) {
      const v = wordNumber(m[1]);
      if (v != null) return { steps: [step('volume', { op: 'set', value: v }, 'Volume ' + v + '%')] };
    }
    if (/^(muto|silenzia( tutto| il pc| l'audio)?|metti (in )?muto|togli l'audio|disattiva (l'audio|il volume|i suoni del pc)|azzera il volume)$/.test(t)) return { steps: [step('volume', { op: 'mute' }, 'Muto')] };
    if (/^(togli (il )?muto|riattiva (l'audio|il volume)|attiva l'audio|rimetti l'audio)$/.test(t)) return { steps: [step('volume', { op: 'unmute' }, 'Audio')] };
    if (/^(a quanto è il volume|che volume (c'è|ho)|quanto è alto il volume|volume attuale)$/.test(t)) return { steps: [step('volume', { op: 'get' }, 'Volume')] };

    // ── luminosità ──
    if ((m = t.match(new RegExp('^(?:alza|aumenta|abbassa|diminuisci|riduci|porta|metti|imposta|regola)(?: la)? luminosità (?:a|al|allo|alla|fino a|fino al) ' + NUM + '(?: ?%| per ?cento)?$')))) {
      const v = wordNumber(m[1]);
      if (v != null) return { steps: [step('brightness', { op: 'set', value: v }, 'Luminosità ' + v + '%')] };
    }
    if ((m = t.match(new RegExp('^(?:metti |imposta |porta )?(?:la )?luminosità (?:a|al|allo|alla) ' + NUM + '(?: ?%| per ?cento)?$')))) {
      const v = wordNumber(m[1]);
      if (v != null) return { steps: [step('brightness', { op: 'set', value: v }, 'Luminosità ' + v + '%')] };
    }
    if (/^(alza|aumenta)( la)? luminosità|^più luminoso$|^schermo più luminoso$/.test(t)) return { steps: [step('brightness', { op: 'up' }, 'Luminosità su')] };
    if (/^(abbassa|diminuisci|riduci)( la)? luminosità|^meno luminoso$|^schermo più scuro$/.test(t)) return { steps: [step('brightness', { op: 'down' }, 'Luminosità giù')] };

    // ── musica ──
    if (/^((canzone|traccia|brano) (successiva|dopo)|(prossima|prossimo|successiva|successivo) (canzone|traccia|brano|pezzo)?|salta( (la )?(canzone|traccia|questa))?|avanti( con la musica)?|next)$/.test(t)) return { steps: [step('media', { op: 'next' }, 'Successiva')] };
    if (/^((canzone|traccia|brano) (precedente|prima)|(torna alla|metti la) (canzone|traccia) (precedente|di prima)|precedente|indietro di una (canzone|traccia))$/.test(t)) return { steps: [step('media', { op: 'prev' }, 'Precedente')] };
    if (/^(metti in pausa|pausa( la musica| il video| la canzone)?|ferma la musica|stoppa( la musica)?|metti pausa)$/.test(t)) return { steps: [step('media', { op: 'pause' }, 'Pausa')] };
    if (/^(play|metti play|riprendi( la musica| la canzone| il video)?|fai ripartire( la musica)?|fai partire la musica|metti (un po' di |della )?musica|continua la musica)$/.test(t)) return { steps: [step('media', { op: 'play' }, 'Play')] };

    // ── file ──
    if ((m = t.match(/^(?:cerca|trova|trovami|cercami|dov'è|dove è|dove si trova|dove ho messo)(?: il| la| i| le| un| una| mio| mia)? (?:file|documento|documenti|cartella|foto|pdf|presentazione|foglio) (?:chiamat[oaie] |di nome |che si chiama |con nome |su |sul |sulla |del |della )?(.+)$/))) {
      return { steps: [step('search_files', { query: m[1], limit: 10 }, 'Cerco «' + m[1] + '»')], listResults: true };
    }

    // ── cerca sul web / riproduci ──
    if ((m = t.match(/^(?:cerca|trova|googla|guarda)(?: su| in| sul| nel)? (google|internet|web|youtube|wikipedia|amazon|github|google maps|maps|immagini|spotify) (.+)$/))) {
      return { steps: [step('open_target', { target: SEARCH_SITES[m[1]](m[2]) }, 'Cerco su ' + m[1])], say: 'Cerco «' + m[2] + '» su ' + cap(m[1]) + '.' };
    }
    if ((m = t.match(/^(?:cerca|trova) (.+?) (?:su|in|sul|nel) (google|internet|web|youtube|wikipedia|amazon|github|google maps|maps|immagini|spotify)$/))) {
      return { steps: [step('open_target', { target: SEARCH_SITES[m[2]](m[1]) }, 'Cerco su ' + m[2])], say: 'Cerco «' + m[1] + '» su ' + cap(m[2]) + '.' };
    }
    if ((m = t.match(/^(?:metti|riproduci|fai partire|suona|ascolta|voglio ascoltare) (.+?) su (youtube|spotify)$/))) {
      return { steps: [step('open_target', { target: SEARCH_SITES[m[2]](m[1]) }, m[2])], say: 'Ecco «' + m[1] + '» su ' + cap(m[2]) + '.' };
    }
    if ((m = t.match(/^(?:googla|cerca su internet|cerca online|cerca sul web) (.+)$/))) {
      return { steps: [step('open_target', { target: SEARCH_SITES.google(m[1]) }, 'Google')], say: 'Cerco «' + m[1] + '».' };
    }
    if ((m = t.match(/^(?:dove si trova|portami a|indicazioni per|naviga verso) (.+)$/))) {
      return { steps: [step('open_target', { target: SEARCH_SITES.maps(m[1]) }, 'Mappe')], say: 'Ecco ' + m[1] + ' sulla mappa.' };
    }

    // ── schermo ──
    if (/^((fai|fammi|cattura|prendi) (uno |lo |una )?)?(screenshot|schermata)( dello schermo)?$|^cattura (lo )?schermo$|^fotografa lo schermo$/.test(t)) return { steps: [step('screenshot', {}, 'Schermata')] };
    if (/^(ritaglia (lo schermo|una parte dello schermo)?|ritaglio( dello schermo)?|strumento di ritaglio)$/.test(t)) return { steps: [step('snip', {}, 'Ritaglio')] };
    if (/(cosa|che cosa) (c'è|vedi|appare|si vede|mostra)( sul| nello| sullo| in questo)? (mio )?schermo|(guarda|leggi|descrivi|analizza|spiegami|riassumi) (lo |il mio |questo |quello che c'è sullo )?schermo|^cosa sto (guardando|vedendo)|guarda (cosa|che cosa) (c'è|ho) (aperto|sullo schermo)/.test(t)) {
      return { steps: [step('look_screen', { question: clean(text) }, 'Guardo lo schermo')], slow: 'Guardo lo schermo…' };
    }

    // ── sistema ──
    if (/^(blocca|bloccami)( il| lo)? (pc|computer|schermo)$/.test(t)) return { steps: [step('lock', {}, 'Blocco')] };
    if (/^(spegni|arresta|spegnere)( il| il mio)? (pc|computer|portatile)$/.test(t)) return { steps: [step('power', { op: 'shutdown' }, 'Spegnimento')] };
    if (/^(riavvia|riavviare)( il| il mio)? (pc|computer|portatile)$/.test(t)) return { steps: [step('power', { op: 'restart' }, 'Riavvio')] };
    if (/^((metti|manda)( il)? (pc|computer) in (sospensione|stop)|sospendi( il)? (pc|computer)|iberna( il)? (pc|computer))$/.test(t)) return { steps: [step('power', { op: 'sleep' }, 'Sospensione')] };
    if (/^(svuota|svuotare)( il)? cestino$/.test(t)) return { steps: [step('empty_bin', {}, 'Cestino')] };
    if (/^(mostra|mostrami|vai al|vai sul|torna al)( il)? desktop$|^(riduci|minimizza|nascondi) tutt[eo]( le finestre)?$/.test(t)) return { steps: [step('window', { op: 'minimize_all' }, 'Desktop')] };

    // ── finestre ──
    if ((m = t.match(/^(?:riduci a icona|minimizza|riduci|nascondi) (.+)$/))) {
      const w = dropArticle(m[1]);
      return { steps: [step('window', { op: 'minimize', name: /^(questa )?finestra$/.test(w) ? '' : w }, 'Riduco')] };
    }
    if ((m = t.match(/^(?:ingrandisci|massimizza|metti a schermo intero) (.+)$/))) {
      const w = dropArticle(m[1]);
      return { steps: [step('window', { op: 'maximize', name: /^(questa )?finestra$/.test(w) ? '' : w }, 'Ingrandisco')] };
    }
    if ((m = t.match(/^(?:affianca|sposta|metti)(?: (.+?))? a (sinistra|destra)$/))) {
      const w = m[1] ? dropArticle(m[1]) : '';
      return { steps: [step('window', { op: m[2] === 'sinistra' ? 'snap_left' : 'snap_right', name: /^(questa )?finestra$/.test(w) ? '' : w }, 'Affianco')] };
    }

    // ── tasti e scrittura ──
    for (const [rx, shortcut, say] of SHORTCUTS) if (rx.test(t)) return { steps: [step('keys', { shortcut }, shortcut)], say };
    if ((m = t.match(/^premi (.+)$/))) {
      const combo = spokenCombo(m[1]);
      if (combo) return { steps: [step('keys', { combo }, combo)], say: '' };
    }

    // ── dentro la finestra (browser e app): premere, scrivere nei campi, leggere ──
    if ((m = t.match(/^(?:clicca|clicca|click|clic|premi|tocca|schiaccia|seleziona|spunta|attiva la casella)(?: su| sul| sulla| sullo| sui| sulle| il| la| lo| l'| il pulsante| il bottone| il tasto| il link| la voce| la scheda| la casella)*\s+(.+)$/))) {
      const target = m[1].replace(/^(pulsante|bottone|tasto|link|voce|scheda|casella)\s+/, '').replace(/^["«]|["»]$/g, '').trim();
      if (target) return { steps: [step('ui_click', { name: target }, 'Premo ' + target)], say: '' };
    }
    const orig = clean(text).replace(/^(ok|okay|ehi|ei|hey|savia|sabia)[,\s]+/i, '');
    if ((m = orig.match(/^(?:scrivi|digita|inserisci|metti)\s+(.+?)\s+(?:nel|nella|nello|in|sul|sulla)\s+(?:campo|casella|barra|riquadro|spazio|box)(?:\s+(?:di|del|della|dello|per))?\s+(.+)$/i))) {
      return { steps: [step('ui_type', { field: m[2].replace(/[.!?]+$/, ''), text: m[1].replace(/^["«]|["»]$/g, '') }, 'Scrivo')], say: '' };
    }
    if ((m = orig.match(/^(?:scrivi|digita|inserisci)\s+(.+?)\s+(?:nella|nel)\s+(ricerca|barra di ricerca|barra degli indirizzi)$/i))) {
      return { steps: [step('ui_type', { field: /indirizzi/i.test(m[2]) ? 'indirizzo' : 'cerca', text: m[1] }, 'Scrivo')], say: '' };
    }
    if ((m = orig.match(/^(?:digita|detta|scrivi qui|scrivi nella finestra|scrivi:)\s*:?\s*(.+)$/i)) || (m = orig.match(/^scrivi\s+"(.+)"$/i))) {
      return { steps: [step('type', { text: m[1].replace(/^"|"$/g, '') }, 'Scrivo')], say: '' };
    }
    // "scrivi ciao a tutti" scrive; "scrivi una mail a Mario…" la compone l'AI
    if ((m = orig.match(/^scrivi\s+(.+)$/i)) && !/^(una|un|uno|un'|due|tre|delle|dei|degli|la|il|lo|le|i|gli|a|ad|al|alla|ai|per|mi|ti|ci|me|te)\b|^(mail|e-?mail|lettera|messaggio|post|testo|poesia|storia|codice|funzione|programma|script|articolo|riassunto|risposta|bozza)\b/i.test(m[1])) {
      return { steps: [step('type', { text: m[1] }, 'Scrivo')], say: '' };
    }
    if (/^(leggi|leggimi|leggici)( il testo| quello che c'è scritto)?( (in|su|di) )?( ?(la|questa|sta) (pagina|finestra|schermata)| il sito| la mail| l'articolo)?$|^cosa c'è scritto( qui| in questa pagina| sulla pagina)?$/.test(t) && !/^leggi$/.test(t)) {
      return { steps: [step('ui_read', {}, 'Leggo')] };
    }
    if (/^(cosa posso (cliccare|premere|fare qui)|elenca i (pulsanti|comandi|link)|quali (pulsanti|link|campi) ci sono( qui)?|che (pulsanti|link) ci sono( qui)?)$/.test(t)) {
      return { steps: [step('ui_elements', {}, 'Elementi')] };
    }

    // ── timer ──
    if ((m = t.match(new RegExp('^(?:imposta |metti |fai partire |avvia )?(?:un )?(?:timer|conto alla rovescia|countdown)(?: di| da| per)? ' + NUM + ' (secondi|secondo|minuti|minuto|ore|ora)(?: e mezzo)?$'))) ||
        (m = t.match(new RegExp('^(?:avvisami|svegliami|chiamami|ricordamelo) tra ' + NUM + ' (secondi|secondo|minuti|minuto|ore|ora)$')))) {
      const n = wordNumber(m[1]);
      if (n != null) {
        const unit = m[2];
        const ms = n * (/^second/.test(unit) ? 1000 : /^minut/.test(unit) ? 60000 : 3600000) + (/e mezzo$/.test(t) ? (/^minut/.test(unit) ? 30000 : 1800000) : 0);
        return { steps: [local(() => startTimer(ms, n + ' ' + unit), 'Timer')] };
      }
    }

    // ── chiudi ──
    if (/^chiudi (questa |la )?finestra$|^chiudi questo$/.test(t)) return { steps: [step('close_app', { name: 'questa' }, 'Chiudo la finestra')] };
    if ((m = t.match(/^(?:chiudi|chiudimi|chiudere|chiudermi|termina|esci da) (.+)$/))) {
      const target = dropArticle(m[1].replace(/^(l'app(licazione)?|il programma)\s+/, ''));
      if (/^(savia|il programma|l'applicazione|tutto)$/.test(target)) return null; // lo gestisce lo spegnimento di SAVIA
      return { steps: splitTargets(target).map(n => step('close_app', { name: n }, 'Chiudo ' + n)) };
    }

    // ── passa a ──
    if ((m = t.match(/^(?:passa a|passa su|vai su|vai a|torna su|torna a|torna in|porta su|portami su|portami a|mostrami|fammi vedere) (.+)$/))) {
      const target = dropArticle(m[1]);
      if (/^(desktop|il desktop)$/.test(target)) return { steps: [step('window', { op: 'minimize_all' }, 'Desktop')] };
      if (SAVIA_PAGES.some(([rx]) => rx.test(target))) return openPlan(target);
      return { steps: [step('focus_app', { name: target, fallbackUrl: SITES[target] }, target)] };
    }

    // ── apri ──
    if ((m = t.match(/^(?:apri|aprire|aprimi|aprirmi|aprici|apra|avvia|avviare|avviami|avviarmi|lancia|lanciare|lanciami|fai partire|esegui|accendi|mi apri|apriamo) (.+)$/))) {
      const targets = splitTargets(m[1]);
      const plans = targets.map(openPlan);
      if (!plans.length || plans.some(p => !p)) return null;   // un pezzo non è un'app: decide l'AI
      return { steps: [].concat(...plans.map(p => p.steps)), say: plans.length === 1 ? plans[0].say : undefined, openFirst: plans.some(p => p.openFirst) };
    }
    if ((m = t.match(FOLDER_WORDS))) return openPlan(t);
    // "impostazioni bluetooth", "le impostazioni del wifi" anche senza "apri"
    if (/^(le )?impostazioni\b/.test(t)) return openPlan(t.replace(/^le /, ''));

    return null;
  }

  // "spotify e chrome", "word, excel e outlook"
  function splitTargets(text) {
    const parts = String(text).split(/\s*,\s*|\s+(?:e|ed)\s+(?=\S)/).map(s => s.trim()).filter(Boolean);
    // "bianco e nero", "dungeons e dragons": se un pezzo è minuscolo/strano si resta interi
    return parts.length > 1 && parts.every(p => p.length >= 2) ? parts : [text.trim()];
  }

  const cap = (s) => String(s).charAt(0).toUpperCase() + String(s).slice(1);

  // più comandi: "apri spotify e metti play", "chiudi chrome poi blocca il pc"
  function parse(text) {
    const pieces = strip(text).split(/\s*(?:,\s*)?(?:\be poi\b|\bpoi\b|\be dopo\b|\be anche\b|\be\b|\bed\b)\s+/).filter(Boolean);
    if (pieces.length >= 2 && pieces.length <= 4) {
      const plans = pieces.map(parseOne);
      if (plans.every(Boolean)) {
        return { steps: [].concat(...plans.map(p => p.steps)), openFirst: plans.some(p => p.openFirst), listResults: plans.some(p => p.listResults), slow: plans.map(p => p.slow).find(Boolean) };
      }
    }
    return parseOne(text);
  }

  // ── Ultimi file trovati: "apri il secondo" ───────────────────────
  let lastResults = [];
  const ORDINALS = { primo: 0, prima: 0, secondo: 1, seconda: 1, terzo: 2, terza: 2, quarto: 3, quarta: 3, quinto: 4, quinta: 4, sesto: 5, sesta: 5 };

  // ── Timer ────────────────────────────────────────────────────────
  const timers = [];
  function startTimer(ms, label) {
    const id = setTimeout(() => {
      const i = timers.findIndex(t => t.id === id);
      if (i >= 0) timers.splice(i, 1);
      if (typeof window.saviaSfx === 'function') { window.saviaSfx('wake'); setTimeout(() => window.saviaSfx('wake'), 400); }
      const msg = 'Timer di ' + label + ' scaduto.';
      if (typeof sendNotification === 'function') sendNotification(msg, 'info', 10000);
      if (typeof speakText === 'function') speakText('Sir, il timer di ' + label + ' è scaduto.');
      document.dispatchEvent(new CustomEvent('savia-message', { detail: { role: 'savia', text: msg } }));
    }, ms);
    timers.push({ id, label, end: Date.now() + ms });
    const end = new Date(Date.now() + ms);
    return { ok: true, say: 'Timer di ' + label + ' avviato' + (ms >= 120000 ? ', suona alle ' + end.getHours() + ':' + String(end.getMinutes()).padStart(2, '0') : '') + '.' };
  }

  // ── Esecuzione ───────────────────────────────────────────────────
  async function runStep(s) {
    if (s.local) return s.local();
    if (!api.pcRun) return { ok: false, error: 'Controllo del PC non disponibile in questa finestra.' };
    let r = await api.pcRun(Object.assign({ action: s.action }, s.args));
    // nessuna app con quel nome: se è un sito noto si apre il sito
    if (!r.ok && !r.cancelled && s.args.fallbackUrl && (s.action === 'open_app' || s.action === 'focus_app')) {
      r = await api.pcRun({ action: 'open_target', target: s.args.fallbackUrl });
      if (r.ok) r.say = 'Apro ' + cap(s.args.name) + '.';
    }
    return r;
  }

  async function run(text, opts) {
    opts = opts || {};
    const plan = parse(text);
    if (!plan) return { handled: false };
    const t0 = performance.now();
    if (plan.slow && typeof opts.onProgress === 'function') opts.onProgress(plan.slow);

    const says = [];
    const errors = [];
    let results = null;
    let ok = true;
    let cancelled = false;
    for (const s of plan.steps) {
      let r;
      try { r = await runStep(s); } catch (e) { r = { ok: false, error: e.message }; }
      document.dispatchEvent(new CustomEvent('savia-action', { detail: { label: s.label, action: s.action || 'local', ok: !!r.ok, ms: r.ms, error: r.error } }));
      if (r.cancelled) { cancelled = true; ok = false; break; }
      if (!r.ok) { ok = false; errors.push(r.error || 'Non ci sono riuscita.'); continue; }
      if (r.data && r.data.results) results = r.data.results;
      if (r.say) says.push(r.say);
    }

    // "apri il file X": si apre il primo risultato
    if (plan.openFirst && results && results.length) {
      const first = results[0];
      const r = await api.pcRun({ action: 'open_target', target: first.path });
      says.length = 0;
      says.push(r.ok ? 'Apro ' + first.name + '.' : (r.error || 'Non riesco ad aprirlo.'));
      if (results.length > 1) results = results.slice(0, 6);
      else results = null;
    } else if (plan.openFirst && results && !results.length) {
      ok = false;
    }

    if (results && results.length) lastResults = results;
    let say = plan.say !== undefined && ok && !errors.length ? plan.say : says.join(' ');
    if (errors.length) say = (say ? say + ' ' : '') + errors.join(' ');
    if (cancelled) say = 'Annullato.';
    const informative = plan.steps.some(s => (s.local && /^(Ora|Data|Batteria)$/.test(s.label)) || s.action === 'look_screen' || s.action === 'ui_read' || s.action === 'ui_elements' ||
      ((s.action === 'volume' || s.action === 'brightness') && s.args.op === 'get') || s.action === 'search_files');
    return { handled: true, ok, cancelled, informative, say: say || (ok ? 'Fatto.' : ''), results: plan.listResults || plan.openFirst ? results : null, ms: Math.round(performance.now() - t0) };
  }

  window.SaviaIntents = {
    parse, run, wordNumber, spokenCombo,
    examples: [
      'apri Spotify', 'chiudi Chrome', 'passa a Visual Studio Code', 'volume al 30', 'abbassa il volume',
      'metti in pausa', 'canzone successiva', 'cerca il file preventivo', 'apri la cartella download',
      'cerca su YouTube musica lofi', 'fai uno screenshot', 'cosa c\'è sullo schermo', 'timer 10 minuti',
      'blocca il PC', 'mostra il desktop', 'impostazioni del Wi-Fi', 'luminosità al 60', 'scrivi ciao a tutti',
      'clicca su Accedi', 'scrivi mario@gmail.com nel campo email', 'leggi la pagina', 'scorri giù', 'torna indietro'
    ],
    timers: () => timers.map(t => ({ label: t.label, end: t.end }))
  };
})();

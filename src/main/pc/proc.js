'use strict';

// Avvio di programmi per i motori macOS e Linux.

const { spawn, spawnSync } = require('child_process');
const os = require('os');

// esegue e raccoglie l'uscita; non lancia mai eccezioni
function run(file, args, opts) {
  opts = opts || {};
  return new Promise((resolve) => {
    let p;
    try {
      p = spawn(file, args || [], { cwd: opts.cwd || os.homedir(), env: opts.env || process.env });
    } catch (e) {
      resolve({ code: -1, out: '', err: e.message });
      return;
    }
    let out = '', err = '';
    p.stdout.setEncoding('utf8'); p.stderr.setEncoding('utf8');
    p.stdout.on('data', d => { if (out.length < 200000) out += d; });
    p.stderr.on('data', d => { if (err.length < 20000) err += d; });
    const timer = setTimeout(() => { try { p.kill(); } catch (e) { /* ignore */ } }, opts.timeout || 15000);
    p.on('close', (code) => { clearTimeout(timer); resolve({ code: code == null ? -1 : code, out: out.trim(), err: err.trim() }); });
    p.on('error', (e) => { clearTimeout(timer); resolve({ code: -1, out: '', err: e.message }); });
    if (opts.input != null) { try { p.stdin.end(opts.input); } catch (e) { /* ignore */ } }
    else { try { p.stdin.end(); } catch (e) { /* ignore */ } }
  });
}

// come run(), ma un'uscita diversa da 0 diventa un errore leggibile
async function must(file, args, opts) {
  const r = await run(file, args, opts);
  if (r.code !== 0) throw new Error(r.err || r.out || `${file} non è riuscito`);
  return r.out;
}

function detached(file, args) {
  const p = spawn(file, args || [], { detached: true, stdio: 'ignore' });
  p.on('error', () => { /* il chiamante lo verifica con has() */ });
  p.unref();
}

const hasCache = new Map();
// il programma è installato?
function has(cmd) {
  if (hasCache.has(cmd)) return hasCache.get(cmd);
  let found = false;
  try { found = spawnSync('sh', ['-c', 'command -v ' + JSON.stringify(cmd)], { encoding: 'utf8', timeout: 3000 }).status === 0; } catch (e) { found = false; }
  hasCache.set(cmd, found);
  return found;
}

function firstAvailable(list) {
  return list.find(has) || null;
}

module.exports = { run, must, detached, has, firstAvailable };

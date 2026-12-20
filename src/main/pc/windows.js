'use strict';

// ============================================================
// Motore Windows: un PowerShell sempre acceso con funzioni native
// (volume, finestre, tasti, testo) compilate una volta sola, più una
// seconda shell residente per i comandi scritti dall'AI.
// ============================================================

const path = require('path');
const os = require('os');
const { spawn } = require('child_process');
const { app, shell } = require('electron');
const { parseKeys } = require('./text');

const NATIVE_CS = String.raw`
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;

[Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ISvEndpointVolume {
  int RegisterControlChangeNotify(IntPtr p);
  int UnregisterControlChangeNotify(IntPtr p);
  int GetChannelCount(out int c);
  int SetMasterVolumeLevel(float f, ref Guid g);
  int SetMasterVolumeLevelScalar(float f, ref Guid g);
  int GetMasterVolumeLevel(out float f);
  int GetMasterVolumeLevelScalar(out float f);
  int SetChannelVolumeLevel(uint c, float f, ref Guid g);
  int SetChannelVolumeLevelScalar(uint c, float f, ref Guid g);
  int GetChannelVolumeLevel(uint c, out float f);
  int GetChannelVolumeLevelScalar(uint c, out float f);
  int SetMute(bool m, ref Guid g);
  int GetMute(out bool m);
}
[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ISvDevice { int Activate(ref Guid iid, int ctx, IntPtr p, out ISvEndpointVolume v); }
[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ISvEnumerator { int NotImpl1(); int GetDefaultAudioEndpoint(int flow, int role, out ISvDevice dev); }
[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class SvMMDeviceEnumerator {}

public static class SaviaNative {
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern int GetWindowTextLength(IntPtr h);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr h);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint cmd);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int idx);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll")] static extern uint SendInput(uint n, INPUT[] inputs, int size);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int attr, out int value, int size);
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr l);

  [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public InputUnion U; }
  [StructLayout(LayoutKind.Explicit)] struct InputUnion { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
  [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public UIntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public UIntPtr dwExtraInfo; }

  static string Title(IntPtr h) {
    int n = GetWindowTextLength(h);
    if (n <= 0) return "";
    var sb = new StringBuilder(n + 1);
    GetWindowText(h, sb, sb.Capacity);
    return sb.ToString().Replace("\t", " ").Replace("\n", " ");
  }

  public static string Foreground() {
    IntPtr h = GetForegroundWindow();
    uint pid; GetWindowThreadProcessId(h, out pid);
    return h.ToInt64() + "\t" + pid + "\t" + Title(h);
  }

  public static string ListWindows() {
    var sb = new StringBuilder();
    EnumWindows(delegate (IntPtr h, IntPtr l) {
      if (!IsWindowVisible(h)) return true;
      if (GetWindow(h, 4) != IntPtr.Zero) return true;              // ha un proprietario
      if ((GetWindowLong(h, -20) & 0x80) != 0) return true;          // finestra strumento
      int cloaked = 0;
      if (DwmGetWindowAttribute(h, 14, out cloaked, 4) == 0 && cloaked != 0) return true;   // nascosta (app sospese)
      string t = Title(h);
      if (t.Length == 0) return true;
      uint pid; GetWindowThreadProcessId(h, out pid);
      sb.Append(h.ToInt64()).Append('\t').Append(pid).Append('\t').Append(IsIconic(h) ? 1 : 0).Append('\t').Append(t).Append('\n');
      return true;
    }, IntPtr.Zero);
    return sb.ToString();
  }

  public static bool Focus(long hwnd) {
    IntPtr h = new IntPtr(hwnd);
    if (IsIconic(h)) ShowWindow(h, 9);
    keybd_event(0x12, 0, 0, UIntPtr.Zero);          // ALT: sblocca il cambio di primo piano
    bool ok = SetForegroundWindow(h);
    keybd_event(0x12, 0, 2, UIntPtr.Zero);
    BringWindowToTop(h);
    return ok;
  }

  public static void Show(long hwnd, int cmd) { ShowWindow(new IntPtr(hwnd), cmd); }
  public static bool Maximized(long hwnd) { return IsZoomed(new IntPtr(hwnd)); }
  public static void Close(long hwnd) { PostMessage(new IntPtr(hwnd), 0x0010, IntPtr.Zero, IntPtr.Zero); }

  public static void Combo(int[] vks) {
    foreach (int vk in vks) keybd_event((byte)vk, 0, IsExt(vk) ? 1u : 0u, UIntPtr.Zero);
    for (int i = vks.Length - 1; i >= 0; i--) keybd_event((byte)vks[i], 0, (IsExt(vks[i]) ? 1u : 0u) | 2u, UIntPtr.Zero);
  }
  static bool IsExt(int vk) { return (vk >= 0x21 && vk <= 0x2E) || vk == 0x5B || vk == 0x5C; }

  public static void TypeText(string text) {
    var list = new List<INPUT>();
    foreach (char c in text) {
      if (c == '\r') continue;
      if (c == '\n') { list.Add(Key(0x0D, 0, 0)); list.Add(Key(0x0D, 0, 2)); continue; }
      list.Add(Key(0, (ushort)c, 4)); list.Add(Key(0, (ushort)c, 4 | 2));
    }
    if (list.Count > 0) SendInput((uint)list.Count, list.ToArray(), Marshal.SizeOf(typeof(INPUT)));
  }
  static INPUT Key(ushort vk, ushort ch, uint flags) {
    var i = new INPUT(); i.type = 1;
    i.U.ki = new KEYBDINPUT { wVk = vk, wScan = ch, dwFlags = flags };
    return i;
  }

  static ISvEndpointVolume Endpoint() {
    var en = (ISvEnumerator)(new SvMMDeviceEnumerator());
    ISvDevice dev; en.GetDefaultAudioEndpoint(0, 1, out dev);
    Guid g = typeof(ISvEndpointVolume).GUID;
    ISvEndpointVolume v; dev.Activate(ref g, 23, IntPtr.Zero, out v);
    return v;
  }
  public static string Volume() {
    float f; bool m; var v = Endpoint();
    v.GetMasterVolumeLevelScalar(out f); v.GetMute(out m);
    return ((int)Math.Round(f * 100)) + "|" + (m ? 1 : 0);
  }
  public static void SetVolume(int level) {
    Guid g = Guid.Empty; var v = Endpoint();
    v.SetMasterVolumeLevelScalar(Math.Max(0, Math.Min(100, level)) / 100f, ref g);
    if (level > 0) v.SetMute(false, ref g);
  }
  public static void SetMute(bool m) { Guid g = Guid.Empty; Endpoint().SetMute(m, ref g); }
}
`;

// ── PowerShell residente ─────────────────────────────────────────────
class PsHost {
  constructor(opts) {
    this.native = !opts || opts.native !== false;
    this.proc = null;
    this.queue = [];
    this.current = null;
    this.buffer = '';
    this.seq = 0;
    this.ready = null;
  }

  start() {
    if (this.proc) return this.ready;
    const proc = spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', '-'], {
      windowsHide: true, stdio: ['pipe', 'pipe', 'pipe']
    });
    this.proc = proc;
    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', (d) => this.onData(d));
    proc.stderr.on('data', () => { /* gli errori arrivano già come ERR: */ });
    proc.on('exit', () => {
      if (this.proc !== proc) return;
      this.proc = null;
      this.ready = null;
      if (this.current) { this.current.reject(new Error('PowerShell terminato')); this.current = null; }
      if (this.queue.length) this.start();
    });
    proc.stdin.on('error', () => { /* processo chiuso */ });
    const boot = this.native ? "$global:__cs = @'\n" + NATIVE_CS + "\n'@\n" + [
      '[Console]::OutputEncoding = [Text.Encoding]::UTF8',
      '$global:ProgressPreference = "SilentlyContinue"',
      '$global:ErrorActionPreference = "Stop"',
      'Add-Type -AssemblyName System.Windows.Forms',
      'if (-not ("SaviaNative" -as [type])) { Add-Type -TypeDefinition $__cs -Language CSharp }'
    ].join('\n') : [
      // shell per i comandi dell'AI: gli errori si leggono nell'output, non interrompono
      '[Console]::OutputEncoding = [Text.Encoding]::UTF8',
      '$global:ProgressPreference = "SilentlyContinue"',
      '$global:ErrorActionPreference = "Continue"',
      'Set-Location $env:USERPROFILE'
    ].join('\n');
    this.ready = this.exec(boot, 30000)
      .then(() => true)
      .catch((e) => { console.error('[pc] PowerShell non pronto:', e.message); return false; });
    return this.ready;
  }

  onData(chunk) {
    this.buffer += chunk;
    if (!this.current) return;
    const marker = '<<SAVIA-END-' + this.current.id + '>>';
    const idx = this.buffer.indexOf(marker);
    if (idx < 0) return;
    const out = this.buffer.slice(0, idx);
    this.buffer = this.buffer.slice(idx + marker.length).replace(/^\r?\n/, '');
    const job = this.current;
    this.current = null;
    clearTimeout(job.timer);
    const text = out.replace(/\r/g, '').trim();
    if (text.startsWith('ERR:')) job.reject(new Error(text.slice(4).trim()));
    else job.resolve(text);
    this.pump();
  }

  exec(script, timeoutMs) {
    return new Promise((resolve, reject) => {
      this.queue.push({ script, timeoutMs: timeoutMs || 15000, resolve, reject });
      if (!this.proc) this.start();
      this.pump();
    });
  }

  // run() aspetta che le funzioni native siano pronte; exec() no (serve all'avvio)
  async run(script, timeoutMs) {
    if (!this.proc) this.start();
    await this.ready;
    return this.exec(script, timeoutMs);
  }

  pump() {
    if (this.current || !this.queue.length || !this.proc) return;
    const job = this.queue.shift();
    job.id = ++this.seq;
    this.current = job;
    this.buffer = '';
    const b64 = Buffer.from(job.script, 'utf8').toString('base64');
    const line = `$__sb=[ScriptBlock]::Create([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64}')));` +
      `try { & $__sb | Out-String -Width 4096 } catch { 'ERR:' + $_.Exception.Message };'<<SAVIA-END-${job.id}>>'\n`;
    job.timer = setTimeout(() => {
      if (this.current !== job) return;
      this.current = null;
      job.reject(new Error('tempo scaduto'));
      // un comando bloccato blocca tutti: si riparte da capo
      const p = this.proc; this.proc = null; this.ready = null;
      try { p.kill(); } catch (e) { /* ignore */ }
      if (this.queue.length) this.start();
    }, job.timeoutMs);
    try { this.proc.stdin.write(line); } catch (e) { /* gestito da exit */ }
  }

  stop() {
    const p = this.proc; this.proc = null; this.ready = null;
    if (p) { try { p.stdin.end('exit\n'); } catch (e) { /* ignore */ } setTimeout(() => { try { p.kill(); } catch (e) { /* ignore */ } }, 500); }
  }
}

const ps = new PsHost();
const shellHost = new PsHost({ native: false });
const psq = (s) => "'" + String(s).replace(/'/g, "''") + "'";
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// ── Tasti: forma canonica → codici virtuali di Windows ───────────────
const VK = {
  ctrl: 0x11, shift: 0x10, alt: 0x12, meta: 0x5B, enter: 0x0D, esc: 0x1B, tab: 0x09, space: 0x20,
  backspace: 0x08, delete: 0x2E, insert: 0x2D, home: 0x24, end: 0x23, pageup: 0x21, pagedown: 0x22,
  up: 0x26, down: 0x28, left: 0x25, right: 0x27, printscreen: 0x2C, plus: 0xBB, minus: 0xBD
};

function toVk(keys) {
  return keys.map(k => VK[k] != null ? VK[k] : /^f\d+$/.test(k) ? 0x6F + Number(k.slice(1)) : k.toUpperCase().charCodeAt(0));
}

function pressVk(vks) {
  return ps.run(`[SaviaNative]::Combo([int[]]@(${vks.join(',')}))`, 3000);
}

const MEDIA_VK = { playpause: 0xB3, play: 0xB3, pause: 0xB3, next: 0xB0, prev: 0xB1, stop: 0xB2 };

const SETTINGS = {
  wifi: 'network-wifi', bluetooth: 'bluetooth', sound: 'sound', microphone: 'privacy-microphone', camera: 'privacy-webcam',
  display: 'display', notifications: 'notifications', updates: 'windowsupdate', battery: 'batterysaver', power: 'powersleep',
  printers: 'printers', startup: 'startupapps', apps: 'appsfeatures', privacy: 'privacy', account: 'yourinfo',
  wallpaper: 'personalization-background', theme: 'colors', mouse: 'mousetouchpad', keyboard: 'typing', language: 'regionlanguage',
  datetime: 'dateandtime', storage: 'storagesense', vpn: 'network-vpn', hotspot: 'network-mobilehotspot',
  airplane: 'network-airplanemode', network: 'network-status', accessibility: 'easeofaccess'
};

function spawnDetached(file, args) {
  spawn(file, args || [], { detached: true, stdio: 'ignore' }).unref();
}

function runShellProcess(command, cwd, timeoutMs) {
  return new Promise((resolve) => {
    const p = spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command',
      '[Console]::OutputEncoding=[Text.Encoding]::UTF8; ' + command], { cwd: cwd || os.homedir(), windowsHide: true });
    let out = '', err = '';
    p.stdout.setEncoding('utf8'); p.stderr.setEncoding('utf8');
    p.stdout.on('data', d => { if (out.length < 60000) out += d; });
    p.stderr.on('data', d => { if (err.length < 20000) err += d; });
    const timer = setTimeout(() => { try { p.kill(); } catch (e) { /* ignore */ } }, timeoutMs || 30000);
    p.on('close', (code) => { clearTimeout(timer); resolve({ code, out: out.trim(), err: err.trim() }); });
    p.on('error', (e) => { clearTimeout(timer); resolve({ code: -1, out: '', err: e.message }); });
  });
}

const backend = {
  name: 'windows',
  label: 'Windows',
  shellName: 'PowerShell',
  trackInterval: 1200,

  start() {
    ps.start();
    setTimeout(() => shellHost.start(), 3000);
    return ps.ready;
  },
  stop() { ps.stop(); shellHost.stop(); },

  async listApps() {
    const out = await ps.run('Get-StartApps | ForEach-Object { $_.Name + [char]9 + $_.AppID }', 20000);
    return out.split('\n').map(l => l.split('\t')).filter(p => p.length === 2 && p[0].trim())
      .map(([name, id]) => ({ name: name.trim(), id: id.trim() }))
      // disinstallazioni, guide e siti web non sono applicazioni da aprire a voce
      .filter(a => !/^(uninstall|disinstalla)|\b(uninstall|disinstalla)\b|readme|leggimi|documentation|help$|guida/i.test(a.name) && !/^https?:/i.test(a.id));
  },

  builtins: {
    __explorer: { name: 'Esplora file', launch: { type: 'exe', file: 'explorer.exe' } },
    __taskmgr: { name: 'Gestione attività', launch: { type: 'exe', file: 'taskmgr.exe' } },
    __control: { name: 'Pannello di controllo', launch: { type: 'exe', file: 'control.exe' } },
    __settings: { name: 'Impostazioni', launch: { type: 'uri', uri: 'ms-settings:' } },
    __cmd: { name: 'Prompt dei comandi', launch: { type: 'exe', file: 'cmd.exe' } },
    __browser: { name: 'Browser', launch: { type: 'uri', uri: 'https://www.google.com' } }
  },

  async launch(l) {
    if (l.type === 'uri') return shell.openExternal(l.uri);
    if (l.type === 'exe') return spawnDetached(l.file, l.args);
    // ogni voce del menu Start (anche le app dello Store) si apre dal suo AppID
    spawnDetached('explorer.exe', ['shell:AppsFolder\\' + l.id]);
  },

  async foreground() {
    const out = await ps.run('[SaviaNative]::Foreground()', 4000);
    const [hwnd, pid, ...title] = out.split('\t');
    return { id: Number(hwnd), pid: Number(pid), title: title.join('\t').trim() };
  },

  async windows() {
    const out = await ps.run(`
$w = [SaviaNative]::ListWindows()
$names = @{}
Get-Process | Where-Object { $_.MainWindowHandle -ne 0 } | ForEach-Object { $names[[int]$_.Id] = $_.ProcessName }
foreach ($line in $w -split "\`n") {
  if (-not $line) { continue }
  $p = $line -split "\`t", 4
  $n = $names[[int]$p[1]]
  if (-not $n) { try { $n = (Get-Process -Id $p[1]).ProcessName } catch { $n = '' } }
  $p[0] + "\`t" + $p[1] + "\`t" + $p[2] + "\`t" + $n + "\`t" + $p[3]
}`, 6000);
    return out.split('\n').map(l => l.split('\t')).filter(p => p.length >= 5).map(p => ({
      id: Number(p[0]), pid: Number(p[1]), minimized: p[2] === '1', process: p[3], title: p.slice(4).join('\t').trim()
    })).filter(w => w.title !== 'Program Manager' && !/^(TextInputHost|ShellExperienceHost|SearchHost|StartMenuExperienceHost)$/i.test(w.process));
  },

  // le app dello Store vivono tutte in ApplicationFrameHost: si chiude solo la finestra trovata
  isHosted(w) { return /^ApplicationFrameHost$/i.test(w.process); },
  displayName(w) { return this.isHosted(w) ? w.title : null; },

  focus(w) { return ps.run(`[SaviaNative]::Focus(${w.id})`, 3000); },
  close(w) { return ps.run(`[SaviaNative]::Close(${w.id})`, 3000); },
  async closeApp(w, all) {
    const targets = this.isHosted(w) ? [w] : all.filter(x => x.process === w.process);
    for (const t of targets) await this.close(t).catch(() => {});
    return targets.length;
  },
  async windowOp(w, op) {
    if (op === 'snap_left' || op === 'snap_right') {
      await this.focus(w);
      await sleep(120);
      return pressVk([0x5B, op === 'snap_left' ? 0x25 : 0x27]);
    }
    const cmd = { minimize: 6, maximize: 3, restore: 9 }[op];
    if (cmd == null) throw new Error('Operazione sulla finestra non valida.');
    return ps.run(`[SaviaNative]::Show(${w.id}, ${cmd})`, 3000);
  },
  minimizeAll() { return pressVk([0x5B, 0x44]); },

  async keys(combo) {
    const keys = parseKeys(combo);
    if (!keys) throw new Error('Combinazione di tasti non riconosciuta: ' + combo);
    return pressVk(toVk(keys));
  },
  typeText(text) { return ps.run(`[SaviaNative]::TypeText(${psq(text)})`, 15000); },

  async volumeGet() {
    const [v, m] = (await ps.run('[SaviaNative]::Volume()', 3000)).split('|');
    return { value: Number(v), muted: m === '1' };
  },
  volumeSet(n) { return ps.run(`[SaviaNative]::SetVolume(${n})`, 3000); },
  mute(on) { return ps.run(`[SaviaNative]::SetMute($${!!on})`, 3000); },

  async brightnessGet() {
    return Number(await ps.run('(Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightness | Select-Object -First 1).CurrentBrightness', 5000));
  },
  async brightnessSet(n) {
    try {
      await ps.run(`Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightnessMethods | Invoke-CimMethod -MethodName WmiSetBrightness -Arguments @{ Timeout = 1; Brightness = [byte]${n} } | Out-Null`, 5000);
    } catch (e) {
      throw new Error('Questo schermo non permette di cambiare la luminosità da qui.');
    }
  },

  media(op) {
    const vk = MEDIA_VK[op];
    if (!vk) throw new Error('Comando musicale non valido.');
    return pressVk([vk]);
  },

  lock() { spawnDetached('rundll32.exe', ['user32.dll,LockWorkStation']); },
  power(op) {
    if (op === 'shutdown') spawnDetached('shutdown.exe', ['/s', '/t', '5']);
    if (op === 'restart') spawnDetached('shutdown.exe', ['/r', '/t', '5']);
    if (op === 'logoff') spawnDetached('shutdown.exe', ['/l']);
    if (op === 'sleep') ps.run('Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Application]::SetSuspendState("Suspend", $false, $false)', 5000).catch(() => {});
  },
  emptyBin() { return ps.run('Clear-RecycleBin -Force -ErrorAction SilentlyContinue', 30000).catch(() => {}); },

  // indice di Windows: prima per parole (decine di ms), poi per pezzi di nome
  async searchFiles(words, limit) {
    const contains = words.map(w => '""' + w.replace(/'/g, "''") + '*""').join(' AND ');
    const like = words.map(w => "System.FileName LIKE '%" + w.replace(/'/g, "''") + "%'").join(' AND ');
    const scope = os.homedir().replace(/\\/g, '/');
    const sql = (where) => `SELECT TOP 60 System.ItemUrl FROM SYSTEMINDEX WHERE ${where} AND SCOPE='file:${scope}' ORDER BY System.DateModified DESC`;
    const out = await ps.run(`
if (-not $global:__saviaSearch) {
  $global:__saviaSearch = New-Object -ComObject ADODB.Connection
  $global:__saviaSearch.Open("Provider=Search.CollatorDSO;Extended Properties='Application=Windows';")
}
function __q($sql) { $rs = $global:__saviaSearch.Execute($sql); $r = @(); while (-not $rs.EOF) { $r += $rs.Fields.Item(0).Value; $rs.MoveNext() }; $rs.Close(); $r }
$r = __q ${psq(sql("CONTAINS(System.FileName, '" + contains + "')"))}
if ($r.Count -eq 0) { $r = __q ${psq(sql(like))} }
$r`, 6000);
    return out.split('\n').map(s => s.trim()).filter(Boolean)
      .map(u => decodeURIComponent(u.replace(/^file:/i, '')).replace(/\//g, '\\'));
  },

  // shell residente (niente avvio di PowerShell a ogni comando); cwd esplicita → processo a parte
  async shell(command, cwd, timeoutMs) {
    if (cwd) return runShellProcess(command, cwd, timeoutMs);
    try {
      const out = await shellHost.run('$global:LASTEXITCODE = 0\n& {\n' + command + '\n} 2>&1 | Out-String -Width 200\nif ($LASTEXITCODE -ne 0) { "<<EXIT:" + $LASTEXITCODE + ">>" }', timeoutMs || 60000);
      const exit = out.match(/<<EXIT:(-?\d+)>>\s*$/);
      return { code: exit ? Number(exit[1]) : 0, out: out.replace(/<<EXIT:-?\d+>>\s*$/, '').trim(), err: '' };
    } catch (e) {
      return { code: 1, out: '', err: e.message };
    }
  },

  snip() { return shell.openExternal('ms-screenclip:'); },
  settings(page) { return shell.openExternal('ms-settings:' + (SETTINGS[page] || '')); },

  // prima di tasti e testo: la finestra giusta torna in primo piano
  async focusExternal(lastExternal, isOurs) {
    const fg = await this.foreground().catch(() => null);
    if (fg && !isOurs(fg.pid)) return fg;
    if (!lastExternal) return null;
    await this.focus(lastExternal).catch(() => {});
    await sleep(140);
    return lastExternal;
  },

  _ps: ps
};

module.exports = backend;

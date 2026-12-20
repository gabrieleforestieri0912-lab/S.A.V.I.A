'use strict';

// Comandi di shell scritti dall'AI: quali partono subito e quali chiedono conferma.
// Regola: si esegue senza chiedere solo ciò che è riconosciuto come lettura;
// tutto il resto (o ciò che non si riconosce) passa dalla conferma.

const VERSION_QUERY = /^\s*[\w.-]+(\.exe)?\s+(--version|-v|-V|version|--help|-h|\/\?)\s*$/i;

// ── Windows (PowerShell / cmd) ───────────────────────────────────────
const WIN_DANGEROUS = /(^|[;|&(]\s*)format(\.com)?\s+[a-z]:|\b(remove-item|rm|rmdir|rd|del|erase|format-volume|clear-disk|initialize-disk|diskpart|bcdedit|shutdown|restart-computer|stop-computer|stop-process|kill|taskkill|reg(\.exe)?\s+(add|delete|import)|set-itemproperty|new-itemproperty|remove-itemproperty|set-executionpolicy|net\s+(user|localgroup|stop|share)|sc(\.exe)?\s+(delete|config|stop)|stop-service|set-service|cipher|takeown|icacls|attrib|move-item|mv|rename-item|ren|clear-content|set-content|out-file|invoke-expression|iex|invoke-webrequest|iwr|curl|wget|start-bitstransfer|winget\s+(install|uninstall|upgrade)|choco|pip\s+(install|uninstall)|npm\s+(i|install|uninstall|rm)|disable-|enable-|uninstall-|install-|clear-recyclebin|vssadmin|wevtutil\s+cl)\b|>|\|\s*(sh|bash|cmd|powershell)/i;

const WIN_SAFE_COMMANDS = new Set([
  'dir', 'ls', 'gci', 'cat', 'type', 'gc', 'echo', 'write-output', 'write-host', 'where', 'where.exe', 'whoami', 'hostname', 'ipconfig',
  'ping', 'tracert', 'nslookup', 'systeminfo', 'tasklist', 'ver', 'date', 'pwd', 'cd', 'sl', 'set-location', 'netstat', 'getmac', 'arp',
  'select', 'sort', 'measure', 'group', 'ft', 'fl', 'fw', 'ogv', '%', '?', 'foreach', 'foreach-object', 'where-object', 'tree', 'findstr', 'more', 'wc'
]);
const WIN_SAFE_VERBS = /^(get|select|measure|where|sort|format|test|resolve|compare|group|convertto|convertfrom|join|split|out-string|write-output|write-host|find|search|show|read|import-csv|import-clixml)(-|$)/i;
const WIN_SAFE_SUBCOMMANDS = /^(git\s+(status|log|diff|branch|show|remote|rev-parse|ls-files|config\s+--get)|npm\s+(ls|list|outdated|view|-v|--version)|winget\s+(list|search|show)|wmic\s+\w+\s+get|node\s+-e\s|python\s+-c\s|start\s+(https?:|ms-settings:))/i;
const SAFE_METHODS = /^(tostring|tolower|toupper|trim|trimstart|trimend|split|replace|substring|contains|startswith|endswith|indexof|padleft|padright|gettype|equals|exists|readalltext|readalllines|getfiles|getdirectories|getenvironmentvariable|getfilename|getextension|getdirectoryname|combine|now|today|parse|format|join)$/i;

// "powershell -Command \"…\"" e "cmd /c …": conta il comando interno
function unwrapWin(c) {
  for (let i = 0; i < 3; i++) {
    const m = c.match(/^\s*(?:powershell|pwsh)(?:\.exe)?\s+(?:-(?:NoProfile|NoLogo|NonInteractive|ExecutionPolicy\s+\w+)\s+)*-(?:Command|c)\s+(["']?)([\s\S]*)\1\s*$/i) ||
      c.match(/^\s*cmd(?:\.exe)?\s+\/[cks]\s+(["']?)([\s\S]*)\1\s*$/i);
    if (!m) break;
    c = m[2];
  }
  return c;
}

function winRisk(command) {
  const c = unwrapWin(String(command || ''));
  if (VERSION_QUERY.test(c)) return 'safe';
  if (WIN_DANGEROUS.test(c)) return 'confirm';
  // metodi .NET: solo quelli che leggono o trasformano testo
  for (const m of c.matchAll(/(?:\.|::)\s*([A-Za-z_]\w*)\s*\(/g)) if (!SAFE_METHODS.test(m[1])) return 'confirm';
  // si guarda il primo comando di ogni pezzo (dopo |, ;, (, {, =, &&…)
  const parts = c.split(/\|\||&&|[|;{}()=]|\$\(/).map(p => p.trim()).filter(Boolean);
  if (!parts.length) return 'confirm';
  for (const part of parts) {
    if (WIN_SAFE_SUBCOMMANDS.test(part)) continue;
    // "& programma" e ". script": si esegue qualcosa di arbitrario
    if (/^[&.]\s/.test(part) || /^&/.test(part)) return 'confirm';
    const first = part.split(/\s+/)[0].toLowerCase();
    // variabili, numeri, stringhe, parametri e proprietà (".Count") non sono comandi
    if (/^(\$|-|\d|["'@[]|\.[a-z])/.test(first) || /^(true|false|null)$/.test(first)) continue;
    // un percorso o un file eseguibile come comando
    if (/[\\/]|\.(ps1|bat|cmd|exe|vbs|js|py|msi|com|lnk)$/i.test(first) && !WIN_SAFE_COMMANDS.has(first)) return 'confirm';
    if (WIN_SAFE_COMMANDS.has(first) || WIN_SAFE_VERBS.test(first)) continue;
    return 'confirm';
  }
  return 'safe';
}

// ── macOS e Linux (bash / zsh) ───────────────────────────────────────
const UNIX_DANGEROUS = /(^|[\s;|&(`])(sudo|su|doas|rm|rmdir|mv|cp|ln|chmod|chown|chgrp|dd|mkfs(\.\w+)?|fdisk|parted|wipefs|kill|killall|pkill|shutdown|reboot|halt|poweroff|truncate|shred|srm|crontab|eval|exec|source|nohup|osascript|xargs|tee|curl|wget|scp|rsync|mkdir|touch|open)(\s|$)|\bsystemctl\s+(?!status\b|is-active\b|is-enabled\b|list-units\b|list-unit-files\b)\w|\blaunchctl\s+(?!list\b)\w|\bdefaults\s+(write|delete|import)|\bdiskutil\s+(?!list\b|info\b)\w|\b(apt|apt-get|dnf|yum|zypper|pacman|brew|snap|flatpak|pip3?|npm|yarn|pnpm|gem|cargo)\s+(install|remove|uninstall|purge|upgrade|update|i|add|rm)\b|\bsed\s+(-\w*i|--in-place)|\bfind\b[^|;]*\s-(delete|exec|execdir|ok)\b|>|\|\s*(sh|bash|zsh|python3?|perl|ruby|node)\b/i;

const UNIX_SAFE_COMMANDS = new Set([
  'ls', 'cat', 'head', 'tail', 'grep', 'egrep', 'fgrep', 'rg', 'find', 'wc', 'du', 'df', 'uname', 'whoami', 'hostname', 'id',
  'ps', 'uptime', 'free', 'date', 'cal', 'echo', 'printf', 'pwd', 'cd', 'which', 'whereis', 'type', 'file', 'stat', 'sw_vers',
  'system_profiler', 'mdfind', 'mdls', 'lsblk', 'lscpu', 'lsusb', 'lspci', 'ip', 'ifconfig', 'ping', 'nslookup', 'dig', 'host',
  'sort', 'uniq', 'cut', 'tr', 'column', 'tree', 'env', 'printenv', 'sysctl', 'pmset', 'vm_stat', 'top', 'w', 'who', 'last',
  'basename', 'dirname', 'realpath', 'readlink', 'md5', 'md5sum', 'shasum', 'sha256sum', 'less', 'more', 'nproc', 'locale',
  'xdg-user-dir', 'lsb_release', 'hostnamectl', 'timedatectl', 'nmcli', 'networksetup', 'scutil', 'sensors', 'jq', 'true', 'false'
]);
const UNIX_SAFE_SUBCOMMANDS = /^(git\s+(status|log|diff|branch|show|remote|rev-parse|ls-files|config\s+--get)|npm\s+(ls|list|outdated|view)|pip3?\s+(list|show|freeze)|brew\s+(list|info|search|outdated|config)|apt\s+(list|show|search|policy)|apt-cache\s+\w+|dpkg\s+-(l|L|s)\b|rpm\s+-q|flatpak\s+list|snap\s+list|systemctl\s+(status|is-active|is-enabled|list-units|list-unit-files)|launchctl\s+list|defaults\s+read|diskutil\s+(list|info)|node\s+-e\s|python3?\s+-c\s)/i;

function unixRisk(command) {
  const c = String(command || '');
  if (VERSION_QUERY.test(c)) return 'safe';
  if (UNIX_DANGEROUS.test(c)) return 'confirm';
  const parts = c.split(/\|\||&&|[|;()`]|\$\(/).map(p => p.trim()).filter(Boolean);
  if (!parts.length) return 'confirm';
  for (const raw of parts) {
    // le assegnazioni iniziali (LANG=C comando) non contano
    const part = raw.replace(/^(\w+=\S*\s+)+/, '');
    if (!part || /^\w+=\S*$/.test(part)) continue;
    if (UNIX_SAFE_SUBCOMMANDS.test(part)) continue;
    const first = part.split(/\s+/)[0];
    // percorsi e variabili usati come comando eseguono qualcosa di arbitrario
    if (/^[$~./]/.test(first) || first.includes('/')) return 'confirm';
    if (/^["'-]|^\d+$/.test(first)) continue;
    if (UNIX_SAFE_COMMANDS.has(first)) continue;
    return 'confirm';
  }
  return 'safe';
}

function shellRisk(command, platform) {
  return (platform || process.platform) === 'win32' ? winRisk(command) : unixRisk(command);
}

function isDangerous(command, platform) {
  return (platform || process.platform) === 'win32' ? WIN_DANGEROUS.test(unwrapWin(String(command || ''))) : UNIX_DANGEROUS.test(String(command || ''));
}

module.exports = { shellRisk, isDangerous, winRisk, unixRisk };

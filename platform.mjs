// platform.mjs — OSごとの違いをここに集める（Mac / Windows / Linux）
//
// 2026-12-26: 常駐先を自宅MacからWindowsへ移した。それまでscraper.mjs等に
// 直接書いていた ps・open・~/Library/Logs はWindowsに無い。特に ps が無いと
// 「ロックの持ち主は死んでいる」と必ず判定され、二重起動の防止が効かなくなる。
import { execFileSync } from 'child_process';
import os from 'os';
import path from 'path';

export function logDir({ platform = process.platform, env = process.env, home = os.homedir() } = {}) {
  if (platform === 'win32') {
    return path.win32.join(env.LOCALAPPDATA || path.win32.join(home, 'AppData', 'Local'), 'stock-dashboard', 'logs');
  }
  return path.posix.join(env.HOME || home, 'Library', 'Logs');
}

// 実行中プロセスの「実行ファイル名」と「コマンドライン」を返す。居なければnull。
// 調べること自体に失敗したら例外を投げる（「居ない」と混同しない）。
function describeProcess(pid, platform, run) {
  if (platform === 'win32') {
    const out = run('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-Command',
      `$ErrorActionPreference='Stop'; $p = Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}'; if ($p) { $p.Name + '|' + $p.CommandLine } else { 'none' }`,
    ]).trim();
    if (out === 'none') return null;
    const i = out.indexOf('|');
    if (i < 0) throw new Error(`プロセス情報を読めません: ${out.slice(0, 80)}`);
    return { name: out.slice(0, i), args: out.slice(i + 1) };
  }
  let out;
  try {
    out = run('ps', ['-p', String(pid), '-o', 'comm=,args=']).trim();
  } catch (e) {
    if (e.status === 1) return null; // ps に出てこない＝もう居ない
    throw e;
  }
  if (!out) return null;
  const [name, ...rest] = out.split(/\s+/);
  return { name, args: rest.join(' ') };
}

// pidが「今も動いている node <script>」か。PIDは使い回されるので、生存だけでなく
// 実行ファイルがnodeで、引数にscriptを含むことまで確かめる。
// 調べられなかったときは「動いている」とみなす（ロックを奪って二重起動するより、
// 今回を見送る方が安全なため）。
export function nodeScriptAlive(pid, script, {
  platform = process.platform,
  kill = (p) => process.kill(p, 0),
  run = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf-8', windowsHide: true, timeout: 30000, stdio: ['ignore', 'pipe', 'ignore'] }),
} = {}) {
  if (!Number.isInteger(pid) || pid <= 1) return false;
  try {
    kill(pid);
  } catch (e) {
    if (e.code !== 'EPERM') return false; // EPERM＝居るが他人のもの
  }
  let info;
  try {
    info = describeProcess(pid, platform, run);
  } catch {
    return true;
  }
  if (!info) return false;
  return /(^|[\\/])node(js)?(\.exe)?$/i.test(info.name) && info.args.includes(script);
}

// 既定のアプリでファイルを開くコマンド
export function openCommand(file, platform = process.platform) {
  if (platform === 'win32') return `start "" "${file}"`;
  return `${platform === 'darwin' ? 'open' : 'xdg-open'} ${JSON.stringify(file)}`;
}

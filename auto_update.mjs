#!/usr/bin/env node
// auto_update.mjs — 株データの更新とGitHubへの送信（Windowsのタスクスケジューラから起動）
//
//   node auto_update.mjs --daily      平日7:00。全銘柄を調べ直す
//   node auto_update.mjs --market     場中に10分おき。場外なら何もせず終わる
//   node auto_update.mjs --self-test  取得と送信をせず、動かせる状態かだけ確かめる
//   node auto_update.mjs --status     最後の結果を表示する
//
// sync_and_push.sh（Mac/Actions用）と同じ順番: 構文チェック → テスト → 取得 → 送信。
// どこかで失敗したら送信せずに止まり、理由をログとlast_run.jsonに残す。
//
// 画面に何も出さない（2026-12-26）: Macでは、gitが無くなった状態で5分おきに
// gitを呼び続け、インストールを促す通知が出続けた。ここでは
//   ・場外なら、gitを含む外部コマンドを1つも呼ばずに終わる
//   ・gitやログイン情報が無いときは、入力画面を出さずに失敗として記録する
import { execFileSync, spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { loadHolidays, isMarketHoliday } from './holidays.mjs';
import { logDir, nodeScriptAlive } from './platform.mjs';
import { finishDaily, isRefused, startDaily } from './daily_retry.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const NEWS_REPO = path.join(ROOT, '..', '..', 'jp-news-dashboard'); // scraper.mjsのPOLICY_CATALYST_PATHと同じ場所
const MAX_LOG_BYTES = 5 * 1024 * 1024;

export const isGenerated = (file) => file === 'index.html' || /^[^/]+_cache\.json$/.test(file);

export function isMarketTime(now, holidays) {
  const jst = new Date(now.getTime() + 9 * 3600 * 1000);
  if (isMarketHoliday(jst.toISOString().slice(0, 10), holidays)) return false;
  const mins = jst.getUTCHours() * 60 + jst.getUTCMinutes();
  return mins >= 9 * 60 && mins <= 15 * 60 + 50;
}

export function childEnv(env = process.env) {
  return {
    ...env,
    TZ: 'Asia/Tokyo',           // 日付の判定とテストは日本時間が前提
    GIT_TERMINAL_PROMPT: '0',   // ログインが切れていても入力待ちにしない
    GCM_INTERACTIVE: 'never',   // Windowsのログイン画面も出さない
  };
}

export function createGit(cwd, { env = childEnv() } = {}) {
  const git = (...args) => execFileSync('git', args, {
    cwd, env, encoding: 'utf-8', windowsHide: true, timeout: 10 * 60 * 1000,
    maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'],
  });
  git.cwd = cwd;
  return git;
}

const lines = (s) => s.split('\n').map((x) => x.trim()).filter(Boolean);

// GitHub側の変更を取り込む。こちらの未送信のコミットは、その上に積み直す。
export function syncWithRemote(git) {
  const branch = git('rev-parse', '--abbrev-ref', 'HEAD').trim();
  if (branch !== 'main') throw new Error(`mainブランチではありません(${branch})`);
  git('fetch', 'origin', 'main');
  const dirty = lines(git('diff', '--name-only', 'HEAD'));
  const foreign = dirty.filter((f) => !isGenerated(f));
  if (foreign.length) throw new Error(`自動生成以外のファイルが変更されています: ${foreign.join(', ')}`);
  const incoming = lines(git('diff', '--name-only', 'HEAD...origin/main'));
  if (!incoming.length) return;
  // 同じファイルを両方で変えていると、JSONに競合の印が混ざって壊れる
  const both = dirty.filter((f) => incoming.includes(f));
  if (both.length) throw new Error(`GitHub側と同じファイルが変わっています: ${both.join(', ')}`);
  try {
    git('rebase', '--autostash', 'origin/main');
  } catch (e) {
    try { git('rebase', '--abort'); } catch { /* 始まる前に失敗した */ }
    throw new Error(`GitHub側の変更を取り込めません: ${firstLine(e)}`);
  }
}

// 生成物だけをコミットして送る。送るものが無ければfalse。
export function commitAndPush(git, stamp) {
  const files = fs.readdirSync(git.cwd).filter(isGenerated);
  git('add', '--', ...files);
  if (lines(git('diff', '--staged', '--name-only')).length) {
    git('commit', '-m', `auto-update dashboard ${stamp}`);
  }
  if (!lines(git('rev-list', 'origin/main..HEAD')).length) return false;
  try {
    git('push', 'origin', 'HEAD:main');
  } catch {
    syncWithRemote(git); // 取得中(最長2.5時間)にGitHub側が進んだ場合
    git('push', 'origin', 'HEAD:main');
  }
  return true;
}

function firstLine(e) {
  const text = [e.stderr, e.stdout, e.message].map((x) => String(x ?? '').trim()).find(Boolean) ?? String(e);
  return lines(text).slice(-3).join(' / ').slice(0, 400);
}

const jstStamp = (d = new Date()) => `${new Date(d.getTime() + 9 * 3600 * 1000).toISOString().slice(0, 19).replace('T', ' ')} JST`;

function openLog(dir, name) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, name);
  try {
    if (fs.statSync(file).size > MAX_LOG_BYTES) fs.renameSync(file, `${file}.1`);
  } catch { /* まだ無い */ }
  return {
    file,
    write: (text) => { fs.appendFileSync(file, text); process.stdout.write(text); },
  };
}

// 更新中の印。取得側(scraper.mjs)のロックとは別に、送信まで含めて1本に絞る。
export function acquire(lockFile, alive = (pid) => nodeScriptAlive(pid, 'auto_update.mjs')) {
  for (let i = 0; i < 2; i++) {
    try {
      fs.writeFileSync(lockFile, String(process.pid), { flag: 'wx' });
      return true;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      let owner = NaN;
      try { owner = Number(fs.readFileSync(lockFile, 'utf-8')); } catch { /* 直前に消えた */ }
      if (alive(owner)) return false;
      try { fs.unlinkSync(lockFile); } catch { /* 他が先に消した */ }
    }
  }
  return false;
}

// ほかの更新が動いているか。印は取らない（news_watchdog.mjsが、やり直してよいかを見るのに使う）
export function isUpdating(dir, alive = (pid) => nodeScriptAlive(pid, 'auto_update.mjs')) {
  const lockFile = path.join(dir, 'auto_update.lock');
  return fs.existsSync(lockFile) && alive(Number(fs.readFileSync(lockFile, 'utf-8')));
}

function runNode(args, log) {
  // 出力はそのままログへ流す（終わるまで溜めると、途中で止まった場所が分からない）
  const fd = fs.openSync(log.file, 'a');
  try {
    const r = spawnSync(process.execPath, args, { cwd: ROOT, env: childEnv(), windowsHide: true, stdio: ['ignore', fd, fd] });
    if (r.error) throw r.error;
    if (r.status !== 0) throw new Error(`node ${args[0]} が失敗しました(終了コード ${r.status ?? r.signal})`);
  } finally {
    fs.closeSync(fd);
  }
}

function checkCode(log) {
  for (const f of fs.readdirSync(ROOT).filter((x) => x.endsWith('.mjs'))) runNode(['--check', f], log);
  const tests = fs.readdirSync(path.join(ROOT, 'test')).filter((x) => x.endsWith('.test.mjs')).map((x) => path.join('test', x));
  runNode(['--test', '--test-reporter=dot', ...tests], log);
}

function updateNewsSignals(log) {
  // 政策材料の連携データ。取れなくても株データの更新は続ける
  try {
    if (!fs.existsSync(path.join(NEWS_REPO, '.git'))) { log.write('  ⚠️ jp-news-dashboardが無いため、政策材料は前回のまま\n'); return; }
    createGit(NEWS_REPO)('pull', '--ff-only');
  } catch (e) {
    log.write(`  ⚠️ 政策材料の取り込みに失敗(株データの更新は続けます): ${firstLine(e)}\n`);
  }
}

async function main() {
  const mode = ['--daily', '--market', '--self-test', '--status'].find((m) => process.argv.includes(m));
  const dir = logDir();
  const resultFile = path.join(dir, 'last_run.json');
  if (!mode) { console.error('使い方: node auto_update.mjs --daily | --market | --self-test | --status'); return 2; }
  if (mode === '--status') {
    console.log(fs.existsSync(resultFile) ? fs.readFileSync(resultFile, 'utf-8') : 'まだ一度も更新していません');
    return 0;
  }
  if (mode === '--market') {
    const { dates } = await loadHolidays();
    if (!isMarketTime(new Date(), dates)) return 0; // 場外。gitも呼ばない
  }

  const log = openLog(dir, mode === '--daily' ? 'stealth-daily.log' : 'stealth-dashboard.log');
  const lockFile = path.join(dir, 'auto_update.lock');
  if (!acquire(lockFile)) {
    log.write(`${jstStamp().slice(0, 19)} ⏭️  別の更新が実行中 — 今回のtickはスキップ\n`);
    return 0;
  }
  const started = new Date();
  const result = { mode: mode.slice(2), started: jstStamp(started), ok: false, message: '' };
  log.write(`${result.started.slice(0, 19)} ▶ 開始(${result.mode})\n`);
  const daily = mode === '--daily' ? startDaily(dir, started) : null;
  const logStart = fs.statSync(log.file).size;
  try {
    const git = createGit(ROOT);
    if (mode === '--self-test') {
      checkCode(log);
      git('ls-remote', '--exit-code', 'origin', 'refs/heads/main');
      // 公開リポジトリは読むだけならログイン不要なので、送れるかは別に確かめる(実際には送らない)
      if (!process.argv.includes('--skip-login')) git('push', '--dry-run', 'origin', 'origin/main:refs/heads/main');
      result.message = '動かせる状態です';
    } else {
      syncWithRemote(git);
      updateNewsSignals(log);
      checkCode(log);
      runNode(['scraper.mjs', '--no-open', ...(mode === '--market' ? ['--market-hours'] : [])], log);
      result.message = commitAndPush(git, jstStamp()) ? 'GitHubへ送信しました' : '変更なし';
    }
    result.ok = true;
  } catch (e) {
    result.message = firstLine(e);
  } finally {
    result.finished = jstStamp();
    fs.writeFileSync(resultFile, JSON.stringify(result, null, 2));
    if (daily) finishDaily(dir, daily, { ...result, refused: !result.ok && isRefused(fs.readFileSync(log.file).subarray(logStart).toString('utf8')) });
    log.write(`${result.finished.slice(0, 19)} ${result.ok ? '✅' : '❌'} ${result.message}\n`);
    try { fs.unlinkSync(lockFile); } catch { /* 既に無い */ }
  }
  return result.ok ? 0 : 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main();
}

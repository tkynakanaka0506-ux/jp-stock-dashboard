// 常駐先をMacからWindowsへ移したとき(2026-12-26)の回帰テスト
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { logDir, nodeScriptAlive, openCommand } from '../platform.mjs';
import { acquire, childEnv, commitAndPush, createGit, isGenerated, isMarketTime, syncWithRemote } from '../auto_update.mjs';
import { ageMinutes, isBusy, plan } from '../news_watchdog.mjs';
import { freshness } from '../page_design.mjs';

const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

// ---- 二重起動の防止 ----
const win = (out) => ({ platform: 'win32', kill: () => {}, run: () => out });

test('Windows: 動いているscraper.mjsを見分ける', () => {
  assert.equal(nodeScriptAlive(123, 'scraper.mjs', win('node.exe|"C:\\Program Files\\nodejs\\node.exe" scraper.mjs --no-open\r\n')), true);
  assert.equal(nodeScriptAlive(123, 'scraper.mjs', win('node.exe|node other.mjs\r\n')), false);
  assert.equal(nodeScriptAlive(123, 'scraper.mjs', win('powershell.exe|powershell node scraper.mjs\r\n')), false);
  assert.equal(nodeScriptAlive(123, 'scraper.mjs', win('none\r\n')), false);
});

test('持ち主を調べられないときは「動いている」とみなす（psが無いWindowsで二重起動した不具合の再発防止）', () => {
  const run = () => { throw Object.assign(new Error('not found'), { code: 'ENOENT' }); };
  assert.equal(nodeScriptAlive(123, 'scraper.mjs', { platform: 'win32', kill: () => {}, run }), true);
  assert.equal(nodeScriptAlive(123, 'scraper.mjs', { platform: 'darwin', kill: () => {}, run }), true);
});

test('Mac: 居ないプロセス・別のプロセスはロックを奪える', () => {
  const mac = (run) => ({ platform: 'darwin', kill: () => {}, run });
  assert.equal(nodeScriptAlive(123, 'scraper.mjs', mac(() => { throw Object.assign(new Error(), { status: 1 }); })), false);
  assert.equal(nodeScriptAlive(123, 'scraper.mjs', mac(() => '/usr/local/bin/node /usr/local/bin/node scraper.mjs')), true);
  assert.equal(nodeScriptAlive(123, 'scraper.mjs', mac(() => '/bin/bash bash -c node scraper.mjs')), false);
  assert.equal(nodeScriptAlive(123, 'scraper.mjs', { kill: () => { throw Object.assign(new Error(), { code: 'ESRCH' }); } }), false);
});

test('このOSで、自分自身を実際に見つけられる', () => {
  assert.equal(nodeScriptAlive(process.pid, 'windows_migration.test.mjs'), true);
  assert.equal(nodeScriptAlive(process.pid, 'no_such_script.mjs'), false);
});

test('更新中の印: 動いている相手からは奪わず、止まった相手の印は回収する', () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lock-')), 'x.lock');
  assert.equal(acquire(f, () => false), true);
  assert.equal(acquire(f, () => true), false);
  assert.equal(acquire(f, () => false), true);
});

// ---- 画面に何も出さない ----
test('gitは入力画面を出さない設定で呼ぶ（5分おきに通知が出続けた不具合の再発防止）', () => {
  const env = childEnv({ PATH: 'x' });
  assert.equal(env.GIT_TERMINAL_PROMPT, '0');
  assert.equal(env.GCM_INTERACTIVE, 'never');
  assert.equal(env.TZ, 'Asia/Tokyo');
});

test('場外では、gitを呼ぶ前に終わる', () => {
  const src = read('auto_update.mjs');
  const main = src.slice(src.indexOf('async function main()'));
  assert.ok(main.indexOf('!isMarketTime(') < main.indexOf('createGit('));
});

test('場中の判定は日本時間の平日9:00〜15:50', () => {
  const holidays = new Set(['2026-12-31']);
  const at = (s) => isMarketTime(new Date(`${s}+09:00`), holidays);
  assert.equal(at('2026-12-25T08:59'), false);
  assert.equal(at('2026-12-25T09:00'), true);
  assert.equal(at('2026-12-25T15:50'), true);
  assert.equal(at('2026-12-25T15:51'), false);
  assert.equal(at('2026-12-26T10:00'), false); // 土曜
  assert.equal(at('2026-12-31T10:00'), false); // 大納会の翌日
});

// ---- GitHubへの送信（実際にgitを動かす） ----
function repos() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sync-'));
  const env = { ...childEnv(), GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com' };
  const sh = (cwd, ...a) => execFileSync('git', a, { cwd, env, encoding: 'utf-8', stdio: 'pipe' });
  sh(dir, 'init', '-q', '--bare', '-b', 'main', 'origin.git');
  const clone = (n) => { sh(dir, 'clone', '-q', path.join(dir, 'origin.git'), n); return createGit(path.join(dir, n), { env }); };
  const put = (git, name, text) => fs.writeFileSync(path.join(git.cwd, name), text);
  const pc = clone('pc');
  pc('checkout', '-q', '-B', 'main');
  put(pc, 'index.html', 'old\n'); put(pc, 'a_cache.json', '{}\n'); put(pc, 'code.mjs', '1\n');
  pc('add', '.'); pc('commit', '-qm', 'first'); pc('push', '-q', 'origin', 'main');
  return { pc, dev: clone('dev'), put, show: (f) => sh(path.join(dir, 'origin.git'), 'show', `main:${f}`) };
}

test('取得中にGitHub側のコードが変わっても、両方を残して送れる', () => {
  const { pc, dev, put, show } = repos();
  syncWithRemote(pc);
  put(dev, 'code.mjs', '2\n'); dev('commit', '-qam', 'code'); dev('push', '-q', 'origin', 'main');
  put(pc, 'index.html', 'new\n');
  assert.equal(commitAndPush(pc, 'x'), true);
  assert.equal(show('index.html'), 'new\n');
  assert.equal(show('code.mjs'), '2\n');
  assert.equal(commitAndPush(pc, 'x'), false); // 変更が無ければ送らない
});

test('前回送れなかったコミットは、次の回に送る', () => {
  const { pc, put, show } = repos();
  put(pc, 'index.html', 'unsent\n'); pc('commit', '-qam', 'unsent');
  syncWithRemote(pc);
  assert.equal(commitAndPush(pc, 'x'), true);
  assert.equal(show('index.html'), 'unsent\n');
});

test('同じデータを両方で変えていたら、混ぜずに止まる', () => {
  const { pc, dev, put } = repos();
  put(dev, 'a_cache.json', '{"dev":1}\n'); dev('commit', '-qam', 'd'); dev('push', '-q', 'origin', 'main');
  put(pc, 'a_cache.json', '{"pc":1}\n');
  assert.throws(() => syncWithRemote(pc), /同じファイル/);
  assert.equal(fs.readFileSync(path.join(pc.cwd, 'a_cache.json'), 'utf8'), '{"pc":1}\n');
});

test('自動生成以外のファイルが書き換わっていたら、送らずに止まる', () => {
  const { pc, put } = repos();
  put(pc, 'code.mjs', 'broken\n');
  assert.throws(() => syncWithRemote(pc), /code\.mjs/);
});

test('送るのは生成物だけ', () => {
  assert.ok(isGenerated('index.html') && isGenerated('ambush_cache.json'));
  for (const f of ['.env', 'scraper.mjs', 'package.json', 'test/x_cache.json', 'stock_results.json']) assert.equal(isGenerated(f), false, f);
});

test('動作確認では、読めるだけでなく送れるかも確かめる（公開リポジトリはログインが無くても読める）', () => {
  assert.match(read('auto_update.mjs'), /git\('push', '--dry-run'/);
});

// ---- 公開ページ ----
test('公開ページ(/jp-stock-dashboard/)でもアイコン等が読める', () => {
  const src = read('scraper.mjs');
  assert.doesNotMatch(src, /href="\/(manifest\.json|icon-|apple-touch)/);
  assert.doesNotMatch(src, /register\('\/sw\.js'\)/);
  const m = JSON.parse(read('manifest.json'));
  assert.equal(m.start_url, './');
  assert.ok(m.icons.every((i) => !i.src.startsWith('/')));
});

test('最終更新に日付が出る（10日前のデータが今日のものに見えた不具合の再発防止）', () => {
  const html = freshness(new Date('2026-12-16T12:16:59Z'));
  assert.match(html, /12\/16 21:16時点のデータ/);
  assert.match(html, /更新が止まっている可能性があります/);
  assert.ok(read('scraper.mjs').includes('${freshness(updatedAt)}'));
});

// ---- 配置と設定 ----
test('Windowsのログの場所とファイルの開き方', () => {
  assert.equal(logDir({ platform: 'win32', env: { LOCALAPPDATA: 'C:\\L' }, home: 'C:\\U' }), 'C:\\L\\stock-dashboard\\logs');
  assert.equal(logDir({ platform: 'darwin', env: { HOME: '/Users/x' } }), '/Users/x/Library/Logs');
  assert.equal(openCommand('C:\\a b.html', 'win32'), 'start "" "C:\\a b.html"');
});

test('改行はLFに固定する（CRLFだと判定用の指紋が変わり、毎回フルスキャンになる）', () => {
  assert.match(read('.gitattributes'), /^\* text=auto eol=lf$/m);
  assert.doesNotMatch(read('indicators.mjs'), /\r\n/);
});

test('setup.ps1はBOM付き（無いとWindows標準のPowerShellで日本語が壊れる）', () => {
  assert.equal(read('windows/setup.ps1').charCodeAt(0), 0xfeff);
});

test('GitHub側の定期取得は止めてある（更新する場所をWindowsの1か所にする）', () => {
  for (const f of ['stock-daily.yml', 'stock-dashboard.yml']) assert.doesNotMatch(read(`.github/workflows/${f}`), /^\s*schedule:/m);
});

test('ニュースの更新時刻が読めないときは、正常とみなさない', () => {
  assert.equal(ageMinutes({ generated_iso: '2026-12-26T09:00:00+09:00' }, new Date('2026-12-26T12:00:30+09:00')), 180);
  assert.throws(() => ageMinutes({}));
});

// 実測バグ(2026-12-25): 基準が一律180分だったため、市場時間中に30分おきの予定が抜けても補えず、
// 1日24回の予定に対し5回しか更新されなかった
test('ニュースの見張り: 市場が開く日の日中は約30分おき、それ以外は約2時間おきに補う', () => {
  const holidays = new Set(['2026-12-31']);
  const at = (s) => plan(new Date(`${s}+09:00`), holidays);
  const day = { staleMinutes: 25, mode: 'morning' };
  const night = { staleMinutes: 110, mode: 'evening' };
  assert.deepEqual(at('2026-12-25T08:00:00'), day);
  assert.deepEqual(at('2026-12-25T15:30:00'), day);
  assert.deepEqual(at('2026-12-25T07:30:00'), night);
  assert.deepEqual(at('2026-12-25T16:00:00'), night);
  assert.deepEqual(at('2026-12-26T10:00:00'), night, '土曜');
  assert.deepEqual(at('2026-12-31T10:00:00'), night, '休場日');
  assert.deepEqual(plan(new Date('2026-12-25T10:00:00+09:00')), day, '祝日の一覧が無くても動く');
});

test('ニュースの見張り: 更新が動いている間は重ねて起動しない', () => {
  assert.equal(isBusy('in_progress'), true);
  assert.equal(isBusy('queued'), true);
  assert.equal(isBusy('completed'), false);
  assert.equal(isBusy(''), false);
});

// Node 20で動く古い部品は、GitHub側で使えなくなる
test('GitHub Actionsの部品はNode 24で動く版を使う', () => {
  const dir = new URL('../.github/workflows/', import.meta.url);
  for (const f of fs.readdirSync(dir)) {
    for (const [, name, v] of fs.readFileSync(new URL(f, dir), 'utf8').matchAll(/uses: actions\/([\w-]+)@v(\d+)/g)) {
      assert.ok(Number(v) >= 5, `${f}: ${name}@v${v}`);
    }
  }
});

test('表示する日付はパソコンの時刻設定に左右されない（日本時間以外だと決算日が1日ずれた）', () => {
  // toLocale〜で日付や時刻を作るときは、必ずtimeZoneを指定する
  for (const f of fs.readdirSync(new URL('..', import.meta.url)).filter((x) => x.endsWith('.mjs'))) {
    const calls = read(f).match(/new Date\([^\n]*?\)\.toLocale(Date|Time)?String\([^\n]*/g) ?? [];
    for (const c of calls) assert.match(c, /timeZone/, `${f}: ${c.slice(0, 100)}`);
  }
});

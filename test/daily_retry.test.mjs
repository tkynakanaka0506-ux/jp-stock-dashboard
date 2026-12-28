// 実測(2026-12-27): 朝の全銘柄更新は平日7:00の1回だけで、失敗すると次の平日まで古いままだった
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { finishDaily, isRefused, pageUpdatedAt, readDaily, retryDaily, retryReason, startDaily, targetDate } from '../daily_retry.mjs';
import { isUpdating } from '../auto_update.mjs';

const at = (s) => new Date(`${s}+09:00`);
const DAY = '2026-12-28'; // 月曜
const failed = { date: DAY, attempts: 1, ok: false, message: 'x', finished: at(`${DAY}T07:05:00`).toISOString() };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'daily-'));

test('朝の更新が失敗したら、30分以上おいてやり直す', () => {
  assert.equal(retryReason(at(`${DAY}T07:30:00`), failed, false), null);
  assert.match(retryReason(at(`${DAY}T08:00:00`), failed, false), /失敗/);
});

test('途中で電源が切れた・場中の更新と重なって見送られた場合もやり直す', () => {
  assert.match(retryReason(at(`${DAY}T16:00:00`), { ...failed, ok: null }, false), /途中/);
  assert.match(retryReason(at(`${DAY}T16:00:00`), { ...failed, date: '2026-12-25', ok: true }, false), /まだ動いていません/);
});

test('終わっている・動いている・3回動かした・取得元に断られたときは、やり直さない', () => {
  const now = at(`${DAY}T16:00:00`);
  for (const r of [{ ...failed, ok: true }, { ...failed, attempts: 3 }, { ...failed, refused: true }]) assert.equal(retryReason(now, r, false), null);
  assert.equal(retryReason(now, failed, true), null);
});

test('場中と、7:00の回の直前は、全銘柄の更新を始めない', () => {
  for (const t of [`${DAY}T10:00:00`, `${DAY}T15:30:00`, `${DAY}T06:30:00`]) assert.equal(retryReason(at(t), { ...failed, date: '2026-12-24' }, false), null, t);
});

// 実測(2026-12-27): 15:39に1600/3111で止まり、翌日の夜にパソコンをつけるまで何も動かなかった
test('パソコンを夜や土日につけたときも、直近の平日の分を補う', () => {
  assert.match(retryReason(at(`${DAY}T22:00:00`), { ...failed, ok: null }, false), /途中/);
  assert.match(retryReason(at(`${DAY}T22:00:00`), { ...failed, date: '2026-12-25', ok: null }, false), /2026-12-28の分/);
  assert.match(retryReason(at('2026-12-27T16:00:00'), { ...failed, date: '2026-12-24', ok: true }, false), /2026-12-25の分/);
  assert.equal(retryReason(at('2026-12-27T16:00:00'), { ...failed, date: '2026-12-25', ok: true }, false), null);
  assert.equal(targetDate(at(`${DAY}T06:59:00`)), '2026-12-25');
  assert.equal(targetDate(at(`${DAY}T07:00:00`)), DAY);
});

test('記録がまだ無いときは、ページの更新時刻で判断する。読めなければ動かさない', () => {
  const now = at(`${DAY}T22:00:00`);
  assert.match(retryReason(now, null, false, pageUpdatedAt('更新 2026/12/16 21:16:59 ·')), /まだ動いていません/);
  assert.equal(retryReason(now, null, false, pageUpdatedAt('更新 2026/12/28 9:10:00 ·')), null);
  assert.equal(retryReason(now, null, false, pageUpdatedAt('壊れたページ')), null);
});

test('株探に断られたことを記録から読み取る（制限を無視して取りに行かない）', () => {
  assert.equal(isRefused('⚠️ HTTP 405 — https://kabutan.jp/stock/?code=7203'), true);
  assert.equal(isRefused('❌ 1銘柄も取得できませんでした。index.html は更新しません。'), true);
  assert.equal(isRefused('⚠️ HTTP 403 — https://karauri.net/7203/'), false);
  assert.equal(isRefused('HTTP 500 — https://kabutan.jp/'), false);
});

test('同じ日の回数を数え、日が変わったら数え直す', () => {
  const dir = tmp();
  assert.equal(readDaily(dir), null);
  const first = startDaily(dir, at(`${DAY}T07:00:00`));
  assert.equal(readDaily(dir).ok, null);
  finishDaily(dir, first, { ok: false, message: '失敗' }, at(`${DAY}T07:05:00`));
  assert.equal(readDaily(dir).ok, false);
  assert.equal(startDaily(dir, at(`${DAY}T08:00:00`)).attempts, 2);
  assert.equal(startDaily(dir, at('2026-12-29T07:00:00')).attempts, 1);
});

test('起動するのは登録済みのタスクで、Windowsだけ。失敗しても見張りは続ける', () => {
  const dir = tmp();
  finishDaily(dir, startDaily(dir, at(`${DAY}T07:00:00`)), { ok: false, message: '失敗' }, at(`${DAY}T07:05:00`));
  const calls = [], logs = [];
  const opt = { dir, running: false, log: (s) => logs.push(s), now: at(`${DAY}T08:00:00`), run: (...a) => calls.push(a) };
  retryDaily({ ...opt, platform: 'linux' });
  assert.equal(calls.length, 0);
  retryDaily({ ...opt, platform: 'win32' });
  assert.deepEqual(calls[0].slice(0, 2), ['schtasks', ['/Run', '/TN', '\\StockDashboard\\Daily']]);
  retryDaily({ ...opt, platform: 'win32', run: () => { throw new Error('起動できない'); } });
  assert.match(logs.at(-1), /❌/);
  fs.writeFileSync(path.join(dir, 'last_daily.json'), '{壊れ');
  assert.doesNotThrow(() => retryDaily({ ...opt, platform: 'win32' }));
});

test('更新中かどうかは、印を取らずに見る', () => {
  const dir = tmp();
  assert.equal(isUpdating(dir, () => true), false);
  fs.writeFileSync(path.join(dir, 'auto_update.lock'), '123');
  assert.equal(isUpdating(dir, () => true), true);
  assert.equal(isUpdating(dir, () => false), false);
  assert.ok(fs.existsSync(path.join(dir, 'auto_update.lock')));
});

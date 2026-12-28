// daily_retry.mjs — 朝の全銘柄更新(Daily)が終わっていなければ、時間をおいてやり直す
//
// Dailyは平日7:00に1回だけ動く。途中で失敗したり、電源が切れたり、場中の更新と重なって
// 見送られたりすると、次の平日の朝まで全銘柄が古いままだった。30分おきに動く
// news_watchdog.mjsから呼び、必要なときだけタスクをもう一度起動する。
// パソコンは一日中ついているとは限らない（実測2026-12-27: 1600/3111銘柄で止まり、翌日の朝も
// 動かなかった）ので、場中以外なら夜や土日でも、直近の平日の分が終わるまで補う。
//
// 取得元に断られたとき(HTTP 403/405/429)と、1銘柄も取れなかったときは、その日はやり直さない。
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';

const MAX_ATTEMPTS = 3;    // 平日1日分につき、最初の1回を含めて3回まで
const WAIT_MINUTES = 30;   // 失敗してから、次に動かすまで

const jst = (d) => new Date(d.getTime() + 9 * 3600 * 1000);
const minutesOf = (t) => t.getUTCHours() * 60 + t.getUTCMinutes();
const isWeekend = (t) => [0, 6].includes(t.getUTCDay());

// 今の時点で終わっているべき、直近の平日(7:00を過ぎた日)
export function targetDate(now) {
  const t = jst(now);
  if (minutesOf(t) < 7 * 60) t.setUTCDate(t.getUTCDate() - 1);
  while (isWeekend(t)) t.setUTCDate(t.getUTCDate() - 1);
  return t.toISOString().slice(0, 10);
}

// 公開ページに書かれた更新時刻。読めなければnull
export function pageUpdatedAt(html) {
  const m = /更新 (\d{4})\/(\d{1,2})\/(\d{1,2}) (\d{1,2}):(\d{2}):(\d{2})/.exec(html);
  return m ? new Date(Date.UTC(+m[1], m[2] - 1, +m[3], m[4] - 9, +m[5], +m[6])) : null;
}

const recordFile = (dir) => path.join(dir, 'last_daily.json');

// まだ無いときはnull。壊れているときは例外（「無い」と混同しない）
export function readDaily(dir) {
  if (!fs.existsSync(recordFile(dir))) return null;
  return JSON.parse(fs.readFileSync(recordFile(dir), 'utf8'));
}

const write = (dir, record) => fs.writeFileSync(recordFile(dir), JSON.stringify(record, null, 2));

export function startDaily(dir, now = new Date()) {
  let last = null;
  try { last = readDaily(dir); } catch { /* 壊れていれば数え直す */ }
  const date = targetDate(now);
  const record = { date, attempts: last?.date === date ? last.attempts + 1 : 1, ok: null, started: now.toISOString() };
  write(dir, record);
  return record;
}

export function finishDaily(dir, record, { ok, message, refused = false }, now = new Date()) {
  write(dir, { ...record, ok, message, refused, finished: now.toISOString() });
}

// 今回の分の記録から、取得元が応じていないかを読む
export const isRefused = (text) => /HTTP (403|405|429)\b.*kabutan\.jp|1銘柄も取得できませんでした/.test(text);

// やり直すなら理由の文、やり直さないならnull
export function retryReason(now, record, running, pageUpdated = null) {
  if (running) return null;
  const t = jst(now);
  const mins = minutesOf(t);
  if (!isWeekend(t)) {
    if (mins >= 9 * 60 && mins <= 15 * 60 + 50) return null; // 場中は10分おきの更新を優先する
    if (mins >= 5 * 60 && mins < 7 * 60 + 30) return null;   // 7:00の回と重ねない
  }
  const target = targetDate(now);
  if (record?.date !== target) {
    // 遅れて始まる本来の回に先を譲る
    if (t.toISOString().slice(0, 10) === target && mins < 8 * 60) return null;
    // 記録が一度も無い間は、ページの更新時刻で判断する。それも読めなければ何もしない
    if (!record && !(pageUpdated && pageUpdated < new Date(`${target}T07:00:00+09:00`))) return null;
    return `${target}の分がまだ動いていません`;
  }
  if (record.ok || record.refused || record.attempts >= MAX_ATTEMPTS) return null;
  if (record.ok === null) return '途中で止まっています';
  return now - Date.parse(record.finished) >= WAIT_MINUTES * 60000 ? `失敗しています(${record.message})` : null;
}

export function retryDaily({ dir, running, log, page = () => '', now = new Date(), platform = process.platform, run = execFileSync }) {
  if (platform !== 'win32') return;
  try {
    const record = readDaily(dir);
    const reason = retryReason(now, record, running, record ? null : pageUpdatedAt(page()));
    if (!reason) return;
    run('schtasks', ['/Run', '/TN', '\\StockDashboard\\Daily'], { windowsHide: true, timeout: 30000, stdio: 'ignore' });
    log(`🔁 朝の全銘柄更新をやり直します: ${reason}`);
  } catch (e) {
    log(`❌ 朝の全銘柄更新を確認・起動できません: ${e.message}`);
  }
}

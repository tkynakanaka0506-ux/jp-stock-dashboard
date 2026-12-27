// daily_retry.mjs — 朝の全銘柄更新(Daily)が終わっていなければ、時間をおいてやり直す
//
// Dailyは平日7:00に1回だけ動く。途中で失敗したり、電源が切れたり、場中の更新と重なって
// 見送られたりすると、次の平日の朝まで全銘柄が古いままだった。30分おきに動く
// news_watchdog.mjsから呼び、必要なときだけタスクをもう一度起動する。
//
// 取得元に断られたとき(HTTP 403/405/429)と、1銘柄も取れなかったときは、その日はやり直さない。
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';

const MAX_ATTEMPTS = 3;    // 1日に動かすのは、最初の1回を含めて3回まで
const WAIT_MINUTES = 30;   // 失敗してから、次に動かすまで

const jst = (d) => new Date(d.getTime() + 9 * 3600 * 1000);
const dateOf = (d) => jst(d).toISOString().slice(0, 10);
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
  const date = dateOf(now);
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
export function retryReason(now, record, running) {
  if (!record || running) return null; // 記録が一度も無い間は、動いたかどうかを判断できない
  const t = jst(now);
  if ([0, 6].includes(t.getUTCDay())) return null;
  const mins = t.getUTCHours() * 60 + t.getUTCMinutes();
  // 場中は10分おきの更新を優先する(全銘柄の更新は1〜2時間半、ほかの更新を待たせる)
  if (!((mins >= 7 * 60 + 30 && mins < 9 * 60) || (mins > 15 * 60 + 50 && mins <= 21 * 60))) return null;
  if (record.date !== dateOf(now)) return mins >= 8 * 60 ? '今日はまだ動いていません' : null;
  if (record.ok || record.refused || record.attempts >= MAX_ATTEMPTS) return null;
  if (record.ok === null) return '途中で止まっています';
  return now - Date.parse(record.finished) >= WAIT_MINUTES * 60000 ? `失敗しています(${record.message})` : null;
}

export function retryDaily({ dir, running, log, now = new Date(), platform = process.platform, run = execFileSync }) {
  if (platform !== 'win32') return;
  try {
    const reason = retryReason(now, readDaily(dir), running);
    if (!reason) return;
    run('schtasks', ['/Run', '/TN', '\\StockDashboard\\Daily'], { windowsHide: true, timeout: 30000, stdio: 'ignore' });
    log(`🔁 朝の全銘柄更新をやり直します: ${reason}`);
  } catch (e) {
    log(`❌ 朝の全銘柄更新を確認・起動できません: ${e.message}`);
  }
}

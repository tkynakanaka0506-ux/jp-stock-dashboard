#!/usr/bin/env node
// news_watchdog.mjs — ニュースサイトの更新が止まっていたら、手動で動かし直す
//
// GitHub Actionsの定期実行は混雑時に抜けることがある（jp-news-dashboardのCLAUDE.md参照）。
// 30分おきに公開ページの更新時刻を見て、予定の間隔より古ければ更新を1回起動する。
// 予定は、市場が開く日の8:00〜15:45が30分おき、それ以外が2時間おき(update.ymlと同じ)。
// 以前の基準は一律180分で、1日24回の予定に対し約5回しか更新されない状態を補えなかった。
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { isMarketHoliday } from './holidays.mjs';
import { logDir } from './platform.mjs';
import { isUpdating } from './auto_update.mjs';
import { retryDaily } from './daily_retry.mjs';

const NEWS_URL = 'https://tkynakanaka0506-ux.github.io/jp-news-dashboard/news.json';
const REPO = 'tkynakanaka0506-ux/jp-news-dashboard';
const HOLIDAYS = new URL('./holiday_cache.json', import.meta.url);

// 見張りは30分おき。更新には約3分かかるので、予定の間隔より少し短くしないと1回ずつ飛ばしてしまう
export function plan(now, holidays) {
  const jst = new Date(now.getTime() + 9 * 3600 * 1000);
  const mins = jst.getUTCHours() * 60 + jst.getUTCMinutes();
  const daytime = !isMarketHoliday(jst.toISOString().slice(0, 10), holidays) && mins >= 8 * 60 && mins <= 15 * 60 + 45;
  return daytime ? { staleMinutes: 25, mode: 'morning' } : { staleMinutes: 110, mode: 'evening' };
}

// 実行中・順番待ちなら重ねて起動しない
export const isBusy = (status) => Boolean(status) && status !== 'completed';

// 更新時刻を読めないときは例外（「新しい」とも「古い」とも決めつけない）
export function ageMinutes(news, now = new Date()) {
  const t = Date.parse(news?.generated_iso ?? '');
  if (Number.isNaN(t)) throw new Error('generated_isoを読めません');
  return Math.floor((now.getTime() - t) / 60000);
}

async function main() {
  const dir = logDir();
  fs.mkdirSync(dir, { recursive: true });
  const log = (s) => {
    const stamp = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 19).replace('T', ' ');
    fs.appendFileSync(path.join(dir, 'jp-news-watchdog.log'), `${stamp} ${s}\n`);
    console.log(s);
  };
  // 朝の全銘柄更新が終わっていなければ、やり直す(ニュースの確認とは別。どちらかが失敗しても続ける)
  if (!process.argv.includes('--dry-run')) retryDaily({ dir, running: isUpdating(dir), log, page: () => fs.readFileSync(new URL('./index.html', import.meta.url), 'utf8') });
  let age;
  try {
    const res = await fetch(`${NEWS_URL}?t=${Date.now()}`, { signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    age = ageMinutes(await res.json());
  } catch (e) {
    log(`⚠️ 更新時刻を確認できません(次回に見直す): ${e.message}`);
    return 1;
  }
  // 祝日の一覧は読むだけ(取得と保存は株の更新が行う)。読めなければ土日だけで判断する
  let holidays;
  try { holidays = new Set(JSON.parse(fs.readFileSync(HOLIDAYS, 'utf8')).dates); } catch { log('⚠️ 祝日の一覧を読めません(土日だけで判断)'); }
  const { staleMinutes, mode } = plan(new Date(), holidays);
  const gh = (...args) => execFileSync('gh', args, {
    windowsHide: true, timeout: 60000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GH_PROMPT_DISABLED: '1' },
  }).trim();
  if (age < staleMinutes) { log(`✅ 最終更新から${age}分。正常`); return 0; }
  if (process.argv.includes('--dry-run')) { log(`⏰ 最終更新から${age}分(確認だけのため起動しない)`); return 0; }
  try {
    const status = gh('api', `repos/${REPO}/actions/workflows/update.yml/runs?per_page=1`, '--jq', '.workflow_runs[0].status');
    if (isBusy(status)) { log(`⏳ 最終更新から${age}分。更新が動いているので待ちます(${status})`); return 0; }
    gh('workflow', 'run', 'update.yml', '-R', REPO, '-f', `mode=${mode}`);
    log(`⏰ 最終更新から${age}分 → 更新を起動しました`);
    return 0;
  } catch (e) {
    log(`❌ 最終更新から${age}分。更新を起動できません: ${String(e.stderr || e.message).trim().slice(0, 300)}`);
    return 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main();
}

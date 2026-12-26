#!/usr/bin/env node
// news_watchdog.mjs — ニュースサイトの更新が止まっていたら、手動で動かし直す
//
// GitHub Actionsの定期実行は混雑時に抜けることがある（jp-news-dashboardのCLAUDE.md参照）。
// 30分おきに公開ページの更新時刻を見て、180分以上古ければ更新を1回起動する。
// 自宅Macの watchdog_check.sh と同じ基準。2026-12-26にWindowsへ移した。
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { logDir } from './platform.mjs';

const NEWS_URL = 'https://tkynakanaka0506-ux.github.io/jp-news-dashboard/news.json';
const REPO = 'tkynakanaka0506-ux/jp-news-dashboard';
export const STALE_MINUTES = 180;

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
  let age;
  try {
    const res = await fetch(`${NEWS_URL}?t=${Date.now()}`, { signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    age = ageMinutes(await res.json());
  } catch (e) {
    log(`⚠️ 更新時刻を確認できません(次回に見直す): ${e.message}`);
    return 1;
  }
  if (age < STALE_MINUTES) { log(`✅ 最終更新から${age}分。正常`); return 0; }
  if (process.argv.includes('--dry-run')) { log(`⏰ 最終更新から${age}分(確認だけのため起動しない)`); return 0; }
  try {
    execFileSync('gh', ['workflow', 'run', 'update.yml', '-R', REPO, '-f', 'mode=evening'], {
      windowsHide: true, timeout: 60000, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GH_PROMPT_DISABLED: '1' },
    });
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

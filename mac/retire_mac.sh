#!/bin/bash
# このMacでの定期実行を止め、Windowsへ引き継ぐファイルをデスクトップにまとめる。
#   ・止めるのは下の4つのジョブだけ。ファイルは1つも消さない
#   ・元に戻すときは: launchctl load -w ~/Library/LaunchAgents/com.takuya.<名前>.plist
# できあがるzipにはAPIキーが入る。人に渡したり、公開の場所に置いたりしないこと。
set -uo pipefail

AGENTS="$HOME/Library/LaunchAgents"
REPO="${1:-}"
if [ -z "$REPO" ]; then
  SCRIPT=$(grep -hoE '/[^<>"]*sync_and_push\.sh' "$AGENTS"/com.takuya.stock-*.plist 2>/dev/null | head -1)
  [ -n "$SCRIPT" ] && REPO=$(dirname "$SCRIPT")
fi

for name in stock-dashboard stock-daily stock-server news-watchdog; do
  plist="$AGENTS/com.takuya.$name.plist"
  if [ ! -f "$plist" ]; then echo "なし: $name"; continue; fi
  launchctl unload -w "$plist" 2>/dev/null
  if launchctl list 2>/dev/null | grep -q "com\.takuya\.$name\$"; then
    echo "⚠️ 止められませんでした: $name"
  else
    echo "止めました: $name"
  fi
done

if [ -z "$REPO" ] || [ ! -f "$REPO/scraper.mjs" ]; then
  echo "⚠️ 株ダッシュボードのフォルダが見つかりません。場所を指定してください: bash retire_mac.sh /フォルダの場所"
  exit 1
fi

WORK=$(mktemp -d)
OUT="$WORK/stock-handover"
mkdir "$OUT"
[ -f "$REPO/.env" ] && cp "$REPO/.env" "$OUT/"
cp "$REPO"/*_cache.json "$OUT/" 2>/dev/null
{ git -C "$REPO" log --oneline -3; echo "--- 未コミット"; git -C "$REPO" status --short; } > "$OUT/mac_state.txt" 2>&1
# GitHubへ送れていないコミットがあれば残す
git -C "$REPO" bundle create "$OUT/unsent.bundle" origin/main..HEAD >/dev/null 2>&1 || rm -f "$OUT/unsent.bundle"

ZIP="$HOME/Desktop/stock-handover-$(date +%Y%m%d-%H%M%S).zip"
if (cd "$WORK" && zip -qr "$ZIP" stock-handover); then
  chmod 600 "$ZIP"
  rm -rf "$WORK"
  echo "まとめました: $ZIP"
  echo "これをWindowsの「ダウンロード」フォルダへ移してください(USBメモリなど)。APIキーが入っているので、公開しないでください。"
else
  echo "⚠️ zipを作れませんでした。中身はここにあります: $OUT"
  exit 1
fi

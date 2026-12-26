<#
  株ダッシュボードとニュースサイトの見張り役を、このWindowsパソコンに設定する。
  何度実行しても同じ状態になる。管理者権限は不要。

    powershell -ExecutionPolicy Bypass -File setup.ps1              設定する
    powershell -ExecutionPolicy Bypass -File setup.ps1 -Uninstall   定期実行をやめる(ファイルは残す)
#>
param(
  [string]$Base = (Join-Path $env:USERPROFILE 'dashboards'),
  [switch]$Uninstall,
  # 以下は自動テスト用。画面での入力やインストールをせず、取得済みのフォルダを使う
  [switch]$NonInteractive,
  [string]$StockDir
)
$ErrorActionPreference = 'Stop'
$owner = 'tkynakanaka0506-ux'
$taskPath = '\StockDashboard\'
$tasks = 'Daily', 'Market', 'NewsWatchdog'

function Step($text) { Write-Host "`n== $text" -ForegroundColor Cyan }
function Run {
  $exe = $args[0]; $rest = @($args | Select-Object -Skip 1)
  & $exe @rest
  if ($LASTEXITCODE -ne 0) { throw "$exe $($rest -join ' ') が失敗しました(終了コード $LASTEXITCODE)" }
}
function Refresh-Path {
  $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
}

if ($Uninstall) {
  foreach ($t in $tasks) {
    if (Get-ScheduledTask -TaskPath $taskPath -TaskName $t -ErrorAction SilentlyContinue) {
      Unregister-ScheduledTask -TaskPath $taskPath -TaskName $t -Confirm:$false
      Write-Host "定期実行をやめました: $t"
    }
  }
  return
}

if (-not $NonInteractive) {
  Step '1/5 必要なソフトを確認します'
  $need = @(@('git', 'Git.Git'), @('node', 'OpenJS.NodeJS.LTS'), @('gh', 'GitHub.cli'))
  foreach ($n in $need) {
    if (Get-Command $n[0] -ErrorAction SilentlyContinue) { Write-Host "  $($n[0]): あり"; continue }
    if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
      throw 'wingetがありません。Microsoft Storeで「アプリ インストーラー」を更新してから、もう一度実行してください。'
    }
    Write-Host "  $($n[0]): 入れます"
    Run winget install --id $n[1] -e --source winget --accept-package-agreements --accept-source-agreements
    Refresh-Path
    if (-not (Get-Command $n[0] -ErrorAction SilentlyContinue)) {
      throw "$($n[0])を入れましたが、まだ見つかりません。PowerShellを開き直して、もう一度実行してください。"
    }
  }

  Step '2/5 GitHubにログインします'
  $ErrorActionPreference = 'Continue'
  gh auth status --hostname github.com 2>&1 | Out-Null
  $loggedIn = $LASTEXITCODE -eq 0
  $ErrorActionPreference = 'Stop'
  if (-not $loggedIn) {
    Write-Host '  ブラウザが開きます。表示されるコードを入力して許可してください。'
    Run gh auth login --hostname github.com --git-protocol https --web
  }
  Run gh auth setup-git --hostname github.com

  Step '3/5 プログラムを取得します'
  # 株側は「2つ上のフォルダのjp-news-dashboard」を読むので、この配置にする
  $StockDir = Join-Path $Base 'stock\jp-stock-dashboard'
  $newsDir = Join-Path $Base 'jp-news-dashboard'
  foreach ($r in @(@('jp-stock-dashboard', $StockDir, @()), @('jp-news-dashboard', $newsDir, @('--depth', '1')))) {
    if (Test-Path (Join-Path $r[1] '.git')) { Write-Host "  $($r[0]): 取得済み"; continue }
    New-Item -ItemType Directory -Force (Split-Path $r[1]) | Out-Null
    $extra = $r[2]
    Run git clone @extra "https://github.com/$owner/$($r[0]).git" $r[1]
  }
  # 個人のメールアドレスを公開リポジトリに残さない
  $id = (& gh api user --jq .id)
  if ($LASTEXITCODE -ne 0) { throw 'GitHubの利用者情報を読めません' }
  $login = (& gh api user --jq .login)
  Run git -C $StockDir config user.name $login
  Run git -C $StockDir config user.email "$id+$login@users.noreply.github.com"

  $envFile = Join-Path $StockDir '.env'
  if (-not (Test-Path $envFile)) {
    $zip = Get-ChildItem (Join-Path $env:USERPROFILE 'Downloads'), (Join-Path $env:USERPROFILE 'Desktop') -Filter 'stock-handover*.zip' -ErrorAction SilentlyContinue |
      Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if ($zip) {
      $tmp = Join-Path $env:TEMP ('handover-' + [guid]::NewGuid())
      Expand-Archive $zip.FullName $tmp
      $src = Get-ChildItem $tmp -Recurse -Force -Filter '.env' | Select-Object -First 1
      if ($src) { Copy-Item $src.FullName $envFile; Write-Host "  APIキーを引き継ぎました($($zip.Name))" }
      Remove-Item $tmp -Recurse -Force
    }
  }
  if (-not (Test-Path $envFile)) {
    Write-Host '  APIキーを入力してください。無い場合は、そのままEnterで進めます(その項目だけ表示されません)。'
    $out = @()
    foreach ($k in 'EDINET_API_KEY', 'FINNHUB_API_KEY') {
      $secure = Read-Host "  $k" -AsSecureString
      $plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)).Trim()
      if ($plain) { $out += "$k=$plain" }
    }
    if ($out) { [IO.File]::WriteAllText($envFile, ($out -join "`n") + "`n") }
  }
}

Step '4/5 定期実行を登録します'
$zone = (Get-TimeZone).Id
if ($zone -ne 'Tokyo Standard Time') { Write-Warning "パソコンの時刻が日本時間ではありません($zone)。日本時間でないと、更新の時刻がずれます。" }
$node = (Get-Command node).Source
$conhost = Join-Path $env:SystemRoot 'System32\conhost.exe'
$user = [Security.Principal.WindowsIdentity]::GetCurrent().Name
# ログイン中だけ動かす。GitHubのログイン情報は、本人の画面でしか読めないため
$principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -WakeToRun -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Hours 6)
function Register($name, $script, $trigger, $about) {
  # conhost --headless は、黒い画面を出さずに動かすため
  $action = New-ScheduledTaskAction -Execute $conhost -Argument "--headless `"$node`" $script" -WorkingDirectory $StockDir
  Register-ScheduledTask -TaskPath $taskPath -TaskName $name -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Description $about -Force | Out-Null
  Write-Host "  登録しました: $about"
}
$weekdays = 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'
Register 'Daily' 'auto_update.mjs --daily' (New-ScheduledTaskTrigger -Weekly -DaysOfWeek $weekdays -At '07:00') '株データの全銘柄更新(平日7:00)'
$market = New-ScheduledTaskTrigger -Weekly -DaysOfWeek $weekdays -At '09:00'
$market.Repetition = (New-ScheduledTaskTrigger -Once -At '09:00' -RepetitionInterval (New-TimeSpan -Minutes 10) -RepetitionDuration (New-TimeSpan -Hours 6 -Minutes 50)).Repetition
Register 'Market' 'auto_update.mjs --market' $market '株データの場中更新(平日9:00〜15:50、10分おき)'
$watch = New-ScheduledTaskTrigger -Once -At (Get-Date).Date -RepetitionInterval (New-TimeSpan -Minutes 30)
Register 'NewsWatchdog' 'news_watchdog.mjs' $watch 'ニュースサイトの見張り(30分おき)'

Step '5/5 動かせる状態か確かめます'
# 本番と同じくタスクスケジューラから動かす。直接実行では通っても、
# 定期実行ではgitやログイン情報が見つからないことがあるため
$resultFile = Join-Path $env:LOCALAPPDATA 'stock-dashboard\logs\last_run.json'
$before = if (Test-Path $resultFile) { (Get-Item $resultFile).LastWriteTimeUtc } else { [datetime]::MinValue }
# 自動テストの環境には、送信用のログインが無い
$selfTest = 'auto_update.mjs --self-test' + $(if ($NonInteractive) { ' --skip-login' })
Register 'SelfTest' $selfTest (New-ScheduledTaskTrigger -Once -At (Get-Date).AddYears(1)) '動作確認(終わったら消します)'
try {
  Start-ScheduledTask -TaskPath $taskPath -TaskName 'SelfTest'
  $deadline = (Get-Date).AddMinutes(4)
  while (-not ((Test-Path $resultFile) -and (Get-Item $resultFile).LastWriteTimeUtc -gt $before)) {
    if ((Get-Date) -gt $deadline) {
      $code = (Get-ScheduledTaskInfo -TaskPath $taskPath -TaskName 'SelfTest').LastTaskResult
      throw "動作確認が4分以内に終わりませんでした(タスクの結果コード $code)"
    }
    Start-Sleep -Seconds 1
  }
  Start-Sleep -Milliseconds 500
  $result = Get-Content $resultFile -Raw -Encoding UTF8 | ConvertFrom-Json
  if (-not $result.ok) { throw "動作確認に失敗しました: $($result.message)`nソフトを入れた直後なら、Windowsを再起動してから、もう一度実行してください。" }
  Write-Host "  $($result.message)"
} finally {
  Unregister-ScheduledTask -TaskPath $taskPath -TaskName 'SelfTest' -Confirm:$false
}

Write-Host "`n設定が終わりました。" -ForegroundColor Green
Write-Host "  公開ページ: https://$owner.github.io/jp-stock-dashboard/"
Write-Host "  記録: $env:LOCALAPPDATA\stock-dashboard\logs"
if (-not $NonInteractive) {
  $answer = Read-Host "`n今すぐ全銘柄を更新しますか? 1〜2時間半ほど裏で動きます (y/n)"
  if ($answer -eq 'y') { Start-ScheduledTask -TaskPath $taskPath -TaskName 'Daily'; Write-Host '更新を始めました。画面は閉じてかまいません。' }
}

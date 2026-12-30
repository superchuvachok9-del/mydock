param(
  [string]$RepoPath = 'W:\github projects\mydock'
)

$ErrorActionPreference = 'Stop'
$RepoPath = (Resolve-Path -LiteralPath $RepoPath).Path
$ExpectedOrigin = 'https://github.com/superchuvachok9-del/mydock.git'

if (-not (Test-Path -LiteralPath (Join-Path $RepoPath '.git'))) {
  throw "Папка не является Git-репозиторием: $RepoPath"
}
if (-not (Get-Command git -ErrorAction SilentlyContinue)) { throw 'Git не найден.' }
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw 'Node.js не найден.' }
if (-not (Get-Command npm -ErrorAction SilentlyContinue)) { throw 'npm не найден.' }

$origin = (& git -C $RepoPath remote get-url origin 2>&1 | Out-String).Trim()
if ($LASTEXITCODE -ne 0 -or $origin -notmatch '(^https://github\.com/superchuvachok9-del/mydock\.git$|^git@github\.com:superchuvachok9-del/mydock\.git$)') {
  throw "Неожиданный origin: $origin. Установка остановлена."
}
$branch = (& git -C $RepoPath branch --show-current 2>&1 | Out-String).Trim()
if ($branch -ne 'main') { throw "Ожидалась ветка main, сейчас: $branch. Переключение не выполнялось." }

$base = Join-Path $env:LOCALAPPDATA 'ROOMCRAFT-Sync'
New-Item -ItemType Directory -Force -Path $base | Out-Null
$watcherPath = Join-Path $base 'watch-roomcraft.ps1'

$watcher = @'
param([Parameter(Mandatory=$true)][string]$RepoPath)

$ErrorActionPreference = 'Stop'
$LogDir = Join-Path $env:LOCALAPPDATA 'ROOMCRAFT-Sync'
$LogFile = Join-Path $LogDir 'roomcraft-sync.log'
$TaskName = 'ROOMCRAFT Git Sync'
New-Item -ItemType Directory -Force -Path $LogDir | Out-Null

function Write-Log([string]$Message) {
  Add-Content -LiteralPath $LogFile -Value ("[{0}] {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Message) -Encoding UTF8
}
function Test-Port([int]$Port) {
  try { return [bool](Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction Stop | Select-Object -First 1) }
  catch { return $false }
}
function Start-Roomcraft {
  if (Test-Port 5173) { return }
  if (-not (Test-Path -LiteralPath (Join-Path $RepoPath 'node_modules'))) {
    Write-Log 'Установка npm-зависимостей...'
    Push-Location $RepoPath
    try {
      & npm install --no-package-lock 2>&1 | ForEach-Object { Add-Content -LiteralPath $LogFile -Value $_ -Encoding UTF8 }
      if ($LASTEXITCODE -ne 0) { throw 'npm install завершился с ошибкой.' }
    } finally { Pop-Location }
  }
  $command = 'cd /d "' + $RepoPath + '" && npm run dev >> "' + $LogFile + '" 2>&1'
  Start-Process -FilePath $env:ComSpec -ArgumentList @('/d','/s','/c',('"' + $command + '"')) -WindowStyle Hidden
  Write-Log 'ROOMCRAFT запущен. Адрес: http://localhost:5173'
}

Write-Log "Синхронизатор запущен для $RepoPath"
while ($true) {
  try {
    if (-not (Test-Path -LiteralPath $RepoPath)) { throw 'Папка проекта не найдена.' }
    $branch = (& git -C $RepoPath branch --show-current 2>&1 | Out-String).Trim()
    if ($LASTEXITCODE -ne 0 -or $branch -ne 'main') { throw "Ожидалась ветка main; обнаружена '$branch'. Синхронизация остановлена." }

    $status = @(& git -C $RepoPath status --porcelain --untracked-files=all 2>&1)
    if ($LASTEXITCODE -ne 0) { throw ($status -join ' ') }
    if ($status.Count -gt 0 -and ($status -join '').Trim()) {
      Write-Log 'ПАУЗА: найдены локальные изменения. Ничего не изменяю; сначала закоммить или убери свои изменения.'
      Start-Sleep -Seconds 60
      continue
    }

    & git -C $RepoPath fetch --prune origin 2>&1 | ForEach-Object { Add-Content -LiteralPath $LogFile -Value $_ -Encoding UTF8 }
    if ($LASTEXITCODE -ne 0) { throw 'git fetch завершился с ошибкой.' }

    & git -C $RepoPath merge-base --is-ancestor HEAD origin/main
    $ancestorCode = $LASTEXITCODE
    if ($ancestorCode -eq 0) {
      $countText = (& git -C $RepoPath rev-list --count HEAD..origin/main 2>&1 | Out-String).Trim()
      if ($LASTEXITCODE -ne 0) { throw 'Не удалось проверить обновления origin/main.' }
      $count = [int]$countText
      if ($count -gt 0) {
        $changed = @(& git -C $RepoPath diff --name-only HEAD origin/main)
        & git -C $RepoPath merge --ff-only origin/main 2>&1 | ForEach-Object { Add-Content -LiteralPath $LogFile -Value $_ -Encoding UTF8 }
        if ($LASTEXITCODE -ne 0) { throw 'Fast-forward обновление не удалось; локальные файлы не сбрасывались.' }
        Write-Log "Получено обновление GitHub ($count коммит(ов))."

        if (($changed -contains 'package.json') -or ($changed -contains 'package-lock.json') -or -not (Test-Path -LiteralPath (Join-Path $RepoPath 'node_modules'))) {
          Push-Location $RepoPath
          try {
            & npm install --no-package-lock 2>&1 | ForEach-Object { Add-Content -LiteralPath $LogFile -Value $_ -Encoding UTF8 }
            if ($LASTEXITCODE -ne 0) { throw 'npm install завершился с ошибкой после обновления.' }
          } finally { Pop-Location }
        }

        Push-Location $RepoPath
        try {
          & npm run build 2>&1 | ForEach-Object { Add-Content -LiteralPath $LogFile -Value $_ -Encoding UTF8 }
          if ($LASTEXITCODE -eq 0) { Write-Log 'Проверка сборки пройдена.' }
          else { Write-Log 'ОШИБКА: npm run build завершился с ошибкой. Подробности выше в журнале.' }
        } finally { Pop-Location }
      }
    } elseif ($ancestorCode -eq 1) {
      & git -C $RepoPath merge-base --is-ancestor origin/main HEAD
      if ($LASTEXITCODE -eq 0) { Write-Log 'ПАУЗА: локальная ветка опережает GitHub. Автоматический push запрещён.' }
      else { Write-Log 'ПАУЗА: ветки разошлись. Автоматическое слияние не выполнялось.' }
    } else {
      throw 'Не удалось определить отношение локальной ветки к origin/main.'
    }

    Start-Roomcraft
  } catch {
    Write-Log ("ОШИБКА: " + $_.Exception.Message)
  }
  Start-Sleep -Seconds 60
}
'@

Set-Content -LiteralPath $watcherPath -Value $watcher -Encoding UTF8
$arguments = '-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + $watcherPath + '" -RepoPath "' + $RepoPath + '"'
$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument $arguments
$trigger = New-ScheduledTaskTrigger -AtLogOn
$settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew -StartWhenAvailable
$principal = New-ScheduledTaskPrincipal -UserId ([System.Security.Principal.WindowsIdentity]::GetCurrent().Name) -LogonType Interactive -RunLevel Limited

Register-ScheduledTask -TaskName 'ROOMCRAFT Git Sync' -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Description 'Безопасная синхронизация ROOMCRAFT с GitHub без AI и без автоматического push.' -Force | Out-Null
Start-ScheduledTask -TaskName 'ROOMCRAFT Git Sync'

Write-Host ''
Write-Host 'Готово: фоновая синхронизация ROOMCRAFT установлена.' -ForegroundColor Green
Write-Host 'Проверка обновлений: раз в 60 секунд.'
Write-Host 'Локальный адрес: http://localhost:5173'
Write-Host "Журнал: $base\roomcraft-sync.log"
Write-Host 'Локальные изменения не перезаписываются; автоматического push нет.'

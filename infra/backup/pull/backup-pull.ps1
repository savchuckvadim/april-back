# Забирает копию прода в зашифрованный архив restic на Windows-машине владельца.
# Прод сам никуда не ходит: копию забирает эта машина своим ключом (backup-export.sh на проде).
#
# Нужны: restic.exe (https://github.com/restic/restic/releases) и встроенный OpenSSH (ssh.exe).
# Настройки — pull.env рядом со скриптом (шаблон pull.env.example), строки KEY=VALUE.
# Задача по расписанию — register-task.ps1.
$ErrorActionPreference = 'Stop'

$envFile = if ($env:BACKUP_PULL_ENV) { $env:BACKUP_PULL_ENV } else { Join-Path $PSScriptRoot 'pull.env' }
if (Test-Path $envFile) {
    Get-Content $envFile | Where-Object { $_ -match '^\s*[A-Z_]+=' } | ForEach-Object {
        $k, $v = $_ -split '=', 2
        Set-Item -Path "env:$($k.Trim())" -Value $v.Trim().Trim('"')
    }
}
foreach ($name in 'PROD_SSH', 'PROD_SSH_KEY', 'RESTIC_REPOSITORY', 'RESTIC_PASSWORD_FILE') {
    if (-not (Get-Item "env:$name" -ErrorAction SilentlyContinue)) { throw "Не задан $name в $envFile" }
}
$restic = if ($env:RESTIC_EXE) { $env:RESTIC_EXE } else { 'restic' }
$hostTag = if ($env:BACKUP_HOST_TAG) { $env:BACKUP_HOST_TAG } else { $env:COMPUTERNAME }
$log = if ($env:BACKUP_LOG) { $env:BACKUP_LOG } else { Join-Path $PSScriptRoot 'backup.log' }
$sshArgs = "-i `"$env:PROD_SSH_KEY`" -o BatchMode=yes -o ConnectTimeout=20 -o StrictHostKeyChecking=accept-new -o ServerAliveInterval=30 $env:PROD_SSH"

function Write-Log([string]$text) { "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') $text" | Add-Content -Path $log -Encoding utf8 }

function Send-Note([string]$text) {
    if (-not $env:TELEGRAM_BOT_TOKEN -or -not $env:TELEGRAM_CHAT_ID) { return }
    try {
        Invoke-RestMethod -Method Post -TimeoutSec 20 -Uri "https://api.telegram.org/bot$($env:TELEGRAM_BOT_TOKEN)/sendMessage" `
            -Body @{ chat_id = $env:TELEGRAM_CHAT_ID; text = $text } | Out-Null
    } catch { Write-Log "Telegram: $($_.Exception.Message)" }
}

# Поток ssh -> restic через cmd: PowerShell 5.1 портит бинарные данные в собственном конвейере.
function Invoke-Part([string]$part, [string]$fileName) {
    $cmd = "ssh $sshArgs $part | `"$restic`" backup --stdin --stdin-filename $fileName --tag $part --host $hostTag"
    cmd.exe /d /c $cmd 2>&1 | ForEach-Object { Write-Log "  $_" }
    if ($LASTEXITCODE -ne 0) { throw "шаг «$part»: код $LASTEXITCODE" }
}

$step = 'начало'
$started = Get-Date
try {
    $step = 'доступ к проду'
    $ping = cmd.exe /d /c "ssh $sshArgs ping" 2>&1
    if (($ping | Select-Object -Last 1) -ne 'ok') { throw "прод не ответил: $ping" }

    $step = 'архив restic'
    & $restic cat config *> $null
    if ($LASTEXITCODE -ne 0) { & $restic init 2>&1 | ForEach-Object { Write-Log "  $_" } }

    $step = 'база';  Invoke-Part 'db' 'mysql.sql.gz'
    $step = 'файлы'; Invoke-Part 'files' 'files.tar.gz'
    $step = 'настройки'; Invoke-Part 'config' 'config.tar.gz'

    $step = 'чистка старых'
    & $restic forget --prune --keep-daily 7 --keep-weekly 4 --keep-monthly 6 --host $hostTag 2>&1 | ForEach-Object { Write-Log "  $_" }
    if ($LASTEXITCODE -ne 0) { throw "forget: код $LASTEXITCODE" }

    $step = 'проверка архива'
    & $restic check --read-data-subset=2% 2>&1 | ForEach-Object { Write-Log "  $_" }
    if ($LASTEXITCODE -ne 0) { throw "check: код $LASTEXITCODE" }

    $took = [int]((Get-Date) - $started).TotalSeconds
    Write-Log "бэкап готов за $took с"
    Send-Note "✅ Бэкап прода ($hostTag) готов за $took с"
} catch {
    Write-Log "ОШИБКА на шаге «$step»: $($_.Exception.Message)"
    Send-Note "❌ Бэкап прода ($hostTag) не удался: шаг «$step». Журнал: $log"
    exit 1
}

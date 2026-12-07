# Ставит ночную задачу бэкапа в Планировщик Windows (запуск от текущего пользователя).
# StartWhenAvailable: компьютер был выключен в 04:00 — задача выполнится при включении.
param([string]$At = '04:00', [string]$Name = 'April prod backup')

$script = Join-Path $PSScriptRoot 'backup-pull.ps1'
$action = New-ScheduledTaskAction -Execute 'powershell.exe' `
    -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$script`""
$trigger = New-ScheduledTaskTrigger -Daily -At $At
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -RunOnlyIfNetworkAvailable `
    -ExecutionTimeLimit (New-TimeSpan -Hours 3)
Register-ScheduledTask -TaskName $Name -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
"Задача «$Name» поставлена на $At ежедневно. Запустить сейчас: Start-ScheduledTask -TaskName '$Name'"

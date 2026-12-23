# Registers Magnify's local residential poller (`npm run worker:poll`) to run
# automatically in the background whenever you log into Windows, so any WAF-blocked
# GitHub Actions audits retry transparently on your home/office IP.
$RepoRoot = Split-Path -Parent $PSScriptRoot
$LogDir = Join-Path $RepoRoot "data"
if (-not (Test-Path $LogDir)) {
  New-Item -ItemType Directory -Path $LogDir -Force | Out-Null
}
$LogFile = Join-Path $LogDir "poller.log"

$Action = New-ScheduledTaskAction `
  -Execute "cmd.exe" `
  -Argument "/c npm run worker:poll >> `"$LogFile`" 2>&1" `
  -WorkingDirectory $RepoRoot
$Trigger = New-ScheduledTaskTrigger -AtLogOn
$Settings = New-ScheduledTaskSettingsSet `
  -AllowStartIfOnBatteries `
  -DontStopIfGoingOnBatteries `
  -ExecutionTimeLimit ([TimeSpan]::Zero) `
  -MultipleInstances IgnoreNew `
  -RestartCount 3 `
  -RestartInterval (New-TimeSpan -Minutes 2)

Register-ScheduledTask -TaskName "MagnifyResidentialPoller" -Action $Action -Trigger $Trigger -Settings $Settings -Description "Auto-retries WAF-blocked Magnify audits on residential IP" -Force
Write-Host "Registered Windows Scheduled Task 'MagnifyResidentialPoller' at logon (logging to $LogFile)."

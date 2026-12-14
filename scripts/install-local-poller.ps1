# Registers Magnify's local residential poller (`npm run worker:poll`) to run
# automatically in the background whenever you log into Windows, so any WAF-blocked
# GitHub Actions audits retry transparently on your home/office IP.
$RepoRoot = Split-Path -Parent $PSScriptRoot
$Action = New-ScheduledTaskAction -Execute "cmd.exe" -Argument "/c npm run worker:poll" -WorkingDirectory $RepoRoot
$Trigger = New-ScheduledTaskTrigger -AtLogOn
$Settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 2)

Register-ScheduledTask -TaskName "MagnifyResidentialPoller" -Action $Action -Trigger $Trigger -Settings $Settings -Description "Auto-retries WAF-blocked Magnify audits on residential IP" -Force
Write-Host "Registered Windows Scheduled Task 'MagnifyResidentialPoller' at logon."

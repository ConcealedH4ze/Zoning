<#
.SYNOPSIS
  Show whether the OCPDC Zoning server is healthy. Changes nothing.

.DESCRIPTION
  Start-up task, running processes, health check, database schema, last
  verified backup, mirror, disk space and the last daily backup check.
  Works without administrator rights; run it as administrator for full
  database and backup details.

.PARAMETER Verify
  Also reopen the newest backup file and run SQLite's integrity check.
#>
[CmdletBinding()]
param([switch]$Verify)

. (Join-Path $PSScriptRoot 'common.ps1')
$root = $script:AppRoot
$port = Get-AppPort
$problems = 0

Write-Host ''
Write-Host "OCPDC Zoning - status  ($(Get-Date -Format 'yyyy-MM-dd HH:mm'))" -ForegroundColor Cyan
Write-Host "Folder: $root"

Write-Step 'Server'
$task = Get-ServerTask
if ($task) {
    $info = Get-ScheduledTaskInfo -TaskPath $script:TaskPath -TaskName $script:ServerTaskName -ErrorAction SilentlyContinue
    Write-Ok "Start-up task installed ($($task.State)); runs as $($task.Principal.UserId)."
    if ($info -and $info.LastRunTime -and $info.LastRunTime.Year -gt 2000) { Write-Info "Last started: $($info.LastRunTime)" }
} else {
    Write-Bad 'Start-up task is not installed. Run deploy\windows\setup.ps1.'
    $problems++
}

$health = Test-Health $port
if ($health -and $health.ok) {
    $uptime = [TimeSpan]::FromSeconds([double]$health.uptimeSeconds)
    Write-Ok ("Answering on port {0}; up {1}d {2}h {3}m." -f $port, $uptime.Days, $uptime.Hours, $uptime.Minutes)
    if (-not $health.backupOk) { Write-Note 'The server reports that backups need attention.'; $problems++ }
} else {
    Write-Bad "Not answering on http://127.0.0.1:$port/api/health"
    $problems++
    if ($task -and "$($task.State)" -ne 'Running') { Write-Info 'Start it with: Start-ScheduledTask -TaskPath "\OCPDC\" -TaskName "OCPDC Zoning Server" (as administrator), or restart the PC.' }
    Show-LogTail 20
}

$addresses = @(Get-NetIPConfiguration -ErrorAction SilentlyContinue | Where-Object { $_.IPv4DefaultGateway -and $_.NetAdapter.Status -eq 'Up' } |
    ForEach-Object { @($_.IPv4Address)[0].IPAddress })
foreach ($address in $addresses) { Write-Info "Office PCs open: http://${address}:$port" }
$base = Get-EnvValue 'BASE_URL' ''
if ($base) { Write-Info "QR code address (BASE_URL): $base" }

$rule = Get-NetFirewallRule -Name $script:FirewallRuleName -ErrorAction SilentlyContinue
if ($rule -and "$($rule.Enabled)" -eq 'True') { Write-Ok 'Firewall rule present (office network only).' }
else { Write-Note 'The firewall rule from setup is missing or disabled; office PCs may be blocked.'; $problems++ }

Write-Step 'Data and backups'
$node = Find-Node
if (-not $node) {
    Write-Bad 'Node.js not found.'
    $problems++
} else {
    $arguments = @('scripts\server-status.js')
    if ($Verify) { $arguments += '--verify' }
    $arguments += '--check'
    $code = Invoke-AppNode $node $arguments
    if ($code -ne 0) {
        $problems++
        if (-not (Test-IsAdmin)) { Write-Info '(If this says "could not be read" or "access denied", run status as administrator.)' }
    }
}

$checkLog = Join-Path $root 'data\logs\backup-check.log'
$dataDirSetting = Get-EnvValue 'DATA_DIR' ''
if ($dataDirSetting) { $checkLog = Join-Path ([IO.Path]::GetFullPath((Join-Path $root $dataDirSetting))) 'logs\backup-check.log' }
if (Test-Path $checkLog -ErrorAction SilentlyContinue) {
    $last = Get-Content $checkLog -Tail 1 -ErrorAction SilentlyContinue
    if ($last) { Write-Info "Last daily check: $last" }
}

Write-Host ''
if ($problems -eq 0) { Write-Host 'Everything looks fine.' -ForegroundColor Green }
else { Write-Host "$problems item(s) need attention (see above)." -ForegroundColor Yellow }
Write-Host ''
exit ([int]($problems -gt 0))

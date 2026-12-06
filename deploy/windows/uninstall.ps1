<#
.SYNOPSIS
  Remove this Windows PC as the OCPDC Zoning server.

.DESCRIPTION
  Reverses setup.ps1 so you can move the server to another PC:
    1. Optionally takes a final verified backup (recommended before moving).
    2. Stops the running server.
    3. Removes the start-up task and daily backup check task.
    4. Removes the Windows Firewall rule for port 8080.

  Your database (data\zoning.db), backups (data\backups\), mirror copies,
  and .env file are NEVER deleted. They stay intact so you can copy them
  to the new server PC.

.PARAMETER SkipBackup
  Do not take a final backup before removing the server setup.

.PARAMETER Yes
  Skip confirmation prompts.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File deploy\windows\uninstall.ps1
#>
[CmdletBinding()]
param(
    [switch]$SkipBackup,
    [switch]$Yes
)

. (Join-Path $PSScriptRoot 'common.ps1')
Assert-Admin $PSCommandPath $PSBoundParameters
$script:AssumeYes = [bool]$Yes
$root = $script:AppRoot
$port = Get-AppPort

Write-Host ''
Write-Host 'OCPDC Zoning - remove this PC as server' -ForegroundColor Cyan
Write-Host "Folder: $root"
Write-Host ''
Write-Info 'This will:'
Write-Info '  - Stop the OCPDC Zoning server'
Write-Info '  - Remove the Windows start-up and daily backup check tasks'
Write-Info '  - Remove the office-LAN Windows Firewall rule'
Write-Info 'Your database, backups, and .env file will NOT be deleted.'
Write-Host ''

if (-not $script:AssumeYes -and -not (Confirm-Choice 'Remove this PC as the OCPDC Zoning server?' $false)) {
    Write-Host 'Cancelled.'
    exit 1
}

$node = Find-Node
$status = $null
if ($node) { $status = Get-AppStatus $node }

# ------------------------------------------------------------------ 1. final backup
if (-not $SkipBackup -and $node -and $status -and $status.database.exists) {
    Write-Step '1. Taking a final verified backup before removal'
    if (Confirm-Choice 'Take a final verified backup first (recommended when moving PCs)?' $true) {
        $code = Invoke-AppNode $node @('scripts\backup.js', '--kind', 'pre-uninstall')
        if ($code -eq 0) {
            Write-Ok 'Final backup verified.'
        } elseif ($code -eq 2) {
            Write-Note 'Final backup verified locally, but mirror copy failed.'
        } else {
            Write-Note 'Could not take a final backup (continuing with removal).'
        }
    }
}

# ------------------------------------------------------------------ 2. stop server
Write-Step '2. Stopping the server'
try {
    Stop-ZoningServer $port
    Write-Ok 'Server stopped.'
} catch {
    Write-Note "Warning while stopping server: $($_.Exception.Message)"
}

# ------------------------------------------------------------------ 3. remove tasks
Write-Step '3. Removing scheduled tasks'
foreach ($taskName in @($script:ServerTaskName, $script:CheckTaskName)) {
    $existing = Get-ScheduledTask -TaskPath $script:TaskPath -TaskName $taskName -ErrorAction SilentlyContinue
    if ($existing) {
        Unregister-ScheduledTask -TaskPath $script:TaskPath -TaskName $taskName -Confirm:$false
        Write-Ok "Removed task: $($script:TaskPath)$taskName"
    } else {
        Write-Info "Task not present: $($script:TaskPath)$taskName"
    }
}
$legacy = Get-ScheduledTask -TaskName 'OCPDC Zoning' -ErrorAction SilentlyContinue
if ($legacy) {
    $legacy | Unregister-ScheduledTask -Confirm:$false
    Write-Ok 'Removed older task: \OCPDC Zoning'
}

# ------------------------------------------------------------------ 4. remove firewall rules
Write-Step '4. Removing Windows Firewall rules'
foreach ($ruleName in @($script:FirewallRuleName, $script:MdnsFirewallRuleName)) {
    $rule = Get-NetFirewallRule -Name $ruleName -ErrorAction SilentlyContinue
    if ($rule) {
        Remove-NetFirewallRule -Name $ruleName
        Write-Ok "Removed firewall rule: $ruleName"
    } else {
        Write-Info "Firewall rule not present: $ruleName"
    }
}

# ------------------------------------------------------------------ 5. summary
Write-Host ''
Write-Host '==============================================================' -ForegroundColor Green
Write-Host 'This PC is no longer configured as the OCPDC Zoning server.'
Write-Host ''
Write-Host 'Your data was kept safely on disk:'
if ($status) {
    Write-Host "  Database:  $($status.paths.dbPath)"
    Write-Host "  Backups:   $($status.paths.backupDir)"
    if ($status.paths.backupMirrorDir) {
        Write-Host "  Mirror:    $($status.paths.backupMirrorDir)"
    }
} else {
    Write-Host "  Data dir:  $(Join-Path $root 'data')"
}
Write-Host '  Settings:  .env (if present)'
Write-Host ''
Write-Host 'To move to a new server PC, copy a verified backup from the folder'
Write-Host 'above and run deploy\windows\restore.ps1 on the new PC.'
Write-Host '==============================================================' -ForegroundColor Green
Write-Host ''
exit 0

<#
.SYNOPSIS
  Put a verified backup back as the live database.

.DESCRIPTION
  Stops the server, restores the chosen snapshot with scripts\restore.js
  (which verifies the file, keeps a pre-restore copy of the current database
  and removes stale -wal/-shm files), starts the server again and waits for
  the health check. Without -File it lists the newest backups to choose from.

.PARAMETER File
  Backup file to restore (a zoning-laoag-*.db file).

.PARAMETER Yes
  Do not ask for confirmation.
#>
[CmdletBinding()]
param(
    [string]$File = '',
    [switch]$Yes
)

. (Join-Path $PSScriptRoot 'common.ps1')
Assert-Admin $PSCommandPath $PSBoundParameters
$script:AssumeYes = [bool]$Yes
$node = Assert-Node
$port = Get-AppPort

Write-Host ''
Write-Host 'OCPDC Zoning - restore a backup' -ForegroundColor Cyan

$status = Get-AppStatus $node
if (-not $status) { Stop-WithError 'Could not read the settings (node scripts\server-status.js failed).' }

if (-not $File) {
    $candidates = @()
    foreach ($folder in @($status.paths.backupDir, $status.paths.backupMirrorDir)) {
        if ($folder -and (Test-Path $folder)) {
            $candidates += @(Get-ChildItem -Path $folder -Filter 'zoning-laoag-*.db' -File)
        }
    }
    $candidates = @($candidates | Sort-Object LastWriteTime -Descending | Select-Object -First 15)
    if ($candidates.Count -eq 0) { Stop-WithError "No backups found in $($status.paths.backupDir)." }
    Write-Host ''
    for ($i = 0; $i -lt $candidates.Count; $i++) {
        $item = $candidates[$i]
        Write-Host ("  {0,2}. {1:yyyy-MM-dd HH:mm}  {2,8:N1} MB  {3}" -f ($i + 1), $item.LastWriteTime, ($item.Length / 1MB), $item.FullName)
    }
    Write-Host ''
    $choice = Read-Host '   Number of the backup to restore (Enter to cancel)'
    if ([string]::IsNullOrWhiteSpace($choice)) { Write-Host 'Cancelled.'; exit 1 }
    $index = 0
    if (-not [int]::TryParse($choice, [ref]$index) -or $index -lt 1 -or $index -gt $candidates.Count) { Stop-WithError 'Not a number from the list.' }
    $File = $candidates[$index - 1].FullName
}

if (-not (Test-Path $File)) { Stop-WithError "No file at $File" }
$File = (Resolve-Path $File).Path

Write-Host ''
Write-Host "   Replace the live database:  $($status.paths.dbPath)" -ForegroundColor Yellow
Write-Host "   with the backup:            $File" -ForegroundColor Yellow
Write-Host '   Everyone will be signed out and work saved after that backup is set aside (a pre-restore copy is kept).'
if (-not $script:AssumeYes) {
    $typed = Read-Host '   Type RESTORE to continue'
    if ($typed.Trim().ToUpper() -ne 'RESTORE') { Write-Host 'Cancelled.'; exit 1 }
}

Write-Step 'Stopping the server'
try {
    Stop-ZoningServer $port
    Write-Ok 'Server stopped.'
} catch {
    Stop-WithError $_.Exception.Message
}

Write-Step 'Restoring'
$code = Invoke-AppNode $node @('scripts\restore.js', $File, '--yes')
if ($code -eq 0) { Write-Ok 'Backup restored and verified.' }
else { Write-Bad 'The restore did not complete; the live database was left as it was (see above).' }

Write-Step 'Starting the server'
try {
    Start-ZoningServer
} catch {
    Stop-WithError $_.Exception.Message
}
$health = Wait-Health $port 90
if ($health) {
    Write-Ok 'Server is up.'
} else {
    Write-Bad 'The server did not come back within 90 seconds.'
    Show-LogTail
    exit 1
}
Write-Host ''
if ($code -ne 0) { exit $code }
Write-Host 'Done. Ask staff to sign in again and check the most recent records.' -ForegroundColor Green
Write-Host ''

<#
.SYNOPSIS
  Take a verified backup now (same as Settings > Back up now).

.DESCRIPTION
  Safe while the server is running. The snapshot is integrity-checked before it
  counts, copied to BACKUP_MIRROR_DIR only after it passes, and recorded in the
  audit log.
#>
[CmdletBinding()]
param()

. (Join-Path $PSScriptRoot 'common.ps1')
Assert-Admin $PSCommandPath $PSBoundParameters
$node = Assert-Node

Write-Host ''
Write-Host 'OCPDC Zoning - backup now' -ForegroundColor Cyan
$code = Invoke-AppNode $node @('scripts\backup.js', '--kind', 'manual')
switch ($code) {
    0 { Write-Ok 'Backup done and verified.' }
    2 { Write-Note 'Backup verified, but the copy to the mirror location failed. Check that the drive is connected.' }
    default { Write-Bad 'Backup was not completed (see the message above).' }
}
Write-Host ''
exit $code

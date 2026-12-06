<#
.SYNOPSIS
  Unattended backup verification check (run by Task Scheduler).

.DESCRIPTION
  Verifies that the newest backup (and mirror copy, if configured) exists,
  is recent, and passes SQLite's PRAGMA integrity_check. Also checks whether
  the server answers /api/health. Appends a summary line to
  data\logs\backup-check.log and writes to the Windows Application Event Log.

  Exits 0 when everything is healthy, 1 when any problem is found.
#>
[CmdletBinding()]
param()

. (Join-Path $PSScriptRoot 'common.ps1')
$root = $script:AppRoot
$port = Get-AppPort
$stamp = Get-Date -Format 'yyyy-MM-dd HH:mm:ss'

$logDir = Join-Path $root 'data\logs'
$dataDirSetting = Get-EnvValue 'DATA_DIR' ''
if ($dataDirSetting) {
    $logDir = Join-Path ([IO.Path]::GetFullPath((Join-Path $root $dataDirSetting))) 'logs'
}
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$logFile = Join-Path $logDir 'backup-check.log'

$problems = New-Object System.Collections.Generic.List[string]
$details = ''

$node = Find-Node
if (-not $node) {
    $problems.Add('Node.js was not found.')
} else {
    $status = Get-AppStatus $node -Verify
    if (-not $status) {
        $problems.Add('scripts\server-status.js failed to run.')
    } else {
        if ($status.problems) {
            foreach ($p in @($status.problems)) {
                if ($p) { $problems.Add([string]$p) }
            }
        }
        $newest = $status.backups.folder.newest
        if ($newest) {
            $details = "newest=$($newest.name) age=$($newest.ageHours)h integrity=$($newest.integrity)"
        } else {
            $details = 'newest=none'
        }
        if ($status.backups.mirror -and $status.backups.mirror.newest) {
            $m = $status.backups.mirror.newest
            $details += " mirror=$($m.name)($($m.integrity))"
        }
    }
}

$health = Test-Health $port
if (-not ($health -and $health.ok)) {
    $problems.Add("Server is not answering on http://127.0.0.1:$port/api/health.")
}

if ($problems.Count -eq 0) {
    $line = "$stamp [OK] $details"
    Add-Content -Path $logFile -Value $line -Encoding UTF8
    Write-ZoningEvent 'Information' 1000 "OCPDC Zoning backup check passed. $details"
    Write-Ok $line
    exit 0
} else {
    $joined = ($problems -join '; ')
    $line = "$stamp [FAIL] $joined"
    Add-Content -Path $logFile -Value $line -Encoding UTF8
    Write-ZoningEvent 'Error' 1001 "OCPDC Zoning backup check found problems: $joined"
    Write-Bad $line
    exit 1
}

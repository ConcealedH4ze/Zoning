<#
.SYNOPSIS
  Update OCPDC Zoning safely, with automatic rollback if the new version fails.

.DESCRIPTION
  1. Takes a verified pre-update backup (if a database exists).
  2. Stops the server.
  3. Updates the program files from git (default) or from a folder (-From).
  4. Installs libraries (if package-lock.json changed) and builds the screens.
  5. Starts the server and waits for /api/health.
  6. If anything fails, puts the previous code and pre-update database back
     and restarts the server.

.PARAMETER From
  Optional folder (for example a USB copy) containing the new program files.
  When omitted, runs "git pull --ff-only" in the app folder.

.PARAMETER Yes
  Skip the confirmation prompt.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File deploy\windows\update.ps1
  powershell -ExecutionPolicy Bypass -File deploy\windows\update.ps1 -From E:\zoning-release
#>
[CmdletBinding()]
param(
    [string]$From = '',
    [switch]$Yes
)

. (Join-Path $PSScriptRoot 'common.ps1')
Assert-Admin $PSCommandPath $PSBoundParameters
$script:AssumeYes = [bool]$Yes
$root = $script:AppRoot
$node = Assert-Node
$port = Get-AppPort

Write-Host ''
Write-Host 'OCPDC Zoning - update' -ForegroundColor Cyan
Write-Host "Folder: $root"

# ------------------------------------------------------------------ 1. preflight
Write-Step '1. Checking update source'

$useGit = [string]::IsNullOrWhiteSpace($From)
$prevCommit = $null
$rollbackDir = $null

if ($useGit) {
    $git = Get-Command 'git.exe' -ErrorAction SilentlyContinue
    if (-not $git) { Stop-WithError 'git was not found. Install Git or pass -From <folder>.' }
    if (-not (Test-Path (Join-Path $root '.git'))) { Stop-WithError 'This folder is not a git repository. Pass -From <folder> instead.' }
    Push-Location $root
    try {
        $dirty = Get-NativeOutput 'git.exe' @('status', '--porcelain')
        if ($script:LastNativeExit -ne 0) { Stop-WithError 'git status failed.' }
        if ($dirty -and $dirty.Trim()) {
            Stop-WithError "Local uncommitted changes exist in $root. Commit or stash them before updating."
        }
        $prevCommit = (Get-NativeOutput 'git.exe' @('rev-parse', 'HEAD')).Trim()
        if ($script:LastNativeExit -ne 0 -or -not $prevCommit) { Stop-WithError 'Could not read current git commit.' }
    } finally {
        Pop-Location
    }
    Write-Ok "Git repository is clean (current commit $($prevCommit.Substring(0, [Math]::Min(7, $prevCommit.Length))))."
} else {
    if (-not (Test-Path $From)) { Stop-WithError "Source folder not found: $From" }
    $From = (Resolve-Path $From).Path
    foreach ($required in @('package.json', 'package-lock.json', 'server\index.js')) {
        if (-not (Test-Path (Join-Path $From $required))) {
            Stop-WithError "Source folder $From is missing $required."
        }
    }
    Write-Ok "Updating from folder: $From"
}

if (-not (Confirm-Choice 'Take a backup, stop the server, and apply the update now?' $true)) {
    Write-Host 'Cancelled.'
    exit 1
}

# ------------------------------------------------------------------ 2. pre-update backup
Write-Step '2. Taking a verified pre-update backup'

$preUpdateBackup = $null
$status = Get-AppStatus $node
if ($status -and $status.database.exists) {
    Push-Location $root
    try {
        $raw = Get-NativeOutput $node @('--no-warnings', 'scripts\backup.js', '--kind', 'pre-update', '--json')
        $backupCode = $script:LastNativeExit
    } finally {
        Pop-Location
    }
    if ($backupCode -ne 0 -and $backupCode -ne 2) {
        Stop-WithError "Pre-update backup failed (exit $backupCode). Update aborted before making any changes."
    }
    try {
        $parsed = $raw | ConvertFrom-Json
        $preUpdateBackup = $parsed.backup.path
    } catch {
        Stop-WithError 'Pre-update backup output could not be read. Update aborted.'
    }
    if ($backupCode -eq 2) {
        Write-Note "Backup verified at $preUpdateBackup, but the mirror copy failed."
    } else {
        Write-Ok "Backup verified: $preUpdateBackup"
    }
} else {
    Write-Info 'No database exists yet; skipping pre-update backup.'
}

# ------------------------------------------------------------------ 3. save rollback copy (folder mode)
if (-not $useGit) {
    Write-Step '3. Saving current program files for rollback'
    $rollbackDir = Join-Path $env:TEMP ("ocpdc-rollback-" + (Get-Stamp))
    try {
        Copy-ProgramFiles -From $root -To $rollbackDir
        Write-Ok "Rollback copy saved to $rollbackDir"
    } catch {
        Stop-WithError "Could not create rollback copy: $($_.Exception.Message)"
    }
}

# ------------------------------------------------------------------ 4. stop, apply, build, start
$updateError = $null
$serverStopped = $false

try {
    Write-Step 'Stopping the server'
    Stop-ZoningServer $port
    $serverStopped = $true
    Write-Ok 'Server stopped.'

    Write-Step 'Applying update'
    if ($useGit) {
        Push-Location $root
        try {
            $pullCode = Invoke-Native 'git.exe' @('pull', '--ff-only')
            if ($pullCode -ne 0) { throw "git pull --ff-only failed (exit $pullCode)." }
        } finally {
            Pop-Location
        }
        Write-Ok 'Pulled latest commits.'
    } else {
        Copy-ProgramFiles -From $From -To $root
        Write-Ok 'Copied updated program files.'
    }

    Write-Step 'Installing libraries and building screens'
    Install-AppDependencies $node
    Invoke-AppBuild $node

    Write-Step 'Starting the updated server'
    Start-ZoningServer
    $health = Wait-Health $port 90
    if (-not $health) {
        Show-LogTail 40
        throw "The updated server did not answer on port $port within 90 seconds."
    }
    Write-Ok "Updated server is healthy (uptime $($health.uptimeSeconds) s)."
} catch {
    $updateError = $_.Exception.Message
}

# ------------------------------------------------------------------ 5. rollback on failure
if ($updateError) {
    Write-Host ''
    Write-Bad "Update failed: $updateError"
    Write-Step 'Rolling back to the previous version'

    try {
        Stop-ZoningServer $port
    } catch {
        Write-Note "Could not stop server cleanly before rollback: $($_.Exception.Message)"
    }

    try {
        if ($useGit -and $prevCommit) {
            Push-Location $root
            try {
                $resetCode = Invoke-Native 'git.exe' @('reset', '--hard', $prevCommit)
                if ($resetCode -ne 0) { throw "git reset --hard $prevCommit failed." }
            } finally {
                Pop-Location
            }
            Write-Ok "Restored git commit $prevCommit."
        } elseif ($rollbackDir -and (Test-Path $rollbackDir)) {
            Copy-ProgramFiles -From $rollbackDir -To $root
            Write-Ok 'Restored previous program files.'
        }

        if ($preUpdateBackup -and (Test-Path $preUpdateBackup)) {
            Write-Info "Restoring pre-update database from $preUpdateBackup..."
            $restoreCode = Invoke-AppNode $node @('scripts\restore.js', $preUpdateBackup, '--yes')
            if ($restoreCode -ne 0) { throw "Database restore failed (exit $restoreCode)." }
            Write-Ok 'Pre-update database restored.'
        }

        Install-AppDependencies $node
        Invoke-AppBuild $node
        Start-ZoningServer
        $rbHealth = Wait-Health $port 90
        if ($rbHealth) {
            Write-Ok 'Rollback complete. The previous version is running and healthy.'
        } else {
            Write-Bad 'Rollback finished, but the server did not answer within 90 seconds. Check data\logs\server.log.'
            Show-LogTail 40
        }
    } catch {
        Write-Bad "Rollback encountered an error: $($_.Exception.Message)"
        if ($preUpdateBackup) { Write-Info "Your verified pre-update backup is safe at: $preUpdateBackup" }
    } finally {
        if ($rollbackDir -and (Test-Path $rollbackDir)) {
            Remove-Item -Recurse -Force $rollbackDir -ErrorAction SilentlyContinue
        }
    }
    Write-Host ''
    exit 1
}

if ($rollbackDir -and (Test-Path $rollbackDir)) {
    Remove-Item -Recurse -Force $rollbackDir -ErrorAction SilentlyContinue
}

Write-Host ''
Write-Host 'Update complete.' -ForegroundColor Green
Write-Host ''
exit 0

# Shared helpers for the OCPDC Zoning Windows scripts. Dot-source this file:
#   . (Join-Path $PSScriptRoot 'common.ps1')
# Windows PowerShell 5.1 compatible. Keep this file ASCII-only.

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 2

$script:AppRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$script:TaskPath = '\OCPDC\'
$script:ServerTaskName = 'OCPDC Zoning Server'
$script:CheckTaskName = 'OCPDC Zoning Backup Check'
$script:EventSource = 'OCPDC Zoning'
$script:FirewallRuleName = 'OCPDC-Zoning-LAN'
$script:MdnsFirewallRuleName = 'OCPDC-Zoning-mDNS'
$script:DefaultMdnsHost = 'ocpdczoning.local'
$script:LocalServiceSid = 'S-1-5-19'
$script:SystemSid = 'S-1-5-18'
$script:AdminsSid = 'S-1-5-32-544'
$script:AssumeYes = $false
$script:LastNativeExit = 0

# ---------------------------------------------------------------- output

function Write-Step([string]$Text) { Write-Host ''; Write-Host "== $Text" -ForegroundColor Cyan }
function Write-Ok([string]$Text) { Write-Host "   [ok]   $Text" -ForegroundColor Green }
function Write-Info([string]$Text) { Write-Host "          $Text" }
function Write-Note([string]$Text) { Write-Host "   [warn] $Text" -ForegroundColor Yellow }
function Write-Bad([string]$Text) { Write-Host "   [FAIL] $Text" -ForegroundColor Red }

function Stop-WithError([string]$Text) {
    Write-Host ''
    Write-Bad $Text
    Write-Host ''
    exit 1
}

function Confirm-Choice([string]$Question, [bool]$DefaultYes = $true) {
    if ($script:AssumeYes) { return $DefaultYes }
    $hint = '[y/N]'
    if ($DefaultYes) { $hint = '[Y/n]' }
    $answer = Read-Host "   $Question $hint"
    if ([string]::IsNullOrWhiteSpace($answer)) { return $DefaultYes }
    return $answer.Trim().ToLower().StartsWith('y')
}

# ---------------------------------------------------------------- elevation

function Test-IsAdmin {
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $principal = New-Object Security.Principal.WindowsPrincipal($identity)
    return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

# Re-launch the calling script elevated (UAC prompt) when it is not already.
function Assert-Admin([string]$ScriptPath, [hashtable]$Bound) {
    if (Test-IsAdmin) { return }
    Write-Host 'This needs administrator rights. Windows will ask for permission...' -ForegroundColor Yellow
    $argList = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-NoExit', '-File', "`"$ScriptPath`"")
    foreach ($key in $Bound.Keys) {
        $value = $Bound[$key]
        if ($value -is [System.Management.Automation.SwitchParameter]) {
            if ($value.IsPresent) { $argList += "-$key" }
        } else {
            $argList += "-$key"
            $argList += "`"$value`""
        }
    }
    try {
        Start-Process -FilePath 'powershell.exe' -Verb RunAs -ArgumentList $argList | Out-Null
    } catch {
        Stop-WithError 'Administrator permission was not given.'
    }
    exit 0
}

# ---------------------------------------------------------------- .env

function Get-EnvFilePath { return (Join-Path $script:AppRoot '.env') }

function Read-EnvFile {
    $values = @{}
    $file = Get-EnvFilePath
    if (-not (Test-Path $file)) { return $values }
    foreach ($line in [IO.File]::ReadAllLines($file, [Text.Encoding]::UTF8)) {
        if ($line -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$') {
            $value = $Matches[2].Trim()
            if ($value.Length -ge 2 -and (($value.StartsWith('"') -and $value.EndsWith('"')) -or ($value.StartsWith("'") -and $value.EndsWith("'")))) {
                $value = $value.Substring(1, $value.Length - 2)
            }
            $values[$Matches[1]] = $value
        }
    }
    return $values
}

function Get-EnvValue([string]$Name, [string]$Default = '') {
    $values = Read-EnvFile
    if ($values.ContainsKey($Name) -and $values[$Name] -ne '') { return $values[$Name] }
    return $Default
}

# Set NAME=value, replacing the first active or commented line for NAME.
function Set-EnvValue([string]$Name, [string]$Value) {
    $file = Get-EnvFilePath
    $lines = New-Object System.Collections.Generic.List[string]
    if (Test-Path $file) { $lines.AddRange([IO.File]::ReadAllLines($file, [Text.Encoding]::UTF8)) }
    $done = $false
    for ($i = 0; $i -lt $lines.Count; $i++) {
        if ($lines[$i] -match "^\s*$Name\s*=") { $lines[$i] = "$Name=$Value"; $done = $true; break }
    }
    if (-not $done) {
        for ($i = 0; $i -lt $lines.Count; $i++) {
            if ($lines[$i] -match "^\s*#\s*$Name\s*=") { $lines[$i] = "$Name=$Value"; $done = $true; break }
        }
    }
    if (-not $done) { $lines.Add("$Name=$Value") }
    $text = ($lines -join "`r`n") + "`r`n"
    [IO.File]::WriteAllText($file, $text, (New-Object Text.UTF8Encoding($false)))
}

function Get-AppPort { return [int](Get-EnvValue 'PORT' '80') }

# ---------------------------------------------------------------- node / npm

function Find-Node {
    $command = Get-Command 'node.exe' -ErrorAction SilentlyContinue
    if ($command) { return $command.Source }
    $default = Join-Path $env:ProgramFiles 'nodejs\node.exe'
    if (Test-Path $default) { return $default }
    return $null
}

function Find-Npm([string]$Node) {
    $npm = Join-Path (Split-Path $Node -Parent) 'npm.cmd'
    if (Test-Path $npm) { return $npm }
    $command = Get-Command 'npm.cmd' -ErrorAction SilentlyContinue
    if ($command) { return $command.Source }
    return $null
}

function Get-NodeMajor([string]$Node) {
    $version = & $Node -p 'process.versions.node'
    return [int]($version.Split('.')[0])
}

function Assert-Node {
    $node = Find-Node
    if (-not $node) { Stop-WithError 'Node.js was not found. Install Node.js 24 LTS (or newer) from https://nodejs.org (the Windows .msi), then run this again.' }
    $major = Get-NodeMajor $node
    if ($major -lt 24) { Stop-WithError "Node.js $major is installed; version 24 or newer is required." }
    return $node
}

# Run a node script from the app folder; returns its exit code.
function Invoke-AppNode([string]$Node, [string[]]$Arguments) {
    Push-Location $script:AppRoot
    try {
        return (Invoke-Native $Node (@('--no-warnings') + $Arguments))
    } finally {
        Pop-Location
    }
}

# Status JSON from scripts/server-status.js (read-only, no migrations).
function Get-AppStatus([string]$Node, [switch]$Verify) {
    $arguments = @('--no-warnings', 'scripts\server-status.js', '--json')
    if ($Verify) { $arguments += '--verify' }
    Push-Location $script:AppRoot
    try {
        $json = Get-NativeOutput $Node $arguments
        if ($script:LastNativeExit -ne 0 -or -not $json) { return $null }
        return ($json | ConvertFrom-Json)
    } finally {
        Pop-Location
    }
}

# npm ci only when package-lock.json changed since the last install.
function Install-AppDependencies([string]$Node, [switch]$Force) {
    $npm = Find-Npm $Node
    if (-not $npm) { Stop-WithError 'npm was not found next to node.exe. Reinstall Node.js from https://nodejs.org.' }
    $lock = Join-Path $script:AppRoot 'package-lock.json'
    $marker = Join-Path $script:AppRoot 'node_modules\.ocpdc-lock.sha256'
    $hash = (Get-FileHash $lock -Algorithm SHA256).Hash
    if (-not $Force -and (Test-Path $marker) -and ((Get-Content $marker -Raw).Trim() -eq $hash)) {
        Write-Ok 'Libraries already match package-lock.json.'
        return
    }
    Write-Info 'Installing libraries (npm ci). This needs internet the first time...'
    Push-Location $script:AppRoot
    try {
        $code = Invoke-Native $npm @('ci', '--no-audit', '--no-fund')
        if ($code -ne 0) { throw "npm ci failed (exit $code)." }
    } finally {
        Pop-Location
    }
    Set-Content -Path $marker -Value $hash -Encoding ASCII
    Write-Ok 'Libraries installed.'
}

function Invoke-AppBuild([string]$Node) {
    $npm = Find-Npm $Node
    Write-Info 'Building the screens (npm run build)...'
    Push-Location $script:AppRoot
    try {
        $code = Invoke-Native $npm @('run', 'build')
        if ($code -ne 0) { throw "npm run build failed (exit $code)." }
    } finally {
        Pop-Location
    }
    if (-not (Test-Path (Join-Path $script:AppRoot 'dist\index.html'))) { throw 'The build did not produce dist\index.html.' }
    Write-Ok 'Screens built into dist\.'
}

# ---------------------------------------------------------------- server control

function Get-ServerTask {
    return Get-ScheduledTask -TaskPath $script:TaskPath -TaskName $script:ServerTaskName -ErrorAction SilentlyContinue
}

# node.exe processes started from this app folder (supervisor and server).
function Get-AppProcesses {
    $root = $script:AppRoot.ToLower()
    $found = @()
    foreach ($process in (Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue)) {
        $line = [string]$process.CommandLine
        if (-not $line) { continue }
        $lower = $line.ToLower()
        if ($lower.Contains($root) -and ($lower.Contains('scripts\serve.js') -or $lower.Contains('server\index.js'))) { $found += $process }
    }
    return $found
}

function Get-PortOwner([int]$Port) {
    $listener = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $listener) { return $null }
    return Get-Process -Id $listener.OwningProcess -ErrorAction SilentlyContinue
}

function Test-Health([int]$Port) {
    try {
        return Invoke-RestMethod -Uri "http://127.0.0.1:$Port/api/health" -UseBasicParsing -TimeoutSec 3
    } catch {
        return $null
    }
}

function Wait-Health([int]$Port, [int]$Seconds = 60) {
    $deadline = (Get-Date).AddSeconds($Seconds)
    while ((Get-Date) -lt $deadline) {
        $health = Test-Health $Port
        if ($health -and $health.ok) { return $health }
        Start-Sleep -Seconds 2
    }
    return $null
}

function Show-LogTail([int]$Lines = 40) {
    $log = Join-Path $script:AppRoot 'data\logs\server.log'
    $values = Read-EnvFile
    if ($values.ContainsKey('DATA_DIR') -and $values['DATA_DIR']) {
        $log = Join-Path ([IO.Path]::GetFullPath((Join-Path $script:AppRoot $values['DATA_DIR']))) 'logs\server.log'
    }
    if (Test-Path $log) {
        Write-Host ''
        Write-Host "   Last lines of $log :" -ForegroundColor Yellow
        Get-Content $log -Tail $Lines | ForEach-Object { Write-Host "   | $_" }
    } else {
        Write-Info "No log file yet at $log"
    }
}

function Stop-ZoningServer([int]$Port) {
    $task = Get-ServerTask
    if ($task -and $task.State -eq 'Running') {
        Stop-ScheduledTask -TaskPath $script:TaskPath -TaskName $script:ServerTaskName
    }
    # The server shuts itself down when its supervisor goes away; give it time.
    $deadline = (Get-Date).AddSeconds(15)
    while ((Get-Date) -lt $deadline -and @(Get-AppProcesses).Count -gt 0) { Start-Sleep -Milliseconds 500 }
    foreach ($process in @(Get-AppProcesses)) {
        Write-Note "Ending leftover process $($process.ProcessId)."
        Stop-Process -Id $process.ProcessId -Force -ErrorAction SilentlyContinue
    }
    $deadline = (Get-Date).AddSeconds(10)
    while ((Get-Date) -lt $deadline -and (Get-PortOwner $Port)) { Start-Sleep -Milliseconds 500 }
    $owner = Get-PortOwner $Port
    if ($owner) {
        throw "Port $Port is still in use by $($owner.ProcessName) (PID $($owner.Id)). Close it (for example a 'npm start' window) and try again."
    }
}

function Start-ZoningServer {
    if (-not (Get-ServerTask)) { throw 'The startup task is not installed. Run setup.ps1 first.' }
    Start-ScheduledTask -TaskPath $script:TaskPath -TaskName $script:ServerTaskName
}

# ---------------------------------------------------------------- misc

function Write-ZoningEvent([string]$Type, [int]$Id, [string]$Message) {
    try {
        Write-EventLog -LogName Application -Source $script:EventSource -EntryType $Type -EventId $Id -Message $Message
    } catch {
        # The source is registered by setup.ps1; without it, the log file is enough.
    }
}

function Get-Stamp { return (Get-Date -Format 'yyyy-MM-dd-HHmmss') }

# Run a native program without PowerShell 5.1 turning its stderr into errors.
# Output goes to the console; returns the exit code.
function Invoke-Native([string]$FilePath, [string[]]$Arguments) {
    $previous = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        & $FilePath @Arguments | Out-Host
        return $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $previous
    }
}

# Same, but returns stdout as text (stderr still goes to the console).
function Get-NativeOutput([string]$FilePath, [string[]]$Arguments) {
    $previous = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        $output = & $FilePath @Arguments
        $script:LastNativeExit = $LASTEXITCODE
        return (($output | ForEach-Object { "$_" }) -join "`n")
    } finally {
        $ErrorActionPreference = $previous
    }
}

# Copy the program files (never data, .env, node_modules, .git or test output).
function Copy-ProgramFiles([string]$From, [string]$To) {
    New-Item -ItemType Directory -Force -Path $To | Out-Null
    $exclude = @()
    foreach ($name in @('data', 'node_modules', '.git', 'dist', '.test-data', 'test-results', 'playwright-report', '.freebuff', '.cloud-attachments')) {
        $exclude += (Join-Path $From $name)
        $exclude += (Join-Path $To $name)
    }
    # /E copies without ever deleting anything in the destination.
    $arguments = @($From, $To, '/E', '/XD') + $exclude + @('/XF', '.env', '/R:1', '/W:1', '/NFL', '/NDL', '/NJH', '/NP')
    $code = Invoke-Native 'robocopy.exe' $arguments
    if ($code -ge 8) { throw "Copying program files from $From failed (robocopy exit $code)." }
}

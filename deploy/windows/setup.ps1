<#
.SYNOPSIS
  Make this Windows PC the OCPDC Zoning server.

.DESCRIPTION
  Run once on the office PC that will hold the zoning database (it is safe to
  run again; it repairs and updates the setup instead of duplicating it):

    1. Checks the PC (administrator, Node.js 24+, disk space, port).
    2. Finds the office network address and warns if it can change.
    3. Creates .env from .env.example (an existing .env is kept).
    4. Installs the libraries and builds the screens.
    5. Locks the data folder to administrators and the server account.
    6. Opens the port in Windows Firewall for the office network only.
    7. Keeps the PC from sleeping and turns off Fast Startup so the
       start-up task really runs every time the PC is switched on.
    8. Registers the start-up task (runs when the PC starts, before anyone
       signs in) and a daily backup check.
    9. Starts the server and waits until it answers.

  Office staff then open http://<this-pc>:8080 in a browser. Nothing is
  installed on their PCs.

.PARAMETER BaseUrl
  Address printed in QR codes, e.g. http://192.168.1.20:8080. Defaults to this
  PC's LAN address. Only used when .env has no BASE_URL yet.

.PARAMETER MirrorDir
  Second backup location on a separate device, e.g. E:\ZoningBackups.

.PARAMETER Port
  Port to serve on (default 8080, or PORT from .env).

.PARAMETER RunAsSystem
  Run the server as LocalSystem instead of the low-privilege LocalService
  account. Only needed when Node.js is installed inside a user profile.

.PARAMETER Yes
  Accept the recommended answer to every question.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File deploy\windows\setup.ps1 -MirrorDir E:\ZoningBackups
#>
[CmdletBinding()]
param(
    [string]$BaseUrl = '',
    [string]$MirrorDir = '',
    [int]$Port = 0,
    [switch]$RunAsSystem,
    [switch]$Yes
)

. (Join-Path $PSScriptRoot 'common.ps1')
Assert-Admin $PSCommandPath $PSBoundParameters
$script:AssumeYes = [bool]$Yes
$root = $script:AppRoot

Write-Host ''
Write-Host 'OCPDC Zoning - server setup' -ForegroundColor Cyan
Write-Host "Folder: $root"

# ------------------------------------------------------------------ 1. preflight
Write-Step '1. Checking this PC'

if ($env:OS -ne 'Windows_NT') { Stop-WithError 'This script is for Windows.' }
foreach ($required in @('package.json', 'package-lock.json', 'server\index.js', 'scripts\serve.js', '.env.example')) {
    if (-not (Test-Path (Join-Path $root $required))) { Stop-WithError "$required is missing. Run this from a complete copy of the zoning folder." }
}
Write-Ok 'Running as administrator.'

if ($root -match '\\OneDrive') {
    Stop-WithError 'The zoning folder is inside OneDrive. A synced folder can corrupt the live database. Move it to a plain local folder such as C:\zoning and run setup again.'
}
if ($root -like '\\*') { Stop-WithError 'The zoning folder is on a network share. It must be on this PC''s own disk.' }
$usersRoot = Join-Path $env:SystemDrive 'Users'
if ($root.ToLower().StartsWith($usersRoot.ToLower() + '\')) {
    Write-Note "The folder is inside a user profile ($root)."
    Write-Info 'Recommended: move it to C:\zoning so it does not depend on one person''s account.'
    if (-not (Confirm-Choice 'Continue with this folder anyway?' $false)) { exit 1 }
}

$node = Assert-Node
Write-Ok "Node.js $(& $node -p 'process.versions.node') at $node"
if (-not $RunAsSystem -and $node.ToLower().StartsWith($usersRoot.ToLower() + '\')) {
    Stop-WithError "Node.js is installed inside a user profile ($node), which the server account cannot read. Install Node.js from https://nodejs.org (the .msi, for all users), or run setup with -RunAsSystem."
}

$drive = Get-PSDrive -Name $root.Substring(0, 1) -ErrorAction SilentlyContinue
if ($drive -and $drive.Free -lt 2GB) {
    Write-Note ("Only {0:N1} GB free on drive {1}:. Backups need room to grow." -f ($drive.Free / 1GB), $drive.Name)
} elseif ($drive) {
    Write-Ok ("{0:N0} GB free on drive {1}:" -f ($drive.Free / 1GB), $drive.Name)
}

if ($Port -le 0) { $Port = Get-AppPort }
$owner = Get-PortOwner $Port
$ours = @(Get-AppProcesses)
if ($owner -and -not ($ours | Where-Object { $_.ProcessId -eq $owner.Id })) {
    Stop-WithError "Port $Port is already used by $($owner.ProcessName) (PID $($owner.Id)). Close it or choose another port with -Port."
}
Write-Ok "Port $Port is available."

$legacy = Get-ScheduledTask -TaskName 'OCPDC Zoning' -ErrorAction SilentlyContinue
if ($legacy) {
    Write-Note "An older task 'OCPDC Zoning' exists (from deploy\windows-task.xml). It would start a second server."
    if (Confirm-Choice 'Remove the older task?' $true) {
        $legacy | Unregister-ScheduledTask -Confirm:$false
        Write-Ok 'Older task removed.'
    }
}

# ------------------------------------------------------------------ 2. network
Write-Step '2. Finding the office network address'

$ip = $null
$configs = @(Get-NetIPConfiguration -ErrorAction SilentlyContinue | Where-Object { $_.IPv4DefaultGateway -and $_.NetAdapter.Status -eq 'Up' })
if ($configs.Count -eq 0) {
    Write-Note 'No connected network with a router was found. Staff PCs will not reach this server until it is connected.'
} else {
    $net = $configs[0]
    $ip = @($net.IPv4Address)[0].IPAddress
    Write-Ok "$($net.InterfaceAlias): $ip"
    if ($configs.Count -gt 1) { Write-Note "More than one network is connected; using $($net.InterfaceAlias)." }

    $address = Get-NetIPAddress -IPAddress $ip -ErrorAction SilentlyContinue
    if ($address -and "$($address.PrefixOrigin)" -eq 'Dhcp') {
        Write-Note 'This address comes from the router (DHCP) and could change after a restart.'
        Write-Info 'Ask whoever manages the router to RESERVE this address for this PC.'
        Write-Info ("MAC address of this PC: {0}" -f $net.NetAdapter.MacAddress)
    } else {
        Write-Ok 'The address is fixed on this PC.'
    }

    $netProfile = Get-NetConnectionProfile -InterfaceIndex $net.InterfaceIndex -ErrorAction SilentlyContinue
    if ($netProfile -and "$($netProfile.NetworkCategory)" -eq 'Public') {
        Write-Note "Windows treats '$($netProfile.Name)' as a PUBLIC network, so office PCs would be blocked."
        if (Confirm-Choice 'Mark this office network as Private?' $true) {
            Set-NetConnectionProfile -InterfaceIndex $net.InterfaceIndex -NetworkCategory Private
            Write-Ok 'Network marked Private.'
        }
    } elseif ($netProfile) {
        Write-Ok "Network type: $($netProfile.NetworkCategory)"
    }
}

# ------------------------------------------------------------------ 3. settings
Write-Step '3. Settings file (.env)'

$envFile = Get-EnvFilePath
if (Test-Path $envFile) {
    Write-Ok '.env already exists and is kept.'
} else {
    Copy-Item (Join-Path $root '.env.example') $envFile
    Write-Ok '.env created from .env.example.'
}

if ($PSBoundParameters.ContainsKey('Port') -and $Port -gt 0) { Set-EnvValue 'PORT' "$Port" }

$mdnsHost = Get-EnvValue 'MDNS_HOST' ''
if (-not $mdnsHost) {
    $mdnsHost = $script:DefaultMdnsHost
    Set-EnvValue 'MDNS_HOST' $mdnsHost
    Write-Ok "Office LAN name set to $mdnsHost (automatic on LAN via mDNS)."
} else {
    Write-Ok "Office LAN name: $mdnsHost"
}
$defaultOfficeUrl = if ($Port -eq 80) { "http://$mdnsHost" } else { "http://${mdnsHost}:$Port" }

$currentBase = Get-EnvValue 'BASE_URL' ''
if ($currentBase -and $currentBase -notmatch '^https?://') { $currentBase = '' }
if ($BaseUrl) {
    if ($currentBase -and $currentBase -ne $BaseUrl) {
        Write-Note "BASE_URL changes from $currentBase to $BaseUrl. QR codes already printed keep the old address."
        if (-not $script:AssumeYes -and -not (Confirm-Choice 'Change it?' $false)) { $BaseUrl = $currentBase }
    }
    Set-EnvValue 'BASE_URL' $BaseUrl.TrimEnd('/')
} elseif (-not $currentBase) {
    $autoUrl = if ($mdnsHost -and $mdnsHost -notin @('0', 'off', 'none', 'false')) {
        $defaultOfficeUrl
    } elseif ($ip) {
        if ($Port -eq 80) { "http://$ip" } else { "http://${ip}:$Port" }
    } else { '' }
    if ($autoUrl) {
        Set-EnvValue 'BASE_URL' $autoUrl
        Write-Ok "BASE_URL set to $autoUrl (the address inside QR codes)."
    }
} elseif ($currentBase) {
    Write-Ok "BASE_URL is $currentBase"
    if ($ip) {
        try {
            $baseHost = ([Uri]$currentBase).Host
            if ($baseHost -match '^\d+\.\d+\.\d+\.\d+$' -and $baseHost -ne $ip) {
                Write-Note "BASE_URL points at $baseHost but this PC is $ip. QR codes will not open until they match."
            }
        } catch {
            Write-Note 'BASE_URL is not a valid address.'
        }
    }
}

if ($MirrorDir) {
    if ($MirrorDir -like '\\*') {
        Write-Note 'A network share as mirror only works if the share accepts this PC''s service account. A USB or second drive is more reliable.'
    }
    Set-EnvValue 'BACKUP_MIRROR_DIR' $MirrorDir
    Write-Ok "Backup mirror set to $MirrorDir"
}

$status = Get-AppStatus $node
if (-not $status) { Stop-WithError 'Could not read the settings (node scripts\server-status.js failed). Check .env for typos.' }
$paths = $status.paths
if (-not $paths.backupMirrorDir) {
    Write-Note 'No second backup location (BACKUP_MIRROR_DIR). Backups stay on this disk only.'
    Write-Info 'Re-run with -MirrorDir E:\ZoningBackups once a USB or second drive is available.'
} elseif ($paths.backupMirrorDir.Substring(0, 2).ToLower() -eq $paths.dataDir.Substring(0, 2).ToLower()) {
    Write-Note 'The mirror is on the same drive as the database. It will not survive that disk failing.'
}

# ------------------------------------------------------------------ 4. install
Write-Step '4. Installing libraries and building the screens'

if (@(Get-AppProcesses).Count -gt 0 -or (Get-ServerTask)) {
    Write-Info 'Stopping the running server first...'
    Stop-ZoningServer $Port
    Write-Ok 'Server stopped.'
}
try {
    Install-AppDependencies $node
    Invoke-AppBuild $node
} catch {
    Stop-WithError $_.Exception.Message
}

# ------------------------------------------------------------------ 5. folders
Write-Step '5. Folder permissions'

$me = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$serviceSid = $script:LocalServiceSid
$serviceName = 'LocalService'
if ($RunAsSystem) { $serviceSid = $script:SystemSid; $serviceName = 'LocalSystem' }

function Invoke-Icacls([string[]]$Arguments) {
    # PowerShell 5.1 turns native stderr into terminating errors under 'Stop'.
    $previous = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        $output = & icacls.exe @Arguments 2>&1 | Out-String
        $code = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $previous
    }
    if ($code -ne 0) { throw "icacls $($Arguments -join ' ') failed: $output" }
}

# Read-only for the server account on the program folder.
if (-not $RunAsSystem) {
    Invoke-Icacls @($root, '/grant', "*${serviceSid}:(OI)(CI)RX", '/Q')
    Write-Ok "Server account ($serviceName) can read the program folder."
}

# Data, backups and assets: administrators, SYSTEM, the person running setup, the server account.
function Lock-Folder([string]$Path) {
    New-Item -ItemType Directory -Force -Path $Path | Out-Null
    $grants = @("*$($script:SystemSid):(OI)(CI)F", "*$($script:AdminsSid):(OI)(CI)F", "*${me}:(OI)(CI)F")
    if ($serviceSid -ne $script:SystemSid) { $grants += "*${serviceSid}:(OI)(CI)M" }
    Invoke-Icacls (@($Path, '/inheritance:r', '/grant:r') + $grants + @('/Q'))
    if (Get-ChildItem -LiteralPath $Path -Force -ErrorAction SilentlyContinue | Select-Object -First 1) {
        Invoke-Icacls @((Join-Path $Path '*'), '/reset', '/T', '/C', '/Q')
    }
}

$lockTargets = @($paths.dataDir)
foreach ($extra in @($paths.backupDir, $paths.assetDir, (Split-Path $paths.dbPath -Parent))) {
    $inside = $extra.ToLower().StartsWith($paths.dataDir.ToLower().TrimEnd('\') + '\') -or $extra.ToLower() -eq $paths.dataDir.ToLower()
    if (-not $inside -and -not ($lockTargets -contains $extra)) { $lockTargets += $extra }
}
foreach ($target in $lockTargets) {
    try {
        Lock-Folder $target
        Write-Ok "Restricted: $target"
    } catch {
        Write-Note "Could not restrict $target : $($_.Exception.Message)"
    }
}
if ($paths.backupMirrorDir) {
    try {
        Lock-Folder $paths.backupMirrorDir
        Write-Ok "Restricted: $($paths.backupMirrorDir)"
    } catch {
        Write-Note "Could not set permissions on the mirror ($($paths.backupMirrorDir)). FAT/exFAT drives have no permissions; keep that drive locked away."
    }
}

# ------------------------------------------------------------------ 6. firewall
Write-Step '6. Windows Firewall'

Get-NetFirewallRule -Name $script:FirewallRuleName -ErrorAction SilentlyContinue | Remove-NetFirewallRule
New-NetFirewallRule -Name $script:FirewallRuleName -DisplayName "OCPDC Zoning (office network only, TCP $Port)" `
    -Description 'Lets office PCs on the same network open the zoning system. Created by deploy\windows\setup.ps1.' `
    -Direction Inbound -Action Allow -Protocol TCP -LocalPort $Port -RemoteAddress LocalSubnet -Profile Domain, Private | Out-Null
Write-Ok "Port $Port open to the local office network only (Private/Domain networks, same subnet)."

Get-NetFirewallRule -Name $script:MdnsFirewallRuleName -ErrorAction SilentlyContinue | Remove-NetFirewallRule
New-NetFirewallRule -Name $script:MdnsFirewallRuleName -DisplayName "OCPDC Zoning mDNS ($mdnsHost, UDP 5353)" `
    -Description 'Lets office PCs and phones resolve the friendly .local server address on the office network.' `
    -Direction Inbound -Action Allow -Protocol UDP -LocalPort 5353 -RemoteAddress LocalSubnet -Profile Domain, Private | Out-Null
Write-Ok "mDNS (UDP 5353) open to the local office network so $mdnsHost resolves automatically."

$loose = @()
try {
    $loose = @(Get-NetFirewallApplicationFilter -ErrorAction SilentlyContinue |
        Where-Object { $_.Program -like '*\node.exe' } |
        Get-NetFirewallRule -ErrorAction SilentlyContinue |
        Where-Object { "$($_.Enabled)" -eq 'True' -and "$($_.Direction)" -eq 'Inbound' -and "$($_.Action)" -eq 'Allow' -and "$($_.Profile)" -match 'Public|Any' })
} catch { $loose = @() }
if ($loose.Count -gt 0) {
    Write-Note 'Other firewall rules let node.exe accept connections on PUBLIC networks:'
    $loose | ForEach-Object { Write-Info "- $($_.DisplayName) [$($_.Profile)]" }
    if (Confirm-Choice 'Disable those rules (recommended on the server PC)?' $true) {
        $loose | Disable-NetFirewallRule
        Write-Ok 'Disabled.'
    }
}

# ------------------------------------------------------------------ 7. power
Write-Step '7. Power settings'

if (Confirm-Choice 'Keep this PC from sleeping or hibernating while plugged in?' $true) {
    & powercfg.exe /change standby-timeout-ac 0 | Out-Null
    & powercfg.exe /change hibernate-timeout-ac 0 | Out-Null
    Write-Ok 'Sleep and hibernate disabled on AC power.'
}
$powerKey = 'HKLM:\SYSTEM\CurrentControlSet\Control\Session Manager\Power'
$hiberboot = (Get-ItemProperty -Path $powerKey -Name HiberbootEnabled -ErrorAction SilentlyContinue)
if ($hiberboot -and $hiberboot.HiberbootEnabled -ne 0) {
    Write-Note 'Fast Startup is on. With it, "Shut down" is not a real restart and start-up tasks may not run.'
    if (Confirm-Choice 'Turn Fast Startup off?' $true) {
        Set-ItemProperty -Path $powerKey -Name HiberbootEnabled -Value 0 -Type DWord
        Write-Ok 'Fast Startup turned off.'
    }
} else {
    Write-Ok 'Fast Startup is off.'
}
Write-Info 'Also set "Restore on AC power loss" = Power On in the BIOS so the PC returns after a power cut.'

# ------------------------------------------------------------------ 8. tasks
Write-Step '8. Start-up task and daily backup check'

if (-not [Diagnostics.EventLog]::SourceExists($script:EventSource)) {
    New-EventLog -LogName Application -Source $script:EventSource
}
Write-Ok "Event Viewer source '$($script:EventSource)' (Windows Logs > Application)."

$account = (New-Object Security.Principal.SecurityIdentifier($serviceSid)).Translate([Security.Principal.NTAccount]).Value
$principal = New-ScheduledTaskPrincipal -UserId $account -LogonType ServiceAccount -RunLevel Limited
if ($RunAsSystem) { $principal = New-ScheduledTaskPrincipal -UserId $account -LogonType ServiceAccount -RunLevel Highest }

$serverAction = New-ScheduledTaskAction -Execute $node -Argument "`"$(Join-Path $root 'scripts\serve.js')`"" -WorkingDirectory $root
$bootTrigger = New-ScheduledTaskTrigger -AtStartup
$bootTrigger.Delay = 'PT20S'
$serverSettings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
    -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) `
    -MultipleInstances IgnoreNew -Priority 4
Register-ScheduledTask -TaskPath $script:TaskPath -TaskName $script:ServerTaskName -Action $serverAction `
    -Trigger $bootTrigger -Principal $principal -Settings $serverSettings -Force `
    -Description "OCPDC Zoning server for the City of Laoag. Starts when the PC starts, before anyone signs in. Folder: $root" | Out-Null
Write-Ok "Start-up task '$($script:TaskPath)$($script:ServerTaskName)' runs as $account when the PC starts."

$checkScript = Join-Path $PSScriptRoot 'check-backups.ps1'
$checkAction = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$checkScript`"" -WorkingDirectory $root
$checkTrigger = New-ScheduledTaskTrigger -Daily -At '8:30AM'
$checkSettings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
    -ExecutionTimeLimit (New-TimeSpan -Minutes 15) -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskPath $script:TaskPath -TaskName $script:CheckTaskName -Action $checkAction `
    -Trigger $checkTrigger -Principal $principal -Settings $checkSettings -Force `
    -Description 'Checks every morning that the newest zoning backup exists, is recent and passes an integrity check. Problems go to Event Viewer and data\logs\backup-check.log.' | Out-Null
Write-Ok 'Backup check runs every day at 8:30 AM (or at the next start if the PC was off).'

# ------------------------------------------------------------------ 9. start
Write-Step '9. Starting the server'

Start-ZoningServer
$health = Wait-Health $Port 90
if (-not $health) {
    Write-Bad "The server did not answer on port $Port within 90 seconds."
    Show-LogTail
    Write-Host ''
    Write-Info 'Fix the problem shown above, then run setup again.'
    exit 1
}
Write-Ok "Server is up (health check ok, uptime $($health.uptimeSeconds) s)."

# ------------------------------------------------------------------ 10. summary
$final = Get-AppStatus $node
if (-not $final) { $final = $status }
$addressText = if ($mdnsHost -and $mdnsHost -notin @('0', 'off', 'none', 'false')) {
    $defaultOfficeUrl
} elseif ($ip) {
    if ($Port -eq 80) { "http://$ip" } else { "http://${ip}:$Port" }
} else {
    if ($Port -eq 80) { 'http://localhost' } else { "http://localhost:$Port" }
}
$ipFallback = if ($ip) { if ($Port -eq 80) { "http://$ip" } else { "http://${ip}:$Port" } } else { '' }
$summary = @(
    "OCPDC Zoning server setup - $(Get-Date -Format 'yyyy-MM-dd HH:mm')",
    "  Open from office PCs:  $addressText$(if ($ipFallback -and $ipFallback -ne $addressText) { "  (or $ipFallback)" } else { '' })",
    "  QR code address:       $(Get-EnvValue 'BASE_URL' '(detected automatically)')",
    "  Program folder:        $root",
    "  Database:              $($final.paths.dbPath)",
    "  Backups:               $($final.paths.backupDir)",
    "  Backup mirror:         $(if ($final.paths.backupMirrorDir) { $final.paths.backupMirrorDir } else { 'not configured' })",
    "  Server log:            $(Join-Path $final.paths.logDir 'server.log')",
    "  Start-up task:         $($script:TaskPath)$($script:ServerTaskName) (as $account)",
    "  Firewall rule:         $($script:FirewallRuleName) (TCP $Port, local subnet, Private/Domain)"
)
New-Item -ItemType Directory -Force -Path $final.paths.logDir | Out-Null
$summary | Set-Content -Path (Join-Path $final.paths.logDir 'setup-summary.txt') -Encoding UTF8

Write-Host ''
Write-Host '==============================================================' -ForegroundColor Green
$summary | ForEach-Object { Write-Host $_ }
Write-Host '==============================================================' -ForegroundColor Green
Write-Host ''
Write-Host 'Next steps:'
if ($final.database.users -eq 0 -or $null -eq $final.database.users) {
    Write-Host "  1. Open $addressText and create the first (administrator) account."
} else {
    Write-Host "  1. Open $addressText and sign in."
}
Write-Host '  2. Settings > Database & backups > Back up now, then run deploy\windows\status.ps1.'
Write-Host '  3. Reserve this PC''s address in the router; check that no port forwarding points at it.'
Write-Host '  4. Restart the PC once and confirm the system comes back without anyone signing in.'
Write-Host ''

<#
.SYNOPSIS
  Install Caddy as a Windows service so the store system is reachable over LAN HTTPS.

.DESCRIPTION
  Must run as Administrator (right click PowerShell -> Run as Administrator).

  What it does:
    1. Creates C:\caddy (logs, data)
    2. Obtains caddy.exe (from -CaddyExe, or downloads the latest GitHub release)
    3. Copies Caddyfile + WinSW service wrapper from this repo
    4. Validates the config, installs and starts the service
    5. Opens TCP 443/80 on the Windows firewall
    6. Trusts the local CA on this host and exports root.crt for other devices

  After that, other devices must trust C:\caddy\root.crt before the camera works.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\scripts\caddy\install-caddy.ps1

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\scripts\caddy\install-caddy.ps1 -CaddyExe D:\downloads\caddy.exe -LanIp 192.168.1.20
#>
[CmdletBinding()]
param(
    [string]$InstallDir = 'C:\caddy',
    [string]$LanIp = '192.168.1.14',
    [string]$CaddyExe,
    [switch]$SkipFirewall,
    [switch]$SkipTrust
)

$ErrorActionPreference = 'Stop'

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
    [Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
    throw 'Administrator rights required: right click PowerShell and choose "Run as Administrator".'
}

# scripts\caddy -> scripts -> repo root
$repoRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$srcCaddyfile = Join-Path $PSScriptRoot 'Caddyfile'
$srcServiceXml = Join-Path $PSScriptRoot 'caddy-service.xml'
$srcWinsw = Join-Path $repoRoot 'scripts\service\winsw.exe'

if (-not (Test-Path $srcCaddyfile)) { throw "Caddyfile not found: $srcCaddyfile" }
if (-not (Test-Path $srcServiceXml)) { throw "Service xml not found: $srcServiceXml" }
if (-not (Test-Path $srcWinsw)) { throw "winsw.exe not found: $srcWinsw" }

function Invoke-Native {
    param([string]$FilePath, [string[]]$ArgumentList)
    & $FilePath @ArgumentList
    if ($LASTEXITCODE -ne 0) { throw "Command failed (exit $LASTEXITCODE): $FilePath $($ArgumentList -join ' ')" }
}

function Write-Utf8NoBom {
    param([string]$Path, [string]$Content)
    $enc = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($Path, $Content, $enc)
}

Write-Host '=== [1/6] Preparing directories ==='
foreach ($d in @($InstallDir, (Join-Path $InstallDir 'logs'), (Join-Path $InstallDir 'data'))) {
    if (-not (Test-Path $d)) { New-Item -ItemType Directory -Path $d -Force | Out-Null }
}

Write-Host '=== [2/6] Getting caddy.exe ==='
$targetCaddy = Join-Path $InstallDir 'caddy.exe'
if ($CaddyExe) {
    if (-not (Test-Path $CaddyExe)) { throw "caddy.exe not found: $CaddyExe" }
    Copy-Item -LiteralPath $CaddyExe -Destination $targetCaddy -Force
    Write-Host "Copied from $CaddyExe"
}
elseif (Test-Path $targetCaddy) {
    Write-Host "Reusing existing $targetCaddy"
}
else {
    Write-Host 'Downloading latest release from GitHub...'
    try {
        $rel = Invoke-RestMethod -Uri 'https://api.github.com/repos/caddyserver/caddy/releases/latest' -UseBasicParsing -TimeoutSec 60
        $asset = $rel.assets | Where-Object { $_.name -like '*windows_amd64.zip' } | Select-Object -First 1
        if (-not $asset) { throw 'windows_amd64.zip asset not found in latest release' }
        $zip = Join-Path $env:TEMP 'caddy_windows_amd64.zip'
        Invoke-WebRequest -Uri $asset.browser_download_url -OutFile $zip -UseBasicParsing -TimeoutSec 300
        $extract = Join-Path $env:TEMP 'caddy_extract'
        if (Test-Path $extract) { Remove-Item -LiteralPath $extract -Recurse -Force }
        Expand-Archive -LiteralPath $zip -DestinationPath $extract -Force
        $found = Get-ChildItem -Path $extract -Filter 'caddy.exe' -Recurse | Select-Object -First 1
        if (-not $found) { throw 'caddy.exe not found inside the downloaded archive' }
        Copy-Item -LiteralPath $found.FullName -Destination $targetCaddy -Force
        Write-Host "Downloaded $($asset.name)"
    }
    catch {
        throw ("Download failed: " + $_.Exception.Message + "`r`n" +
            "Download caddy.exe manually from https://caddyserver.com/download " +
            "(Windows amd64), then re-run with -CaddyExe <path>.")
    }
}

Write-Host '=== [3/6] Writing config and service wrapper ==='
$forwardDir = $InstallDir -replace '\\', '/'
$cfg = Get-Content -LiteralPath $srcCaddyfile -Raw
$cfg = $cfg -replace '(?m)^https://\S+ \{', "https://$LanIp {"
$cfg = $cfg -replace 'C:/caddy', $forwardDir
Write-Utf8NoBom -Path (Join-Path $InstallDir 'Caddyfile') -Content $cfg

$xml = Get-Content -LiteralPath $srcServiceXml -Raw
$xml = $xml -replace [regex]::Escape('C:\caddy'), $InstallDir
Write-Utf8NoBom -Path (Join-Path $InstallDir 'caddy-service.xml') -Content $xml

Copy-Item -LiteralPath $srcWinsw -Destination (Join-Path $InstallDir 'caddy-service.exe') -Force

Write-Host '=== [4/6] Validating config ==='
Invoke-Native -FilePath $targetCaddy -ArgumentList @('validate', '--config', (Join-Path $InstallDir 'Caddyfile'))

Write-Host '=== [5/6] Installing and starting service ==='
$svcExe = Join-Path $InstallDir 'caddy-service.exe'
$svc = Get-Service -Name 'YuanliangCaddy' -ErrorAction SilentlyContinue
if ($svc) {
    if ($svc.Status -eq 'Running') { Invoke-Native -FilePath $svcExe -ArgumentList @('stop') }
    Invoke-Native -FilePath $svcExe -ArgumentList @('uninstall')
    Start-Sleep -Seconds 3
}
Invoke-Native -FilePath $svcExe -ArgumentList @('install')
Invoke-Native -FilePath $svcExe -ArgumentList @('start')

# Wait for the admin API so that caddy trust can talk to the running instance
$ready = $false
for ($i = 0; $i -lt 20; $i++) {
    try {
        $null = Invoke-WebRequest -Uri 'http://127.0.0.1:2019/config/' -UseBasicParsing -TimeoutSec 3
        $ready = $true
        break
    }
    catch { Start-Sleep -Seconds 1 }
}
if (-not $ready) { Write-Warning 'Admin API did not answer within 20s; check C:\caddy\caddy-service.out.log' }

if (-not $SkipFirewall) {
    Write-Host '--- Opening firewall for TCP 443/80 ---'
    $rule = Get-NetFirewallRule -DisplayName 'Yuanliang Caddy HTTPS' -ErrorAction SilentlyContinue
    if (-not $rule) {
        New-NetFirewallRule -DisplayName 'Yuanliang Caddy HTTPS' -Direction Inbound -Action Allow `
            -Protocol TCP -LocalPort 443,80 | Out-Null
    }
}

Write-Host '=== [6/6] Trusting local CA on this host ==='
$rootSrc = Join-Path $InstallDir 'data\caddy\pki\authorities\local\root.crt'
$rootOut = Join-Path $InstallDir 'root.crt'
if (-not $SkipTrust) {
    try {
        Invoke-Native -FilePath $targetCaddy -ArgumentList @('trust', '--config', (Join-Path $InstallDir 'Caddyfile'))
    }
    catch {
        Write-Warning "caddy trust failed: $($_.Exception.Message)"
    }
}
if (Test-Path $rootSrc) {
    Copy-Item -LiteralPath $rootSrc -Destination $rootOut -Force
    Write-Host "Root certificate exported to $rootOut"
}
else {
    Write-Warning "Root certificate not found at $rootSrc (it appears on first request)."
}

Write-Host ''
Write-Host 'Done. Next steps:'
Write-Host "  1. On this host open https://$LanIp (no warning expected)."
Write-Host "  2. Copy $rootOut to every other device and trust it:"
Write-Host '     - Windows: run scripts\caddy\trust-ca.ps1 as Administrator'
Write-Host '     - iPhone : install the profile, then Settings > General > About > Certificate Trust Settings > enable'
Write-Host '     - Android: Settings > Security > Encryption and credentials > Install a certificate > CA certificate'
Write-Host '  3. The app keeps working on http://<ip>:3000 as before; https://<ip> is the one that allows the camera.'
Write-Host ''
Write-Host 'Uninstall:'
Write-Host "  $svcExe stop; $svcExe uninstall"
Write-Host "  Remove-NetFirewallRule -DisplayName 'Yuanliang Caddy HTTPS'"

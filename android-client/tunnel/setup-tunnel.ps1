param(
    [string]$TunnelName = "yuanliang-store",
    [string]$Hostname = "app.yuanliangkeji.us.ci",
    [string]$LocalUrl = "http://127.0.0.1:3000",
    [switch]$InstallService
)

# Fixed Cloudflare Tunnel for the store app.
# Usage: powershell -ExecutionPolicy Bypass -File setup-tunnel.ps1
#        powershell -ExecutionPolicy Bypass -File setup-tunnel.ps1 -InstallService   (run as admin)

$ErrorActionPreference = "Stop"
$cf = "D:\android-build\cloudflared.exe"
$cfgDir = Join-Path $env:USERPROFILE ".cloudflared"

if (-not (Test-Path $cf)) { throw "cloudflared not found: $cf" }
if (-not (Test-Path $cfgDir)) { New-Item -ItemType Directory -Path $cfgDir | Out-Null }

Write-Host "=== [1/5] Login (browser opens, pick the zone) ==="
& $cf tunnel login
if ($LASTEXITCODE -ne 0) { throw "tunnel login failed" }

Write-Host "=== [2/5] Create tunnel: $TunnelName ==="
& $cf tunnel create $TunnelName
if ($LASTEXITCODE -ne 0) { Write-Host "create returned non-zero; maybe the tunnel already exists, continuing." }

$list = & $cf tunnel list --output json | ConvertFrom-Json
$t = $list | Where-Object { $_.name -eq $TunnelName } | Select-Object -First 1
if (-not $t) { throw "tunnel '$TunnelName' not found after create" }
$uuid = $t.id
Write-Host "tunnel uuid = $uuid"

Write-Host "=== [3/5] Route DNS: $Hostname ==="
& $cf tunnel route dns $TunnelName $Hostname
if ($LASTEXITCODE -ne 0) { throw "route dns failed (zone must already be active in Cloudflare)" }

Write-Host "=== [4/5] Write config.yml ==="
$cred = Join-Path $cfgDir "$uuid.json"
if (-not (Test-Path $cred)) { throw "credentials file missing: $cred" }

$conf = @(
    "tunnel: $uuid",
    "credentials-file: $($cred -replace '\\','/')",
    "protocol: http2",
    "originRequest:",
    "  connectTimeout: 30s",
    "ingress:",
    "  - hostname: $Hostname",
    "    service: $LocalUrl",
    "  - service: http_status:404"
)
$confPath = Join-Path $cfgDir "config.yml"
Set-Content -Path $confPath -Value $conf -Encoding ASCII
Write-Host "wrote $confPath"

Write-Host "=== [5/5] Service install ==="
if ($InstallService) {
    & $cf service install
    if ($LASTEXITCODE -ne 0) { throw "service install failed (run this script as Administrator)" }
    Write-Host "Service installed. Start it with: Start-Service cloudflared"
} else {
    Write-Host "Skipped. To install as a Windows service, re-run as Administrator with -InstallService"
    Write-Host "For a one-off foreground test: & `"$cf`" tunnel run $TunnelName"
}

Write-Host ""
Write-Host "Done. Public URL: https://$Hostname"

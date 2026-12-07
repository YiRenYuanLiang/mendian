<#
.SYNOPSIS
  Trust the Caddy local CA on a Windows client so https://<store-ip> has no warning
  and the browser treats the page as a secure context (camera allowed).

.DESCRIPTION
  Run as Administrator on every Windows PC that should use camera scanning.
  Copy root.crt from the store host (C:\caddy\root.crt) to this machine first,
  or pass a UNC path.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\trust-ca.ps1 -CertPath C:\temp\root.crt
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [string]$CertPath
)

$ErrorActionPreference = 'Stop'

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
    [Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
    throw 'Administrator rights required: right click PowerShell and choose "Run as Administrator".'
}

if (-not (Test-Path $CertPath)) { throw "Certificate not found: $CertPath" }

$before = (Get-ChildItem Cert:\LocalMachine\Root | Measure-Object).Count
& certutil.exe -addstore -f 'ROOT' $CertPath
if ($LASTEXITCODE -ne 0) { throw "certutil failed with exit code $LASTEXITCODE" }
$after = (Get-ChildItem Cert:\LocalMachine\Root | Measure-Object).Count

Write-Host ''
Write-Host "Imported into LocalMachine\Root (entries: $before -> $after)."
Write-Host 'Restart the browser, then open https://<store-ip> - the lock icon should show no warning.'
Write-Host 'Firefox uses its own store: Settings > Privacy and Security > Certificates > View Certificates > Authorities > Import.'

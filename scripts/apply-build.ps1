<#
.SYNOPSIS
  Apply a pre-built .next-prod to the running service (stop -> wait -> swap -> start).

.DESCRIPTION
  Must run as Administrator (the YuanliangApp service needs admin rights to stop).

  Why this exists: building directly into .next while the service is running fails,
  because Next.js cannot delete files that the running node process still holds.
  So the build is done into .next-prod (NEXT_DIST_DIR=.next-prod npx next build),
  and this script swaps it in after stopping the service.

  Why the wait matters: WinSW reports the service as Stopped before the node child
  process has actually released its file handles. Renaming .next at that moment
  fails with a sharing violation, the script rolls back, and the service restarts
  on the OLD build. This version therefore:
    1. records which PIDs hold the app port before stopping,
    2. waits for the service to report Stopped,
    3. waits for those node processes to really exit (force-kills them if they hang),
    4. waits for the port to be released,
    5. retries the rename for a while instead of failing on the first attempt.

  NOTE: this file is intentionally ASCII-only. It has no BOM, and Windows
  PowerShell 5.1 reads no-BOM files as ANSI, which garbles non-ASCII text.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\scripts\apply-build.ps1 -ProjectRoot "C:\path\to\project"

  -ProjectRoot must be passed explicitly when the script is launched through a
  nested powershell -File call, because $PSScriptRoot is empty in that case.
#>
[CmdletBinding()]
param(
    [string]$ServiceName = 'YuanliangApp',
    [string]$ProjectRoot = '',
    [int]$Port = 3000,
    [int]$StopTimeoutSec = 60,
    [int]$ExitTimeoutSec = 60,
    [int]$SwapTimeoutSec = 60
)

$ErrorActionPreference = 'Stop'

if ([string]::IsNullOrWhiteSpace($ProjectRoot)) {
    if (-not [string]::IsNullOrWhiteSpace($PSScriptRoot)) {
        $ProjectRoot = Split-Path -Parent $PSScriptRoot
    }
    else {
        throw 'ProjectRoot was not given and $PSScriptRoot is empty. Pass -ProjectRoot explicitly.'
    }
}

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
    [Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
    throw 'Administrator rights required: right click PowerShell and choose "Run as Administrator".'
}

$newBuild = Join-Path $ProjectRoot '.next-prod'
$currentBuild = Join-Path $ProjectRoot '.next'
$backupBuild = Join-Path $ProjectRoot '.next-old'

if (-not (Test-Path (Join-Path $newBuild 'BUILD_ID'))) {
    throw "No valid build found at $newBuild (BUILD_ID missing). Run the build first."
}

$newBuildId = (Get-Content (Join-Path $newBuild 'BUILD_ID') -Raw).Trim()
$oldBuildId = if (Test-Path (Join-Path $currentBuild 'BUILD_ID')) {
    (Get-Content (Join-Path $currentBuild 'BUILD_ID') -Raw).Trim()
}
else { '(none)' }

Write-Host "Current build : $oldBuildId"
Write-Host "New build     : $newBuildId"

# --- 1. Remember which processes hold the app port, so we can wait for them later.
$portPids = @()
try {
    $portPids = @(Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue |
        Select-Object -ExpandProperty OwningProcess -Unique)
}
catch {
    Write-Warning "Could not inspect port $Port : $($_.Exception.Message)"
}
if ($portPids.Count -gt 0) {
    Write-Host "PIDs listening on port $Port before stop: $($portPids -join ', ')"
}
else {
    Write-Host "No listener on port $Port before stop."
}

# --- 2. Stop the service and wait for it to report Stopped.
Write-Host "Stopping service $ServiceName ..."
Stop-Service -Name $ServiceName -Force
$deadline = (Get-Date).AddSeconds($StopTimeoutSec)
while ((Get-Service -Name $ServiceName).Status -ne 'Stopped' -and (Get-Date) -lt $deadline) {
    Start-Sleep -Milliseconds 500
}
if ((Get-Service -Name $ServiceName).Status -ne 'Stopped') {
    throw "Service $ServiceName did not stop within ${StopTimeoutSec}s; nothing was changed."
}
Write-Host 'Service reports Stopped.'

# --- 3. Wait for the node processes to actually exit (handles may still be held).
if ($portPids.Count -gt 0) {
    $deadline = (Get-Date).AddSeconds($ExitTimeoutSec)
    while ((Get-Date) -lt $deadline) {
        $alive = @($portPids | Where-Object { Get-Process -Id $_ -ErrorAction SilentlyContinue })
        if ($alive.Count -eq 0) { break }
        Start-Sleep -Milliseconds 500
    }

    $alive = @($portPids | Where-Object { Get-Process -Id $_ -ErrorAction SilentlyContinue })
    if ($alive.Count -gt 0) {
        Write-Warning "Process(es) still alive after ${ExitTimeoutSec}s: $($alive -join ', '). Forcing exit."
        foreach ($procId in $alive) {
            try {
                Stop-Process -Id $procId -Force -ErrorAction Stop
                Write-Host "Killed PID $procId"
            }
            catch {
                Write-Warning "Could not kill PID ${procId}: $($_.Exception.Message)"
            }
        }
        Start-Sleep -Seconds 2
    }
    else {
        Write-Host 'App node process has exited.'
    }
}

# --- 4. Wait for the port to be released.
$deadline = (Get-Date).AddSeconds(30)
while ((Get-Date) -lt $deadline) {
    $still = @(Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue)
    if ($still.Count -eq 0) { break }
    Start-Sleep -Milliseconds 500
}
$still = @(Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue)
if ($still.Count -gt 0) {
    Write-Warning "Port $Port still has a listener (PID $($still[0].OwningProcess)). Continuing anyway."
}
else {
    Write-Host "Port $Port is free."
}

# --- 5. Rename with retry, because antivirus or lingering handles can block briefly.
function Invoke-RenameWithRetry {
    param(
        [Parameter(Mandatory = $true)][string]$LiteralPath,
        [Parameter(Mandatory = $true)][string]$NewName,
        [Parameter(Mandatory = $true)][int]$TimeoutSec
    )
    $limit = (Get-Date).AddSeconds($TimeoutSec)
    $lastError = ''
    while ((Get-Date) -lt $limit) {
        try {
            Rename-Item -LiteralPath $LiteralPath -NewName $NewName -ErrorAction Stop
            return
        }
        catch {
            $lastError = $_.Exception.Message
            Start-Sleep -Seconds 1
        }
    }
    throw "Rename of '$LiteralPath' to '$NewName' failed after ${TimeoutSec}s: $lastError"
}

try {
    if (Test-Path $backupBuild) { Remove-Item -LiteralPath $backupBuild -Recurse -Force }
    if (Test-Path $currentBuild) {
        Invoke-RenameWithRetry -LiteralPath $currentBuild -NewName '.next-old' -TimeoutSec $SwapTimeoutSec
        Write-Host 'Moved current build to .next-old'
    }
    Invoke-RenameWithRetry -LiteralPath $newBuild -NewName '.next' -TimeoutSec $SwapTimeoutSec
    Write-Host 'Swapped in the new build.'
}
catch {
    Write-Warning "Swap failed: $($_.Exception.Message)"
    # Roll back so the service can still start on the previous build.
    if ((Test-Path $currentBuild) -and (Test-Path $backupBuild)) {
        Remove-Item -LiteralPath $currentBuild -Recurse -Force
    }
    if (Test-Path $backupBuild) {
        Rename-Item -LiteralPath $backupBuild -NewName '.next'
        Write-Host 'Rolled back to the previous build.'
    }
    if (Test-Path $newBuild) {
        Write-Host '.next-prod is still in place and can be retried.'
    }
    Start-Service -Name $ServiceName
    throw
}

# --- 6. Verify the swap actually landed before starting the service.
$appliedId = if (Test-Path (Join-Path $currentBuild 'BUILD_ID')) {
    (Get-Content (Join-Path $currentBuild 'BUILD_ID') -Raw).Trim()
}
else { '(missing)' }

if ($appliedId -ne $newBuildId) {
    Write-Warning "BUILD_ID mismatch after swap: expected $newBuildId, found $appliedId"
}
else {
    Write-Host "Verified .next is now $appliedId"
}

# --- 7. Start the service and smoke check.
Write-Host "Starting service $ServiceName ..."
Start-Service -Name $ServiceName
Start-Sleep -Seconds 5

$status = (Get-Service -Name $ServiceName).Status
Write-Host "Service status: $status"
if ($status -ne 'Running') {
    throw "Service is $status after start; check the service log."
}

try {
    $code = (Invoke-WebRequest -Uri "http://127.0.0.1:$Port/login" -UseBasicParsing -TimeoutSec 10).StatusCode
    Write-Host "GET /login -> $code"
    if ($code -ne 200) {
        Write-Warning "Smoke check returned $code (expected 200)."
    }
}
catch {
    Write-Warning "Smoke check failed: $($_.Exception.Message)"
}

Write-Host 'Done. The old build is kept at .next-old and can be deleted later.'

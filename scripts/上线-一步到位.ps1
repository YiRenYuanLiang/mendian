<#
.SYNOPSIS
  元良门店系统 — 生产上线一步到位（需管理员）

.DESCRIPTION
  把已经构建好的 .next-prod 切换上线：
    1. 调用 apply-build.ps1（停服 -> 备份旧构建到 .next-old -> 切换 -> 启服 -> 冒烟）
    2. 健康检查 /api/health
    3. 成功后更新 .deploy-state 并清理 .deploy-request
  失败时 apply-build.ps1 会自动回滚到旧构建并重启服务。

  前提：.next-prod 已由 Agent 构建完成（BUILD_ID 存在）。

.EXAMPLE
  右键「以管理员身份运行 PowerShell」，然后执行：
    powershell -ExecutionPolicy Bypass -File .\scripts\上线-一步到位.ps1
#>
[CmdletBinding()]
param(
    [string]$ProjectRoot = '',
    [int]$Port = 3000,
    [string]$TargetSha = 'e89643d05526983637117007ec38f30e7c68cb8f'
)

$ErrorActionPreference = 'Stop'
if ([string]::IsNullOrWhiteSpace($ProjectRoot)) {
    $ProjectRoot = Split-Path -Parent $PSScriptRoot
}

function Log($m) { Write-Host ("[{0}] {1}" -f (Get-Date -Format 'HH:mm:ss'), $m) }

# 0. 管理员检查
$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
    [Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
    throw '需要管理员权限：请右键 PowerShell -> 以管理员身份运行，再执行本脚本。'
}

$nextProd = Join-Path $ProjectRoot '.next-prod'
if (-not (Test-Path (Join-Path $nextProd 'BUILD_ID'))) {
    throw ".next-prod 未构建或缺少 BUILD_ID，请先完成构建。"
}
$newId = (Get-Content (Join-Path $nextProd 'BUILD_ID') -Raw).Trim()
Log "准备上线构建 $newId (目标提交 $($TargetSha.Substring(0,7)))"

# 1. 停服 -> 切换 -> 启服（自带回滚）
$apply = Join-Path $ProjectRoot 'scripts\apply-build.ps1'
Log "执行 apply-build.ps1（停服/切换/启服，失败自动回滚）..."
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File $apply -ProjectRoot $ProjectRoot -Port $Port
if ($LASTEXITCODE -ne 0) {
    throw "apply-build.ps1 失败（退出码 $LASTEXITCODE），已由脚本回滚到旧版本。请查看上方输出。"
}

# 2. 健康检查
Log "健康检查 /api/health ..."
$healthy = $false
for ($i = 0; $i -lt 10; $i++) {
    try {
        $r = Invoke-WebRequest -Uri "http://127.0.0.1:$Port/api/health" -UseBasicParsing -TimeoutSec 5
        if ($r.StatusCode -eq 200) { $healthy = $true; Log "健康检查通过：$($r.Content)"; break }
    } catch { }
    Start-Sleep -Seconds 2
}
if (-not $healthy) {
    throw '健康检查未通过。服务已切到新构建但健康异常，请检查 storage 日志；如需回滚，见下方说明。'
}

# 3. 记录上线状态、清理请求
Set-Content -LiteralPath (Join-Path $ProjectRoot '.deploy-state') -Value $TargetSha -Encoding UTF8 -NoNewline
$req = Join-Path $ProjectRoot '.deploy-request'
if (Test-Path $req) { Remove-Item -LiteralPath $req -Force -ErrorAction SilentlyContinue }
Log "上线完成。构建 $newId 已生效，.deploy-state 更新为 $($TargetSha.Substring(0,7))。"
Log "旧构建保留在 .next-old；如需回滚：把 .next 改名为 .next-failed、.next-old 改名为 .next，然后 Restart-Service YuanliangApp。"

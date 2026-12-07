<#
.SYNOPSIS
  元良科技门店系统 — 注册自动上线计划任务

.DESCRIPTION
  以 SYSTEM 账户每 2 分钟轮询 .deploy-request，发现新提交就自动构建并上线。
  SYSTEM 是必须的：普通用户没有权限停启 Windows 服务。

  2 分钟轮询是权衡后的选择：足够快（改完基本不用等），
  又不会在连续提交时反复触发构建。

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\scripts\register-auto-deploy-task.ps1
  powershell -ExecutionPolicy Bypass -File .\scripts\register-auto-deploy-task.ps1 -IntervalMinutes 5
  powershell -ExecutionPolicy Bypass -File .\scripts\register-auto-deploy-task.ps1 -Remove
#>
[CmdletBinding()]
param(
    [string]$TaskName = 'YuanliangAutoDeploy',
    [int]$IntervalMinutes = 2,
    [string]$ProjectRoot = '',
    [switch]$Remove
)

$ErrorActionPreference = 'Stop'

if ([string]::IsNullOrWhiteSpace($ProjectRoot)) {
    if (-not [string]::IsNullOrWhiteSpace($PSScriptRoot)) {
        $ProjectRoot = Split-Path -Parent $PSScriptRoot
    }
    else {
        throw 'ProjectRoot 未给出，且 $PSScriptRoot 为空'
    }
}

if ($Remove) {
    $t = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    if ($t) {
        Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
        Write-Host "已删除计划任务：$TaskName"
    }
    else {
        Write-Host "计划任务不存在：$TaskName"
    }
    return
}

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
    [Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
    throw '需要管理员权限：请右键 PowerShell 选「以管理员身份运行」后再执行本脚本。'
}

$deployScript = Join-Path $ProjectRoot 'scripts\auto-deploy.ps1'
if (-not (Test-Path -LiteralPath $deployScript)) { throw "未找到上线脚本：$deployScript" }

$argParts = @(
    '-NoProfile'
    '-ExecutionPolicy Bypass'
    '-File "{0}"' -f $deployScript
    '-ProjectRoot "{0}"' -f $ProjectRoot
)
$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument ($argParts -join ' ')

$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) `
    -RepetitionInterval (New-TimeSpan -Minutes $IntervalMinutes)

$settings = New-ScheduledTaskSettingsSet `
    -StartWhenAvailable `
    -AllowStartIfOnBatteries `
    -DontStopIfGoingOnBatteries `
    -MultipleInstances IgnoreNew

$principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest

$existing = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
if ($existing) { Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false }

Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger `
    -Settings $settings -Principal $principal | Out-Null

Write-Host "已注册计划任务：$TaskName"
Write-Host "  运行账户：SYSTEM（无需登录）"
Write-Host "  检查间隔：每 $IntervalMinutes 分钟"
Write-Host "  项目目录：$ProjectRoot"
Write-Host ''
Write-Host '流程：提交 → 钩子自动推送 → 写入 .deploy-request → 本任务发现后构建并上线'
Write-Host ''
Write-Host '查看上线记录：'
Write-Host "  Get-Content `"$ProjectRoot\storage\auto-deploy.log`" -Tail 30"
Write-Host '停用：'
Write-Host "  Disable-ScheduledTask -TaskName $TaskName"

<#
.SYNOPSIS
  元良科技门店系统 — 注册每日自动备份计划任务

.DESCRIPTION
  每天固定时间执行 scripts\backup-db.ps1（数据库 + 附件 + 清单 + 过期清理）。
  以管理员运行时用 SYSTEM 账户（无需登录即可执行）；否则退化为当前用户、仅登录时执行。

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\scripts\register-backup-task.ps1
  powershell -ExecutionPolicy Bypass -File .\scripts\register-backup-task.ps1 -Time 03:15 -KeepDays 60
  powershell -ExecutionPolicy Bypass -File .\scripts\register-backup-task.ps1 -Remove
#>
[CmdletBinding()]
param(
    [string]$TaskName = 'YuanliangDailyBackup',
    [string]$Time = '02:30',
    [string]$BackupDir = 'D:\backup\yuanliang',
    [int]$KeepDays = 30,
    [switch]$Remove
)

$ErrorActionPreference = 'Stop'

if ($Remove) {
    $t = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    if ($t) {
        Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
        Write-Host "已删除计划任务：$TaskName"
    } else {
        Write-Host "计划任务不存在：$TaskName"
    }
    return
}

$backupScript = Join-Path $PSScriptRoot 'backup-db.ps1'
if (-not (Test-Path $backupScript)) { throw "未找到备份脚本：$backupScript" }

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
    [Security.Principal.WindowsBuiltInRole]::Administrator)

$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument (
    "-NoProfile -ExecutionPolicy Bypass -File `"$backupScript`" -BackupDir `"$BackupDir`" -KeepDays $KeepDays")
$trigger = New-ScheduledTaskTrigger -Daily -At $Time
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries

if ($isAdmin) {
    $principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
    $mode = 'SYSTEM（无需登录）'
} else {
    # UserId 必须是完整账户名（计算机名\用户名），只给 $env:USERNAME 会报“参数错误 (UserId)”
    $account = "$env:COMPUTERNAME\$env:USERNAME"
    $principal = New-ScheduledTaskPrincipal -UserId $account -LogonType Interactive -RunLevel Limited
    $mode = "$account（仅登录时执行；建议以管理员身份重跑本脚本）"
}

$existing = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
if ($existing) { Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false }

Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -Principal $principal | Out-Null

Write-Host "已注册计划任务：$TaskName"
Write-Host "  执行时间：每天 $Time"
Write-Host "  运行账户：$mode"
Write-Host "  备份目录：$BackupDir（保留 $KeepDays 天）"
Write-Host ''
Write-Host '立即试跑一次：'
Write-Host "  Start-ScheduledTask -TaskName $TaskName"

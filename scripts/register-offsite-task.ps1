<#
.SYNOPSIS
  元良科技门店系统 — 注册异地备份同步计划任务

.DESCRIPTION
  定时执行 scripts\sync-offsite.ps1，把本机备份增量复制到移动硬盘。

  说明：
    - 移动硬盘没插时脚本不会报错，只记 SKIPPED_NO_TARGET；
      因为是增量同步，插上盘后的下一次运行会自动补齐期间缺失的所有备份集。
    - 默认每天固定时间跑一次；加 -AlsoAtLogon 会在用户登录时也跑一次，
      适合「插上硬盘后登录即同步」的习惯。
    - 加 -RunBackupFirst 会先执行 backup-db.ps1 再同步（等价于「备份 + 异地」一步到位）。

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\scripts\register-offsite-task.ps1
  powershell -ExecutionPolicy Bypass -File .\scripts\register-offsite-task.ps1 -Time 03:10 -AlsoAtLogon
  powershell -ExecutionPolicy Bypass -File .\scripts\register-offsite-task.ps1 -TargetDir E:\yuanliang-offsite -PruneTarget
  powershell -ExecutionPolicy Bypass -File .\scripts\register-offsite-task.ps1 -Remove
#>
[CmdletBinding()]
param(
    [string]$TaskName = 'YuanliangOffsiteSync',
    [string]$Time = '03:10',
    [string]$SourceDir = 'D:\backup\yuanliang',
    [string[]]$TargetDir,
    [int]$KeepDays = 180,
    [switch]$AlsoAtLogon,
    [switch]$RunBackupFirst,
    [switch]$VerifyExisting,
    [switch]$Repair,
    [switch]$PruneTarget,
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

$syncScript = Join-Path $PSScriptRoot 'sync-offsite.ps1'
if (-not (Test-Path -LiteralPath $syncScript)) { throw "未找到同步脚本：$syncScript" }

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
    [Security.Principal.WindowsBuiltInRole]::Administrator)

# 拼参数
$argParts = @(
    '-NoProfile'
    '-ExecutionPolicy Bypass'
    '-File "{0}"' -f $syncScript
    '-SourceDir "{0}"' -f $SourceDir
    '-KeepDays {0}' -f $KeepDays
)
if ($TargetDir -and $TargetDir.Count -gt 0) {
    foreach ($t in $TargetDir) { $argParts += '-TargetDir "{0}"' -f $t }
}
if ($RunBackupFirst) { $argParts += '-RunBackupFirst' }
if ($VerifyExisting) { $argParts += '-VerifyExisting' }
if ($Repair) { $argParts += '-Repair' }
if ($PruneTarget) { $argParts += '-PruneTarget' }

$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument ($argParts -join ' ')

$triggers = @(New-ScheduledTaskTrigger -Daily -At $Time)
$logonTriggerAdded = $false
if ($AlsoAtLogOn) {
    # 「用户登录时」触发器需要管理员权限，非管理员注册会直接报「拒绝访问」
    if ($isAdmin) {
        $triggers += New-ScheduledTaskTrigger -AtLogOn
        $logonTriggerAdded = $true
    } else {
        Write-Warning '「用户登录时」触发器需要管理员权限，当前非管理员运行，已跳过该触发器（仅保留每日定时）。请以管理员身份重跑本脚本。'
    }
}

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

Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $triggers -Settings $settings -Principal $principal | Out-Null

Write-Host "已注册计划任务：$TaskName"
Write-Host "  执行时间：每天 $Time$(if ($logonTriggerAdded) { ' + 用户登录时' } else { '' })"
Write-Host "  运行账户：$mode"
Write-Host "  源目录：  $SourceDir"
if ($TargetDir -and $TargetDir.Count -gt 0) {
    Write-Host "  目标目录：$($TargetDir -join ', ')"
} else {
    Write-Host '  目标目录：自动识别可移动磁盘下的 yuanliang-offsite'
}
Write-Host "  目标保留：$KeepDays 天$(if ($PruneTarget) { '（自动清理）' } else { '（不自动清理）' })"
Write-Host ''
Write-Host '提示：移动硬盘没插时不会报错，插上后的下一次运行会自动补齐缺失的备份集。'
Write-Host ''
Write-Host '立即试跑一次：'
Write-Host "  Start-ScheduledTask -TaskName $TaskName"
Write-Host '查看最近结果：'
Write-Host "  Get-Content `"$SourceDir\offsite-sync.log`" -Tail 30"

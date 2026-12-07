<#
.SYNOPSIS
  元良科技门店系统 — 卸载 Windows 服务（Web 应用 + PostgreSQL）

.DESCRIPTION
  必须以管理员身份运行。只卸载服务注册，不会删除数据库数据目录、附件目录或项目文件。

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\scripts\uninstall-service.ps1
#>
[CmdletBinding()]
param(
    [string]$PgBin = 'D:\yuanliang\postgres\pg17\bin',
    [string]$PgServiceName = 'YuanliangPostgres',
    [string]$AppServiceName = 'YuanliangApp'
)

$ErrorActionPreference = 'Stop'

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
    [Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
    throw '需要管理员权限：请右键 PowerShell 选择「以管理员身份运行」，再执行本脚本。'
}

$serviceDir = Join-Path $PSScriptRoot 'service'

# ---------- Web 应用 ----------
$appSvc = Get-Service -Name $AppServiceName -ErrorAction SilentlyContinue
if ($appSvc) {
    Write-Host "停止并卸载 Web 应用服务：$AppServiceName"
    if ($appSvc.Status -ne 'Stopped') { Stop-Service -Name $AppServiceName -Force }
    $svcExe = Join-Path $serviceDir "$AppServiceName.exe"
    if (Test-Path $svcExe) {
        & $svcExe uninstall
    } else {
        sc.exe delete $AppServiceName | Out-Null
    }
} else {
    Write-Host "Web 应用服务未安装：$AppServiceName"
}

# ---------- PostgreSQL ----------
$pgSvc = Get-Service -Name $PgServiceName -ErrorAction SilentlyContinue
if ($pgSvc) {
    Write-Host "停止并卸载 PostgreSQL 服务：$PgServiceName"
    if ($pgSvc.Status -ne 'Stopped') { Stop-Service -Name $PgServiceName -Force }
    $pgCtl = Join-Path $PgBin 'pg_ctl.exe'
    if (Test-Path $pgCtl) {
        & $pgCtl unregister -N $PgServiceName
    } else {
        sc.exe delete $PgServiceName | Out-Null
    }
} else {
    Write-Host "PostgreSQL 服务未安装：$PgServiceName"
}

Write-Host ''
Write-Host '卸载完成。数据目录、附件目录与项目文件均未改动。'
Get-Service -Name $PgServiceName, $AppServiceName -ErrorAction SilentlyContinue |
    Select-Object Name, Status | Format-Table -AutoSize

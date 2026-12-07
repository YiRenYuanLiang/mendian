<#
.SYNOPSIS
  元良科技门店系统 — 从 pg_dump 自定义格式归档恢复数据库

.DESCRIPTION
  恢复到指定目标库（默认 yuanliang_restore_test，不会碰生产库）。
  恢复前会断开目标库连接并重建该库；生产库名需显式加 -AllowOverwriteProduction。

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\scripts\restore-db.ps1 -BackupFile D:\backup\yuanliang\backup-20261205-210000\yuanliang-20261205-210000.dump
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][string]$BackupFile,
    [string]$TargetDatabase = 'yuanliang_restore_test',
    [switch]$AllowOverwriteProduction
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'pg-common.ps1')

if (-not (Test-Path $BackupFile)) { throw "备份文件不存在：$BackupFile" }

$prod = Get-PgDatabaseName
if ($TargetDatabase -eq $prod -and -not $AllowOverwriteProduction) {
    throw "目标库 $TargetDatabase 是生产库。覆盖前请先停止应用服务，并显式加 -AllowOverwriteProduction。"
}

$conn = Get-PgConn
Set-PgEnv
$psql = Get-PgTool 'psql'
$pgRestore = Get-PgTool 'pg_restore'

Write-Host "[1/2] 重建目标库 $TargetDatabase ..."
$sql = @"
SET client_min_messages TO WARNING;
SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '$TargetDatabase' AND pid <> pg_backend_pid();
DROP DATABASE IF EXISTS "$TargetDatabase";
CREATE DATABASE "$TargetDatabase" ENCODING 'UTF8';
"@
$sql | & $psql -h $conn.Host -p $conn.Port -U $conn.User -d postgres -q -t -A -v ON_ERROR_STOP=1 | Out-Null
if ($LASTEXITCODE -ne 0) { throw '创建目标数据库失败。' }

Write-Host "[2/2] 恢复数据（$BackupFile）..."
& $pgRestore -h $conn.Host -p $conn.Port -U $conn.User -d $TargetDatabase --exit-on-error $BackupFile
if ($LASTEXITCODE -ne 0) { throw "pg_restore 失败，退出码 $LASTEXITCODE" }

Write-Host ''
Write-Host "恢复完成：$TargetDatabase"

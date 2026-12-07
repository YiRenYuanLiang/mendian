<#
.SYNOPSIS
  元良科技门店系统 — 备份可用性校验（真实恢复 + 数据比对）

.DESCRIPTION
  把备份真正恢复到临时库 yuanliang_verify，然后：
    1) 逐表比对 public schema 下所有基表的行数
    2) 比对关键金额/数量合计（销售应收、库存成本、财务流水、库存流水）
  全部一致才算备份可用；默认校验完删除临时库（-KeepDatabase 可保留）。
  恢复或比对中途失败时，临时库同样会被清理（除非显式加 -KeepDatabase）。

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\scripts\verify-backup.ps1
#>
[CmdletBinding()]
param(
    [string]$BackupFile,
    [string]$VerifyDatabase = 'yuanliang_verify',
    [switch]$KeepDatabase
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'pg-common.ps1')

$prod = Get-PgDatabaseName
$conn = Get-PgConn

if (-not $BackupFile) {
    $root = if ($env:BACKUP_DIR) { $env:BACKUP_DIR } else { 'D:\backup\yuanliang' }
    $latest = Get-ChildItem -LiteralPath $root -Directory -Filter 'backup-*' |
        Sort-Object Name -Descending | Select-Object -First 1
    if (-not $latest) { throw "未找到备份目录：$root（请先运行 backup-db.ps1）" }
    $dump = Get-ChildItem -LiteralPath $latest.FullName -Filter '*.dump' | Select-Object -First 1
    if (-not $dump) { throw "备份目录中没有 .dump 文件：$($latest.FullName)" }
    $BackupFile = $dump.FullName
}

Write-Host "校验备份：$BackupFile"
Write-Host ''

Set-PgEnv
$failures = @()

# 恢复与比对整体放进 try，清理放进 finally：
# 中途抛错（例如备份归档损坏）时临时库同样会被删除，不会残留在服务器上。
# 注意：& 调用 .ps1 后 $LASTEXITCODE 不反映脚本成败，
#       恢复失败由 restore-db.ps1 内部的 throw 向上抛出。
try {
    & (Join-Path $PSScriptRoot 'restore-db.ps1') -BackupFile $BackupFile -TargetDatabase $VerifyDatabase

    Write-Host ''
    Write-Host '--- 逐表行数比对 ---'
    $tableList = Invoke-PgScalar -Database $prod -Sql "select table_name from information_schema.tables where table_schema='public' and table_type='BASE TABLE' order by 1"
    $tables = @($tableList -split "`r?`n" | ForEach-Object { $_.Trim() } | Where-Object { $_ })

    foreach ($t in $tables) {
        $src = Invoke-PgScalar -Database $prod -Sql "select count(*) from `"$t`""
        $dst = Invoke-PgScalar -Database $VerifyDatabase -Sql "select count(*) from `"$t`""
        if ($src -ne $dst) {
            $failures += "表 $t 行数不一致：源=$src 恢复=$dst"
            Write-Host "  [不一致] $t 源=$src 恢复=$dst" -ForegroundColor Red
        }
    }
    Write-Host "  已比对 $($tables.Count) 张表。"

    Write-Host ''
    Write-Host '--- 关键金额/数量合计比对 ---'
    $checks = @(
        @{ Name = '销售单应收合计'; Sql = 'select coalesce(sum(total_amount),0) from sales_orders' },
        @{ Name = '销售单成本合计'; Sql = 'select coalesce(sum(cost_amount),0) from sales_orders' },
        @{ Name = '库存总成本';     Sql = 'select coalesce(sum(total_cost),0) from inventory' },
        @{ Name = '财务流水金额';   Sql = 'select coalesce(sum(amount),0) from finance_transactions' },
        @{ Name = '库存流水数量';   Sql = 'select coalesce(sum(quantity),0) from inventory_transactions' }
    )
    foreach ($c in $checks) {
        $src = Invoke-PgScalar -Database $prod -Sql $c.Sql
        $dst = Invoke-PgScalar -Database $VerifyDatabase -Sql $c.Sql
        if ($src -ne $dst) {
            $failures += "$($c.Name) 不一致：源=$src 恢复=$dst"
            Write-Host "  [不一致] $($c.Name) 源=$src 恢复=$dst" -ForegroundColor Red
        } else {
            Write-Host "  [一致] $($c.Name) = $src"
        }
    }
}
finally {
    if (-not $KeepDatabase) {
        Write-Host ''
        Write-Host "清理临时库 $VerifyDatabase ..."
        $dropSql = @"
SET client_min_messages TO WARNING;
SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '$VerifyDatabase' AND pid <> pg_backend_pid();
DROP DATABASE IF EXISTS "$VerifyDatabase";
"@
        $psql = Get-PgTool 'psql'
        $dropSql | & $psql -h $conn.Host -p $conn.Port -U $conn.User -d postgres -q -t -A -v ON_ERROR_STOP=1 | Out-Null
        if ($LASTEXITCODE -ne 0) { Write-Warning "临时库 $VerifyDatabase 删除失败，请手工清理。" }
    } else {
        Write-Host ''
        Write-Host "已按 -KeepDatabase 保留临时库 $VerifyDatabase。"
    }
}

Write-Host ''
if ($failures.Count -gt 0) {
    Write-Host "备份校验失败，共 $($failures.Count) 项：" -ForegroundColor Red
    $failures | ForEach-Object { Write-Host "  - $_" -ForegroundColor Red }
    throw '备份校验未通过。'
}

Write-Host '备份校验通过：恢复成功，行数与关键金额全部一致。' -ForegroundColor Green

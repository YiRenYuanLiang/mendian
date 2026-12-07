<#
.SYNOPSIS
  元良科技门店系统 — 数据库 + 附件全量备份

.DESCRIPTION
  1) pg_dump -Fc 自定义格式全量备份（可单表/单 schema 恢复，压缩率高）
  2) pg_dumpall --globals-only 备份角色定义（--no-role-passwords，不落密码哈希）
  3) pg_restore -l 校验归档可读
  4) 打包附件目录 storage/
  5) 生成 manifest.json（大小 + SHA-256）并清理过期备份

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\scripts\backup-db.ps1
  powershell -ExecutionPolicy Bypass -File .\scripts\backup-db.ps1 -BackupDir D:\backup\yuanliang -KeepDays 14
#>
[CmdletBinding()]
param(
    [string]$BackupDir = 'D:\backup\yuanliang',
    [int]$KeepDays = 30,
    [switch]$SkipAttachments
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'   # 关闭 Compress-Archive 进度条刷屏
. (Join-Path $PSScriptRoot 'pg-common.ps1')

$db = Get-PgDatabaseName
$conn = Get-PgConn
Set-PgEnv
$pgDump = Get-PgTool 'pg_dump'
$pgDumpAll = Get-PgTool 'pg_dumpall'
$pgRestore = Get-PgTool 'pg_restore'

if (-not (Test-Path $BackupDir)) {
    New-Item -ItemType Directory -Path $BackupDir -Force | Out-Null
}

$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$setDir = Join-Path $BackupDir "backup-$stamp"
New-Item -ItemType Directory -Path $setDir -Force | Out-Null

Write-Host "[1/5] 备份数据库 $db ..."
$dumpFile = Join-Path $setDir "$db-$stamp.dump"
& $pgDump -h $conn.Host -p $conn.Port -U $conn.User -Fc -Z 6 -f $dumpFile $db
if ($LASTEXITCODE -ne 0) { throw "pg_dump 失败，退出码 $LASTEXITCODE" }

Write-Host '[2/5] 备份角色定义（不含密码哈希）...'
$globalsFile = Join-Path $setDir "globals-$stamp.sql"
& $pgDumpAll -h $conn.Host -p $conn.Port -U $conn.User --globals-only --no-role-passwords -f $globalsFile
if ($LASTEXITCODE -ne 0) {
    Write-Warning "pg_dumpall 失败（退出码 $LASTEXITCODE），角色定义未备份。"
    $globalsFile = $null
}

Write-Host '[3/5] 校验备份归档可读 ...'
& $pgRestore -l $dumpFile | Out-Null
if ($LASTEXITCODE -ne 0) { throw '备份归档校验失败：pg_restore -l 无法读取该文件。' }

Write-Host '[4/5] 打包附件目录 ...'
$storageDir = Get-StorageDir
$attachFile = $null
if ($SkipAttachments) {
    Write-Host '  已按参数跳过。'
} elseif (-not (Test-Path $storageDir)) {
    Write-Warning "  附件目录不存在：$storageDir"
} else {
    $children = @(Get-ChildItem -LiteralPath $storageDir -Force)
    if ($children.Count -eq 0) {
        Write-Host '  附件目录为空，无需打包。'
    } else {
        $attachFile = Join-Path $setDir "attachments-$stamp.zip"
        Compress-Archive -Path $children.FullName -DestinationPath $attachFile -Force
    }
}

Write-Host '[5/5] 生成清单并清理过期备份 ...'
$manifest = [ordered]@{
    createdAt           = (Get-Date).ToString('o')
    database            = $db
    host                = $conn.Host
    dumpFile            = [IO.Path]::GetFileName($dumpFile)
    dumpSizeBytes       = (Get-Item -LiteralPath $dumpFile).Length
    dumpSha256          = Get-Sha256 $dumpFile
    globalsFile         = if ($globalsFile) { [IO.Path]::GetFileName($globalsFile) } else { $null }
    attachmentsFile     = if ($attachFile) { [IO.Path]::GetFileName($attachFile) } else { $null }
    attachmentsSizeBytes = if ($attachFile) { (Get-Item -LiteralPath $attachFile).Length } else { 0 }
    attachmentsSha256   = if ($attachFile) { Get-Sha256 $attachFile } else { $null }
    keepDays            = $KeepDays
}
$manifest | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $setDir 'manifest.json') -Encoding UTF8

$cutoff = (Get-Date).AddDays(-$KeepDays)
Get-ChildItem -LiteralPath $BackupDir -Directory -Filter 'backup-*' |
    Where-Object { $_.LastWriteTime -lt $cutoff } |
    ForEach-Object {
        Write-Host "  删除过期备份：$($_.Name)"
        Remove-Item -LiteralPath $_.FullName -Recurse -Force
    }

Write-Host ''
Write-Host "备份完成：$setDir"
Get-ChildItem -LiteralPath $setDir | Select-Object Name, Length | Format-Table -AutoSize

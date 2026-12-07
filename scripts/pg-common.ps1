# 公共函数：定位 PostgreSQL 客户端工具、读取管理员密码、连接参数
# 供 backup-db.ps1 / restore-db.ps1 / verify-backup.ps1 共用
# 注意：本文件必须保存为 UTF-8 with BOM，Windows PowerShell 5.1 才能正确读取中文。

$script:CommonDir = $PSScriptRoot

function Get-ProjectRoot {
    return (Split-Path -Parent $script:CommonDir)
}

# 返回包含 pg_dump.exe 的 bin 目录；找不到直接抛错（不再静默降级）
function Get-PgClientBin {
    $candidates = @()
    if ($env:PG_CLIENT_BIN) { $candidates += $env:PG_CLIENT_BIN }
    $candidates += 'D:\yuanliang\postgres\pg17-client\bin'
    $candidates += 'D:\yuanliang\postgres\pg17\bin'
    foreach ($dir in $candidates) {
        if (Test-Path (Join-Path $dir 'pg_dump.exe')) { return $dir }
    }
    throw '未找到 pg_dump.exe。请先安装 PostgreSQL 客户端工具（pg_dump / pg_restore / psql），或用环境变量 PG_CLIENT_BIN 指定 bin 目录。'
}

function Get-PgTool {
    param([Parameter(Mandatory = $true)][string]$Name)
    $path = Join-Path (Get-PgClientBin) ($Name + '.exe')
    if (-not (Test-Path $path)) { throw "未找到工具：$path" }
    return $path
}

function Get-PgAdminPassword {
    $file = $env:PG_ADMIN_PASS_FILE
    if (-not $file) { $file = 'D:\yuanliang\postgres\.pgpass-dev' }
    if (-not (Test-Path $file)) {
        throw "未找到数据库管理员密码文件：$file（可用环境变量 PG_ADMIN_PASS_FILE 指定）"
    }
    return (Get-Content -LiteralPath $file -Raw).Trim()
}

# 设置子进程环境变量（pg_dump 系列通过 PGPASSWORD 读取密码）
function Set-PgEnv {
    $env:PGPASSWORD = Get-PgAdminPassword
    $env:PGCLIENTENCODING = 'UTF8'
    # 让 psql 的中文提示在 PowerShell 控制台正常显示
    try {
        [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
        $OutputEncoding = [System.Text.Encoding]::UTF8
    } catch { }
}

function Get-PgConn {
    return @{
        Host = '127.0.0.1'
        Port = '5432'
        User = 'postgres'
    }
}

function Get-PgDatabaseName {
    if ($env:PG_DATABASE) { return $env:PG_DATABASE }
    return 'yuanliang'
}

function Get-StorageDir {
    if ($env:STORAGE_DIR) { return $env:STORAGE_DIR }
    return (Join-Path (Get-ProjectRoot) 'storage')
}

function Get-Sha256 {
    param([Parameter(Mandatory = $true)][string]$Path)
    return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash
}

# 用 psql 执行单条 SQL，返回标量文本（去掉首尾空白）
function Invoke-PgScalar {
    param(
        [Parameter(Mandatory = $true)][string]$Database,
        [Parameter(Mandatory = $true)][string]$Sql
    )
    $conn = Get-PgConn
    $psql = Get-PgTool 'psql'
    $out = & $psql -h $conn.Host -p $conn.Port -U $conn.User -d $Database -t -A -v ON_ERROR_STOP=1 -c $Sql
    if ($LASTEXITCODE -ne 0) { throw "psql 执行失败：$Sql" }
    return (($out | Out-String).Trim())
}

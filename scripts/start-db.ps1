$ErrorActionPreference = 'Stop'

# 路径支持环境变量覆盖，方便换电脑开发（默认值保持与原生产环境一致，向后兼容）：
#   PG_BIN     PostgreSQL 可执行文件目录（含 pg_ctl.exe）
#   PG_DATA    数据库集群目录
#   PG_LOG     启动日志路径
# 新电脑可先设置这三个变量再运行本脚本，或直接把 PostgreSQL 注册为系统服务（此时无需本脚本）。
# 参考 docs/06-换电脑开发环境搭建.md
$pgBin   = if ($env:PG_BIN)   { $env:PG_BIN }   else { 'D:\yuanliang\postgres\pg17\bin' }
$dataDir = if ($env:PG_DATA)  { $env:PG_DATA }  else { 'D:\yuanliang\postgres\data' }
$logFile = if ($env:PG_LOG)   { $env:PG_LOG }   else { 'D:\yuanliang\postgres\server.log' }

if (-not (Test-Path "$pgBin\pg_ctl.exe")) {
    throw "未找到 PostgreSQL 可执行文件：$pgBin`n请设置环境变量 PG_BIN 指向含 pg_ctl.exe 的目录，参考 docs/06-换电脑开发环境搭建.md"
}

& "$pgBin\pg_ctl.exe" -D $dataDir status | Out-Null
if ($LASTEXITCODE -ne 0) {
    Write-Host '正在启动 PostgreSQL...'
    & "$pgBin\pg_ctl.exe" -D $dataDir -l $logFile -o '-h 127.0.0.1 -p 5432' start
    if ($LASTEXITCODE -ne 0) {
        throw "PostgreSQL 启动失败，请查看日志：$logFile"
    }
} else {
    Write-Host 'PostgreSQL 已在运行。'
}

Write-Host '数据库仅监听 127.0.0.1:5432，未对公网开放。'

<#
.SYNOPSIS
  元良科技门店系统 — 注册 Windows 服务（PostgreSQL + Next.js 生产服务），开机自启

.DESCRIPTION
  必须以管理员身份运行（右键 PowerShell → 以管理员身份运行）。
  1) PostgreSQL：用 pg_ctl register 注册为自动启动服务，仅监听 127.0.0.1:5432
  2) Web 应用：用 WinSW 包装 node.exe + next start，注册为自动启动服务
     环境变量通过 node --env-file 传入（不依赖 WinSW 的 <env> 特性）
  3) 两个服务都配置失败自动重启

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\scripts\install-service.ps1
  powershell -ExecutionPolicy Bypass -File .\scripts\install-service.ps1 -AppPort 3000 -EnableFileLog
#>
[CmdletBinding()]
param(
    [string]$PgBin = 'D:\yuanliang\postgres\pg17\bin',
    [string]$PgData = 'D:\yuanliang\postgres\data',
    [string]$PgServiceName = 'YuanliangPostgres',
    [string]$AppServiceName = 'YuanliangApp',
    [int]$AppPort = 3000,
    [string]$NodeExe,
    [switch]$EnableFileLog,
    [switch]$SkipDatabase,
    [switch]$SkipApp
)

$ErrorActionPreference = 'Stop'

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
    [Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
    throw '需要管理员权限：请右键 PowerShell 选择「以管理员身份运行」，再执行本脚本。'
}

$projectRoot = Split-Path -Parent $PSScriptRoot
$serviceDir = Join-Path $PSScriptRoot 'service'
if (-not (Test-Path $serviceDir)) { New-Item -ItemType Directory -Path $serviceDir -Force | Out-Null }

function Invoke-Native {
    param([string]$FilePath, [string[]]$ArgumentList)
    & $FilePath @ArgumentList
    if ($LASTEXITCODE -ne 0) { throw "命令失败（退出码 $LASTEXITCODE）：$FilePath $($ArgumentList -join ' ')" }
}

# ======================= 1. PostgreSQL =======================
if (-not $SkipDatabase) {
    Write-Host '=== [1/2] 注册 PostgreSQL 服务 ==='
    $pgCtl = Join-Path $PgBin 'pg_ctl.exe'
    if (-not (Test-Path $pgCtl)) { throw "未找到 pg_ctl.exe：$pgCtl" }
    if (-not (Test-Path (Join-Path $PgData 'PG_VERSION'))) { throw "数据目录无效：$PgData" }

    if ($EnableFileLog) {
        $conf = Join-Path $PgData 'postgresql.conf'
        $logDir = (Join-Path (Split-Path -Parent $PgData) 'logs') -replace '\\', '/'
        if (-not (Test-Path $logDir)) { New-Item -ItemType Directory -Path $logDir -Force | Out-Null }
        $content = Get-Content -LiteralPath $conf -Raw
        if ($content -notmatch '(?m)^\s*logging_collector\s*=') {
            Copy-Item -LiteralPath $conf -Destination "$conf.bak-$(Get-Date -Format 'yyyyMMddHHmmss')"
            $append = @"

# ---- added by install-service.ps1 -EnableFileLog ----
logging_collector = on
log_directory = '$logDir'
log_filename = 'postgresql-%Y-%m-%d.log'
log_rotation_age = 1d
log_rotation_size = 50MB
log_min_messages = warning
"@
            Add-Content -LiteralPath $conf -Value $append -Encoding Ascii
            Write-Host "  已开启文件日志：$logDir"
        } else {
            Write-Host '  日志配置已存在，跳过。'
        }
    }

    $svc = Get-Service -Name $PgServiceName -ErrorAction SilentlyContinue
    if ($svc) {
        Write-Host "  服务已存在，先卸载：$PgServiceName"
        if ($svc.Status -ne 'Stopped') { Stop-Service -Name $PgServiceName -Force }
        Invoke-Native $pgCtl @('unregister', '-N', $PgServiceName)
    }

    # 若实例正以普通进程运行，必须先停掉，否则服务启动会端口冲突
    & $pgCtl -D $PgData status | Out-Null
    if ($LASTEXITCODE -eq 0) {
        Write-Host '  检测到 PostgreSQL 正以普通进程运行，先停止 ...'
        Invoke-Native $pgCtl @('-D', $PgData, '-m', 'fast', '-w', 'stop')
    }

    Invoke-Native $pgCtl @('register', '-N', $PgServiceName, '-D', $PgData, '-S', 'auto',
        '-e', $PgServiceName, '-o', '-h 127.0.0.1 -p 5432')

    sc.exe description $PgServiceName '元良科技门店系统数据库（PostgreSQL 17，仅监听 127.0.0.1:5432）' | Out-Null
    sc.exe failure $PgServiceName reset= 86400 actions= restart/5000/restart/5000/restart/10000 | Out-Null

    Start-Service -Name $PgServiceName
    $ok = $false
    for ($i = 0; $i -lt 30; $i++) {
        Start-Sleep -Seconds 2
        $isReady = Join-Path $PgBin 'pg_isready.exe'
        if (Test-Path $isReady) {
            & $isReady -h 127.0.0.1 -p 5432 | Out-Null
            if ($LASTEXITCODE -eq 0) { $ok = $true; break }
        } else {
            $s = Get-Service -Name $PgServiceName
            if ($s.Status -eq 'Running') { $ok = $true; break }
        }
    }
    if (-not $ok) { throw "PostgreSQL 服务未就绪，请查看 Windows 事件查看器（来源 $PgServiceName）。" }
    Write-Host "  PostgreSQL 服务已启动：$PgServiceName"
}

# ======================= 2. Web 应用 =======================
if (-not $SkipApp) {
    Write-Host ''
    Write-Host '=== [2/2] 注册 Web 应用服务 ==='

    if (-not $NodeExe) {
        $cmd = Get-Command node -ErrorAction SilentlyContinue
        if ($cmd) { $NodeExe = $cmd.Source }
        elseif (Test-Path 'C:\Program Files\nodejs\node.exe') { $NodeExe = 'C:\Program Files\nodejs\node.exe' }
        else { throw '未找到 node.exe，请用 -NodeExe 指定绝对路径（生产服务器建议装到 C:\Program Files\nodejs）。' }
    }
    if (-not (Test-Path $NodeExe)) { throw "node.exe 不存在：$NodeExe" }

    $nextBin = Join-Path $projectRoot 'node_modules\next\dist\bin\next'
    if (-not (Test-Path $nextBin)) { throw "未找到 Next.js：$nextBin（请先在项目目录执行 npm ci）" }
    if (-not (Test-Path (Join-Path $projectRoot '.next\BUILD_ID'))) {
        Write-Warning '未检测到生产构建产物（.next\BUILD_ID），请先执行 npm run build，否则服务启动后会报错。'
    }

    # WinSW 服务包装器（缺失时从 npm 拉取 node-windows 包内的 winsw.exe）
    $winswSrc = Join-Path $serviceDir 'winsw.exe'
    $winswCfg = Join-Path $serviceDir 'winsw.exe.config'
    if (-not (Test-Path $winswSrc) -or -not (Test-Path $winswCfg)) {
        Write-Host '  下载 Windows 服务包装器 WinSW ...'
        Push-Location $serviceDir
        try {
            & npm pack node-windows --registry=https://registry.npmmirror.com | Out-Null
            $tgzFile = Get-ChildItem -LiteralPath $serviceDir -Filter 'node-windows-*.tgz' |
                Sort-Object LastWriteTime -Descending | Select-Object -First 1
            if (-not $tgzFile) { throw '下载 WinSW 失败：未找到 node-windows-*.tgz' }
            $tgzPath = $tgzFile.FullName
            & tar -xzf $tgzPath package/bin/winsw/winsw.exe package/bin/winsw/winsw.exe.config
            Move-Item -Path 'package\bin\winsw\winsw.exe' -Destination $winswSrc -Force
            Move-Item -Path 'package\bin\winsw\winsw.exe.config' -Destination $winswCfg -Force
            Remove-Item -Path 'package' -Recurse -Force -ErrorAction SilentlyContinue
            Remove-Item -Path $tgzPath -Force -ErrorAction SilentlyContinue
        } finally {
            Pop-Location
        }
    }

    # 生产环境变量文件（不含密钥；数据库连接与 SESSION_SECRET 仍由项目 .env 提供）
    $envFile = Join-Path $serviceDir 'app.env'
    @(
        'NODE_ENV=production'
        "PORT=$AppPort"
    ) | Set-Content -LiteralPath $envFile -Encoding Ascii

    $svcExe = Join-Path $serviceDir "$AppServiceName.exe"
    $svcCfg = Join-Path $serviceDir "$AppServiceName.exe.config"
    $svcXml = Join-Path $serviceDir "$AppServiceName.xml"
    Copy-Item -LiteralPath $winswSrc -Destination $svcExe -Force
    Copy-Item -LiteralPath $winswCfg -Destination $svcCfg -Force

    $esc = { param([string]$s) [System.Security.SecurityElement]::Escape($s) }
    $xml = @"
<?xml version="1.0" encoding="UTF-8"?>
<service>
  <id>$($esc.Invoke($AppServiceName))</id>
  <name>元良科技门店系统</name>
  <description>元良科技手机门店经营管理系统 Web 服务（Next.js 生产模式）</description>
  <executable>$($esc.Invoke($NodeExe))</executable>
  <arguments>--env-file="$($esc.Invoke($envFile))" "$($esc.Invoke($nextBin))" start -p $AppPort</arguments>
  <workingdirectory>$($esc.Invoke($projectRoot))</workingdirectory>
  <startmode>Automatic</startmode>
  <logmode>rotate</logmode>
  <onfailure action="restart" delay="10 sec" />
  <onfailure action="restart" delay="20 sec" />
  <onfailure action="none" />
  <resetfailure>1 day</resetfailure>
</service>
"@
    $xml | Set-Content -LiteralPath $svcXml -Encoding UTF8

    $existing = Get-Service -Name $AppServiceName -ErrorAction SilentlyContinue
    if ($existing) {
        Write-Host "  服务已存在，先卸载：$AppServiceName"
        if ($existing.Status -ne 'Stopped') { Stop-Service -Name $AppServiceName -Force }
        Invoke-Native $svcExe @('uninstall')
    }

    Invoke-Native $svcExe @('install')
    sc.exe description $AppServiceName '元良科技手机门店经营管理系统 Web 服务' | Out-Null
    sc.exe failure $AppServiceName reset= 86400 actions= restart/5000/restart/5000/restart/10000 | Out-Null

    Start-Service -Name $AppServiceName

    $ready = $false
    for ($i = 0; $i -lt 30; $i++) {
        Start-Sleep -Seconds 2
        try {
            $resp = Invoke-WebRequest -Uri "http://127.0.0.1:$AppPort/login" -UseBasicParsing -TimeoutSec 5
            if ($resp.StatusCode -eq 200) { $ready = $true; break }
        } catch { }
    }
    if (-not $ready) {
        $log = Join-Path $serviceDir "$AppServiceName.err.log"
        Write-Host "  应用服务未在 60 秒内就绪。日志：$log"
        if (Test-Path $log) { Get-Content -LiteralPath $log -Tail 30 }
        throw 'Web 应用服务启动失败。'
    }
    Write-Host "  Web 应用服务已启动：$AppServiceName（http://127.0.0.1:$AppPort）"
}

Write-Host ''
Write-Host '=== 完成 ==='
Get-Service -Name $PgServiceName, $AppServiceName -ErrorAction SilentlyContinue |
    Select-Object Name, Status, StartType | Format-Table -AutoSize
Write-Host '提示：数据库仅监听 127.0.0.1；Web 服务默认监听所有网卡，异地访问请走 VPN，勿在路由器上做端口映射。'

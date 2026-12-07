<#
.SYNOPSIS
  元良科技门店系统 — 提交后自动上线（构建 + 切换 + 重启）

.DESCRIPTION
  由计划任务以 SYSTEM 账户每几分钟轮询一次。为什么不直接在 git 钩子里做：
  钩子以普通用户身份运行，没有权限停启 Windows 服务，所以这里用 SYSTEM 任务接管。

  流程：
    1. 读 .deploy-request（post-commit 钩子在推送成功后写入，含提交号与是否改了安卓源码）
    2. 与上次已上线的提交号比对，相同则直接退出
    3. 构建到 .next-prod（绝不动正在使用的 .next）
    4. 调 apply-build.ps1 切换并重启服务，自带失败回滚
    5. 若本次提交改了安卓壳源码，再打一个新 APK 并发布到下载目录

  安全约束：
    - 构建失败则不上线，线上保持旧版本
    - 全程不产生新的 git 提交，避免「上线→提交→再上线」的死循环
    - 用文件锁防止多个实例同时跑

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\auto-deploy.ps1
  powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\auto-deploy.ps1 -Force
#>
[CmdletBinding()]
param(
    [string]$ProjectRoot = '',
    [int]$Port = 3000,
    [switch]$Force
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

if ([string]::IsNullOrWhiteSpace($ProjectRoot)) {
    if (-not [string]::IsNullOrWhiteSpace($PSScriptRoot)) {
        $ProjectRoot = Split-Path -Parent $PSScriptRoot
    }
    else {
        throw 'ProjectRoot 未给出，且 $PSScriptRoot 为空（嵌套调用时请显式传 -ProjectRoot）'
    }
}

$requestFile = Join-Path $ProjectRoot '.deploy-request'
$stateFile   = Join-Path $ProjectRoot '.deploy-state'
$logFile     = Join-Path $ProjectRoot 'storage\auto-deploy.log'
$lockFile    = Join-Path $ProjectRoot '.deploy-lock'

function Write-Log {
    param([string]$Message, [string]$Level = 'INFO')
    $line = '{0} [{1}] {2}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Level, $Message
    Write-Host $line
    try {
        $dir = Split-Path -Parent $logFile
        if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
        Add-Content -LiteralPath $logFile -Value $line -Encoding UTF8
    }
    catch { }
}

# ---------- 文件锁：同一时间只允许一个实例 ----------
$lock = $null
# 记录线上产物是否已切换：兜底 catch 里要据此判断线上是新版本还是旧版本。
$switched = $false
try {
    $lock = [IO.File]::Open($lockFile, [IO.FileMode]::OpenOrCreate, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None)
}
catch {
    Write-Log '另一个自动上线任务正在运行，本次跳过' 'WARN'
    exit 0
}

try {
    # ---------- 1. 读请求 ----------
    if (-not (Test-Path -LiteralPath $requestFile)) {
        exit 0
    }

    $req = $null
    try {
        $req = Get-Content -LiteralPath $requestFile -Raw -Encoding UTF8 | ConvertFrom-Json
    }
    catch {
        Write-Log "部署请求文件无法解析：$($_.Exception.Message)" 'ERROR'
        exit 1
    }

    $sha = [string]$req.sha
    if ([string]::IsNullOrWhiteSpace($sha)) {
        Write-Log '部署请求缺少 sha，忽略' 'WARN'
        exit 0
    }

    $androidChanged = [bool]$req.androidChanged

    $lastSha = ''
    if (Test-Path -LiteralPath $stateFile) {
        $lastSha = (Get-Content -LiteralPath $stateFile -Raw -ErrorAction SilentlyContinue)
        if ($null -ne $lastSha) { $lastSha = $lastSha.Trim() }
    }

    if (-not $Force -and $sha -eq $lastSha) {
        exit 0
    }

    Write-Log "===== 开始自动上线：$sha（安卓源码改动：$androidChanged） ====="

    # ---------- 2. 构建到 .next-prod ----------
    # 绝不能直接构建进 .next：线上进程正占用该目录的文件句柄，会构建失败或写坏线上产物。
    $nodeDir = 'C:\Users\元良科技\.workbuddy\binaries\node\versions\22.23.4-6'
    if (Test-Path (Join-Path $nodeDir 'node.exe')) {
        $env:Path = "$nodeDir;$env:Path"
    }

    $env:NEXT_DIST_DIR = '.next-prod'
    Write-Log '构建中（NEXT_DIST_DIR=.next-prod）...'

    Push-Location $ProjectRoot
    # 原生命令的 stderr 被 2>&1 合并后，PowerShell 5.1 在 $ErrorActionPreference='Stop' 下
    # 会把它包装成终止性异常抛出。next build 只要往 stderr 写一行警告，整个上线脚本就会
    # 静默死掉（异常发生在日志覆盖范围之外，任务只留下一个非零退出码）。
    # 调用期间临时放宽为 Continue，成败仍由退出码判断。
    $prevEap = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        $buildOut = & npx next build 2>&1
        $buildExit = $LASTEXITCODE
    }
    finally {
        $ErrorActionPreference = $prevEap
        Pop-Location
        Remove-Item Env:\NEXT_DIST_DIR -ErrorAction SilentlyContinue
    }

    if ($null -eq $buildExit) {
        Write-Log '构建命令未能启动（npx 不可用或 PATH 异常），线上保持旧版本' 'ERROR'
        exit 1
    }

    if ($buildExit -ne 0) {
        Write-Log "构建失败（退出码 $buildExit），线上保持旧版本" 'ERROR'
        $buildOut | Select-Object -Last 30 | ForEach-Object { Write-Log "  $_" 'ERROR' }
        exit 1
    }

    if (-not (Test-Path (Join-Path $ProjectRoot '.next-prod\BUILD_ID'))) {
        Write-Log '.next-prod 缺少 BUILD_ID，构建产物不完整，放弃上线' 'ERROR'
        exit 1
    }
    Write-Log '构建完成'

    # ---------- 3. 切换并重启 ----------
    Write-Log '切换产物并重启服务...'
    $apply = Join-Path $ProjectRoot 'scripts\apply-build.ps1'
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $apply -ProjectRoot $ProjectRoot -Port $Port
    if ($LASTEXITCODE -ne 0) {
        Write-Log "apply-build 失败（退出码 $LASTEXITCODE），已由脚本回滚到旧版本" 'ERROR'
        exit 1
    }
    # 切换成功：此后若抛异常（健康检查、APK 打包），线上已经是新版本。
    $switched = $true

    # ---------- 4. 健康检查 ----------
    $healthy = $false
    for ($i = 0; $i -lt 10; $i++) {
        try {
            $r = Invoke-WebRequest -Uri "http://127.0.0.1:$Port/api/health" -UseBasicParsing -TimeoutSec 5
            if ($r.StatusCode -eq 200) { $healthy = $true; break }
        }
        catch { }
        Start-Sleep -Seconds 2
    }
    if (-not $healthy) {
        Write-Log '上线后健康检查未通过，请手动确认服务状态' 'ERROR'
        exit 1
    }
    Write-Log '健康检查通过'

    # ---------- 5. 安卓壳有改动时打包 ----------
    if ($androidChanged) {
        $apkScript = Join-Path $ProjectRoot 'scripts\build-apk.ps1'
        if (Test-Path -LiteralPath $apkScript) {
            Write-Log '检测到安卓源码改动，开始打包 APK...'
            # 显式传 -ProjectRoot：计划任务以 SYSTEM 身份运行时 $PSScriptRoot
            # 可能为空，不传会直接抛「ProjectRoot 未给出」。
            #
            # 输出重定向到日志文件：否则失败时只有一句「打包失败」，
            # 看不到 Gradle / robocopy 的真实报错，无从排查。
            #
            # 必须放宽 EAP：与上面 next build 同一个坑 —— PowerShell 5.1 在
            # $ErrorActionPreference='Stop' 下，原生命令只要往 stderr 写一行
            # （gradle / javac 的过时 API 提示就会写）就抛终止性异常，
            # 把一次成功的打包判成「自动上线异常中止」。成败只看退出码。
            $apkLog = Join-Path $ProjectRoot 'storage\build-apk.log'
            $prevEapApk = $ErrorActionPreference
            $ErrorActionPreference = 'Continue'
            try {
                # 不用 `*> $apkLog`：PowerShell 5.1 的重定向默认写 UTF-16，
                # 中文全是乱码，日志等于没法看。改为先收进变量再按 UTF8 落盘。
                $apkOut = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $apkScript -ProjectRoot $ProjectRoot 2>&1
                $apkExit = $LASTEXITCODE
            }
            finally {
                $ErrorActionPreference = $prevEapApk
            }
            if ($null -ne $apkOut) {
                Set-Content -LiteralPath $apkLog -Value $apkOut -Encoding UTF8
            }

            if ($null -eq $apkExit) {
                Write-Log 'APK 打包命令未能启动（powershell 不可用），服务端已正常上线' 'ERROR'
            }
            elseif ($apkExit -ne 0) {
                Write-Log "APK 打包失败（退出码 $apkExit，服务端已正常上线），详见 storage\build-apk.log" 'ERROR'
                $tail = Get-Content -LiteralPath $apkLog -Tail 15 -ErrorAction SilentlyContinue
                foreach ($line in $tail) { Write-Log "  [apk] $line" 'ERROR' }
            }
            else {
                Write-Log 'APK 打包完成'
            }
        }
        else {
            Write-Log '未找到 scripts\build-apk.ps1，跳过打包' 'WARN'
        }
    }

    # ---------- 6. 记录已上线 ----------
    Set-Content -LiteralPath $stateFile -Value $sha -Encoding UTF8 -NoNewline
    # 清掉已消费的请求，让「有没有待上线请求」能真实反映状态。
    # 只删与本次 sha 相同的请求，避免把上线期间新提交写的请求一并删掉。
    try {
        if (Test-Path -LiteralPath $requestFile) {
            $now = Get-Content -LiteralPath $requestFile -Raw -Encoding UTF8 | ConvertFrom-Json
            if ([string]$now.sha -eq $sha) {
                Remove-Item -LiteralPath $requestFile -Force -ErrorAction SilentlyContinue
            }
        }
    }
    catch { }
    Write-Log "===== 上线完成：$sha ====="
    exit 0
}
catch {
    # 兜底：任何未预料的异常都必须留痕。原先没有这一层，脚本会在
    # 「构建中」之后一声不吭地退出，只留一个非零退出码，无从排查。
    Write-Log "自动上线异常中止：$($_.Exception.Message)" 'ERROR'
    Write-Log "  位置：$($_.InvocationInfo.PositionMessage)" 'ERROR'
    # 异常可能发生在切换前（线上仍是旧版本）或切换后（如 APK 打包阶段，
    # 线上已经是新版本）。不能一刀切说「未做切换」，否则会误导排查方向。
    if ($switched) {
        Write-Log '  线上服务已切换到本次构建，异常发生在切换之后' 'ERROR'
    }
    else {
        Write-Log '  线上服务未做切换，仍为上一版本' 'ERROR'
    }
    exit 1
}
finally {
    if ($null -ne $lock) { $lock.Close() }
}

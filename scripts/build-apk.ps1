<#
.SYNOPSIS
  元良科技门店系统 — 打包 Android APK 并发布

.DESCRIPTION
  仓库里的 android-client/ 是源码唯一来源，本脚本先同步到 D:\android-build 再构建，
  然后把产物发布到下载目录与桌面。

  版本号一致性检查（重要）：
    src/config/app-version.ts 的 versionCode 必须与 android-client/app/build.gradle
    的 versionCode 一致。服务端靠它判断「有没有新版本」，两者不一致会导致
    客户端检测不到更新、或反复提示更新。不一致时本脚本拒绝发布。

  签名：沿用 debug 签名（与现有线上 APK 相同证书），覆盖安装不会报签名冲突。
  没有使用 yuanliang-release.jks，因为线上在用的就是 debug 签名，
  换签名会导致用户必须卸载重装。

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\build-apk.ps1
#>
[CmdletBinding()]
param(
    [string]$ProjectRoot = '',
    [string]$BuildDir = 'D:\android-build'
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

$jdk    = Join-Path $BuildDir 'jdk\jdk-17.0.21.1+2'
$sdk    = Join-Path $BuildDir 'sdk'
$gradle = Join-Path $BuildDir 'gradle-8.10.2\bin\gradle.bat'
$srcDir = Join-Path $ProjectRoot 'android-client'
$outApk = Join-Path $BuildDir 'app\build\outputs\apk\debug\app-debug.apk'
$distDir = Join-Path $BuildDir 'dist'
$distApk = Join-Path $distDir 'yuanliang-store-latest.apk'

foreach ($p in @($jdk, $sdk, $gradle, $srcDir)) {
    if (-not (Test-Path -LiteralPath $p)) { throw "缺少必要路径：$p" }
}

# ---------- 1. 版本号一致性 ----------
$verTs = Join-Path $ProjectRoot 'src\config\app-version.ts'
$gradleFile = Join-Path $srcDir 'app\build.gradle'

$tsMatch = Select-String -LiteralPath $verTs -Pattern 'versionCode:\s*(\d+)' | Select-Object -First 1
$grMatch = Select-String -LiteralPath $gradleFile -Pattern 'versionCode\s+(\d+)' | Select-Object -First 1

if (-not $tsMatch -or -not $grMatch) {
    throw '无法从 app-version.ts 或 build.gradle 读取 versionCode'
}

$tsCode = [int]$tsMatch.Matches[0].Groups[1].Value
$grCode = [int]$grMatch.Matches[0].Groups[1].Value

if ($tsCode -ne $grCode) {
    throw "版本号不一致，拒绝打包：app-version.ts=$tsCode，build.gradle=$grCode。请把两者改成同一个值再提交。"
}
Write-Host "版本号一致：versionCode $tsCode"

# ---------- 2. 同步源码到构建目录 ----------
# 只覆盖源码与构建配置，不动 build/ 产物、keystore、SDK 等本机专属内容。
#
# 注意：目录同步不能用 Copy-Item -Recurse —— 目标目录已存在时，
# Copy-Item 会把源目录整个嵌套进去（app\src → app\src\src），
# 真正的 app\src\main 永远是旧文件，Gradle 判定 UP-TO-DATE，APK 静默不更新。
# 改用 robocopy /MIR：镜像同步，源里没有的文件一并删掉。
Write-Host '同步 android-client 源码到构建目录...'
$syncTargets = @(
    @{ From = 'app\src';            To = 'app\src' },
    @{ From = 'app\build.gradle';   To = 'app\build.gradle' },
    @{ From = 'build.gradle';       To = 'build.gradle' },
    @{ From = 'settings.gradle';    To = 'settings.gradle' },
    @{ From = 'gradle.properties';  To = 'gradle.properties' }
)
foreach ($t in $syncTargets) {
    $from = Join-Path $srcDir $t.From
    $to   = Join-Path $BuildDir $t.To
    if (-not (Test-Path -LiteralPath $from)) { continue }

    if (Test-Path -LiteralPath $from -PathType Container) {
        # 目录：镜像同步。robocopy 退出码 0-7 都算成功（8 以上才是失败）。
        # 不用 Start-Process：本机环境变量同时存在 HTTPS_PROXY 与 https_proxy，
        # Start-Process 构造环境块时会因字典键重复直接抛 ArgumentException。
        $prevEap2 = $ErrorActionPreference
        $ErrorActionPreference = 'Continue'
        try {
            & robocopy.exe $from $to /MIR /NFL /NDL /NJH /NJS /R:2 /W:1 | Out-Null
            $rcCode = $LASTEXITCODE
        }
        finally {
            $ErrorActionPreference = $prevEap2
        }
        if ($null -eq $rcCode) { $rcCode = 0 }
        if ($rcCode -ge 8) {
            throw "目录同步失败（robocopy 退出码 $rcCode）：$from → $to"
        }
    }
    else {
        # 单文件：直接覆盖
        $toParent = Split-Path -Parent $to
        if (-not (Test-Path -LiteralPath $toParent)) { New-Item -ItemType Directory -Path $toParent -Force | Out-Null }
        Copy-Item -LiteralPath $from -Destination $to -Force
    }
}

# 同步后自检：源码必须真的到位，防止再出现「构建成功但产物是旧的」。
$srcManifest = Join-Path $srcDir 'app\src\main\AndroidManifest.xml'
$dstManifest = Join-Path $BuildDir 'app\src\main\AndroidManifest.xml'
if ((Test-Path -LiteralPath $srcManifest) -and (Test-Path -LiteralPath $dstManifest)) {
    $srcHash = (Get-FileHash -LiteralPath $srcManifest -Algorithm SHA256).Hash
    $dstHash = (Get-FileHash -LiteralPath $dstManifest -Algorithm SHA256).Hash
    if ($srcHash -ne $dstHash) {
        throw "同步后 AndroidManifest.xml 与源码不一致，构建目录可能未更新：$dstManifest"
    }
}
Write-Host '源码同步完成并已校验'

# ---------- 3. 构建 ----------
$env:JAVA_HOME   = $jdk
$env:ANDROID_HOME = $sdk
$env:Path        = "$jdk\bin;$env:Path"

# 【离线构建在 SYSTEM 身份下必失败的原因】
# 构建用 --offline，Android Gradle 插件 8.6.1 只缓存在登录用户的
# C:\Users\元良科技\.gradle 下。计划任务以 SYSTEM 身份运行时，
# Gradle 默认去 C:\Windows\System32\config\systemprofile\.gradle 找，
# 那里没有这个插件 → 「Plugin com.android.application 8.6.1 was not found」。
# 手动跑成功、自动跑失败，差别就在这里。
#
# 显式指定登录用户的缓存目录。找不到时保持原样（可能只是还没缓存过，
# 让 Gradle 自己去下），不阻断。
$gradleHome = 'C:\Users\元良科技\.gradle'
if (Test-Path -LiteralPath (Join-Path $gradleHome 'caches')) {
    $env:GRADLE_USER_HOME = $gradleHome
    Write-Host "使用 Gradle 缓存：$gradleHome"
}
else {
    Write-Warning "找不到登录用户的 Gradle 缓存（$gradleHome），离线构建可能因缺少插件而失败"
}

Write-Host 'Gradle 构建中（assembleDebug，离线）...'
Push-Location $BuildDir
# 与本脚本签名校验、auto-deploy.ps1 同一个坑：PowerShell 5.1 在
# $ErrorActionPreference='Stop' 下，原生命令只要往 stderr 写一行内容就会抛
# 终止性异常（RemoteException）。gradle 首次在 SYSTEM 身份下运行会写警告，
# 于是打包在 SYSTEM（计划任务）下必失败、手动跑却成功。构建期间放宽 EAP，
# 成败一律由退出码判断。
$prevEap = $ErrorActionPreference
$ErrorActionPreference = 'Continue'
try {
    # 【必须 --no-daemon】Gradle daemon 是常驻后台 JVM，会继承本进程的 stdout 句柄。
    # auto-deploy.ps1 用 `$apkOut = & powershell.exe ... 2>&1` 捕获输出时，
    # 即使子 powershell 已退出，daemon 仍持有管道写端 → 父进程等不到 EOF 永久阻塞，
    # 自动部署卡在「开始打包 APK...」不再写「上线完成」，后续触发全被「实例已运行」挡掉。
    # --no-daemon 用 single-use daemon，构建结束即退出，句柄随之释放。
    # 打包是低频操作，重新初始化 JVM 的开销可忽略。
    & $gradle assembleDebug --offline --no-daemon
    $exit = $LASTEXITCODE
}
finally {
    $ErrorActionPreference = $prevEap
    Pop-Location
}

if ($null -eq $exit) {
    throw 'Gradle 未执行（找不到 gradle.bat 或无法启动）'
}
if ($exit -ne 0) {
    throw "Gradle 构建失败（退出码 $exit）"
}

if (-not (Test-Path -LiteralPath $outApk)) {
    throw "构建成功但找不到产物：$outApk"
}
Write-Host '构建完成'

# ---------- 4. 发布 ----------
if (-not (Test-Path -LiteralPath $distDir)) { New-Item -ItemType Directory -Path $distDir -Force | Out-Null }
Copy-Item -LiteralPath $outApk -Destination $distApk -Force
Write-Host "已发布到下载目录：$distApk"

# 桌面路径不能用 [Environment]::GetFolderPath('Desktop')：
# 计划任务以 SYSTEM 身份运行时它返回空字符串，APK 就静默不同步到桌面。
# 改为按当前用户目录拼，并做兜底，保证自动打包和手动打包行为一致。
$desktop = [Environment]::GetFolderPath('Desktop')
if (-not $desktop) { $desktop = Join-Path $env:USERPROFILE 'Desktop' }
if (-not (Test-Path -LiteralPath $desktop) -and $env:USERPROFILE -like '*systemprofile*') {
    # SYSTEM 身份：退回到仓库所在机器的登录用户桌面
    $fallback = 'C:\Users\元良科技\Desktop'
    if (Test-Path -LiteralPath $fallback) { $desktop = $fallback }
}
if ($desktop -and (Test-Path -LiteralPath $desktop)) {
    $deskApk = Join-Path $desktop '元良门店.apk'
    Copy-Item -LiteralPath $outApk -Destination $deskApk -Force
    Write-Host "已同步到桌面：$deskApk"
}
else {
    Write-Warning "未找到可用的桌面目录，跳过同步（已发布到 $distApk）"
}

# ---------- 5. 校验签名 ----------
$apksigner = Join-Path $sdk 'build-tools\35.0.0\apksigner.bat'
if (Test-Path -LiteralPath $apksigner) {
    # 与 auto-deploy.ps1 同一个坑：原生命令的 stderr 被 2>&1 合并后，
    # PowerShell 5.1 在 $ErrorActionPreference='Stop' 下会抛终止性异常。
    # apksigner 正常工作时也会往 stderr 写警告，那样会把一次成功的打包判成失败。
    $prevEap = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        $sig = & $apksigner verify --print-certs $distApk 2>&1
        $sigExit = $LASTEXITCODE
    }
    finally {
        $ErrorActionPreference = $prevEap
    }
    if ($sigExit -ne 0) {
        throw "APK 签名校验失败：$sig"
    }
    $dn = ($sig | Select-String 'certificate DN' | Select-Object -First 1)
    Write-Host "签名校验通过：$dn"
}
else {
    Write-Warning '找不到 apksigner，跳过签名校验'
}

$size = (Get-Item -LiteralPath $distApk).Length
Write-Host ("APK 大小：{0:N0} 字节" -f $size)
Write-Host 'APK 打包与发布完成'

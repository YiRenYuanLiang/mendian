<#
.SYNOPSIS
  元良科技门店系统 — 异地备份同步（复制到移动硬盘 / 外接盘 / NAS）

.DESCRIPTION
  把本机备份目录（默认 D:\backup\yuanliang）下「已完成」的备份集增量复制到异地介质，
  复制后用备份集自带 manifest.json 里的 SHA-256 逐个校验，确认目标文件与源完全一致。

  目标介质识别（按优先级）：
    1) -TargetDir 显式指定，可给多个（支持本地盘符与 UNC 路径）
    2) 自动扫描各磁盘（可移动 DriveType=2 与固定 DriveType=3——USB 移动硬盘常被
       识别为固定盘），找根目录下已存在的 yuanliang-offsite 目录
       —— 即「插上就同步」，不必每次记盘符；标记目录需人工先建一次

  没插盘时不算失败：记 SKIPPED_NO_TARGET 后正常退出（退出码 0），方便放进计划任务。
  因为是增量同步，插上盘后下一次运行会自动补齐期间缺失的所有备份集。

  安全约束（重要）：
    - 只读源目录；只在目标的 yuanliang-offsite 目录内写入
    - 目标与源在同一块盘时拒绝执行（那不叫异地），演练需显式加 -AllowSameDrive
    - 目标端过期清理必须显式加 -PruneTarget，且只删名字形如 backup-YYYYMMDD-HHmmss 的目录
    - 复制后校验不通过立即报错并保留现场，不做自动删除
    - 源端只复制含 manifest.json 的备份集，避免同步到写了一半的备份

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\scripts\sync-offsite.ps1
  powershell -ExecutionPolicy Bypass -File .\scripts\sync-offsite.ps1 -TargetDir E:\yuanliang-offsite
  powershell -ExecutionPolicy Bypass -File .\scripts\sync-offsite.ps1 -RunBackupFirst
  powershell -ExecutionPolicy Bypass -File .\scripts\sync-offsite.ps1 -VerifyExisting
  powershell -ExecutionPolicy Bypass -File .\scripts\sync-offsite.ps1 -VerifyExisting -Repair
  powershell -ExecutionPolicy Bypass -File .\scripts\sync-offsite.ps1 -PruneTarget -KeepDays 180
#>
[CmdletBinding(SupportsShouldProcess = $true)]
param(
    [string[]]$TargetDir,
    [string]$SourceDir,
    [string]$MarkerName = 'yuanliang-offsite',
    [int]$KeepDays = 180,
    [switch]$RunBackupFirst,
    [switch]$VerifyExisting,
    [switch]$Repair,
    [switch]$PruneTarget,
    [switch]$AllowSameDrive
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$script:LogPath = $null
$script:SetNamePattern = '^backup-\d{8}-\d{6}$'

# ---------------------------------------------------------------- 日志

function Write-Log {
    param([string]$Message, [string]$Level = 'INFO')
    $line = '{0} [{1}] {2}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Level, $Message
    Write-Host $line
    if ($script:LogPath) {
        # -WhatIf:$false —— 演练模式下日志照样要写，否则等于没记录
        try { Add-Content -LiteralPath $script:LogPath -Value $line -Encoding UTF8 -WhatIf:$false } catch { }
    }
}

# ---------------------------------------------------------------- 辅助

function Get-TargetFreeSpace {
    param([string]$Path)
    try {
        $root = [IO.Path]::GetPathRoot($Path)
        if (-not $root) { return $null }
        if ($root.StartsWith('\\')) { return $null }      # UNC 无法可靠取剩余空间
        $id = $root.TrimEnd('\')
        # 读取磁盘信息与演练无关，关掉 WhatIf 避免刷屏
        $save = $WhatIfPreference
        $WhatIfPreference = $false
        try {
            $d = Get-CimInstance Win32_LogicalDisk -Filter "DeviceID='$id'" -ErrorAction Stop
        } finally { $WhatIfPreference = $save }
        if ($d -and $d.FreeSpace -ne $null) { return [int64]$d.FreeSpace }
    } catch { }
    return $null
}

function Get-SetDirectories {
    param([string]$Root)
    if (-not (Test-Path -LiteralPath $Root)) { return @() }
    return @(Get-ChildItem -LiteralPath $Root -Directory -Filter 'backup-*' -ErrorAction SilentlyContinue |
        Where-Object { $_.Name -match $script:SetNamePattern })
}

function Get-CompleteSets {
    param([string]$Root)
    $result = @()
    foreach ($d in (Get-SetDirectories -Root $Root)) {
        if (Test-Path -LiteralPath (Join-Path $d.FullName 'manifest.json')) {
            $result += $d
        } else {
            Write-Log "跳过未完成的备份集（缺 manifest.json）：$($d.Name)" 'WARN'
        }
    }
    return $result
}

function Get-Manifest {
    param([string]$SetPath)
    $mf = Join-Path $SetPath 'manifest.json'
    if (-not (Test-Path -LiteralPath $mf)) { return $null }
    try {
        $raw = Get-Content -LiteralPath $mf -Raw
        if (-not $raw) { return $null }
        return ($raw | ConvertFrom-Json)
    } catch {
        Write-Log "manifest.json 解析失败：$mf（$($_.Exception.Message)）" 'WARN'
        return $null
    }
}

# 按 manifest 校验一个备份集目录的完整性
function Test-SetIntegrity {
    param([string]$SetPath)
    $problems = @()
    $manifest = Get-Manifest -SetPath $SetPath
    if (-not $manifest) { return @('缺少或无法解析 manifest.json') }

    $pairs = @()
    if ($manifest.dumpFile) { $pairs += , @([string]$manifest.dumpFile, [string]$manifest.dumpSha256) }
    if ($manifest.attachmentsFile -and $manifest.attachmentsSha256) {
        $pairs += , @([string]$manifest.attachmentsFile, [string]$manifest.attachmentsSha256)
    }

    foreach ($p in $pairs) {
        $name = $p[0]
        $expect = $p[1]
        $fp = Join-Path $SetPath $name
        if (-not (Test-Path -LiteralPath $fp)) {
            $problems += "缺少文件 $name"
            continue
        }
        $actual = (Get-FileHash -LiteralPath $fp -Algorithm SHA256).Hash
        if ($expect -and ($actual -ne $expect.ToUpperInvariant())) {
            $problems += "SHA-256 不一致 $name（期望 $expect，实际 $actual）"
        }
    }
    return $problems
}

# 源与目标同一备份集逐文件比对（用于 -VerifyExisting）
function Compare-SetWithSource {
    param([string]$SourceSet, [string]$TargetSet)
    $problems = @()
    $srcFiles = @(Get-ChildItem -LiteralPath $SourceSet -File)
    foreach ($f in $srcFiles) {
        $tf = Join-Path $TargetSet $f.Name
        if (-not (Test-Path -LiteralPath $tf)) { $problems += "目标缺少文件 $($f.Name)"; continue }
        $sh = (Get-FileHash -LiteralPath $f.FullName -Algorithm SHA256).Hash
        $th = (Get-FileHash -LiteralPath $tf -Algorithm SHA256).Hash
        if ($sh -ne $th) { $problems += "文件内容不一致 $($f.Name)" }
    }
    return $problems
}

# ---------------------------------------------------------------- 复制

function Copy-BackupSet {
    [CmdletBinding(SupportsShouldProcess = $true)]
    param(
        [Parameter(Mandatory = $true)]$Set,
        [Parameter(Mandatory = $true)][string]$TargetRoot
    )
    # 返回 'OK' | 'FAILED' | 'WHATIF'
    $dest = Join-Path $TargetRoot $Set.Name
    $files = @(Get-ChildItem -LiteralPath $Set.FullName -File)
    $bytes = ($files | Measure-Object -Property Length -Sum).Sum
    if ($bytes -eq $null) { $bytes = 0 }

    if (-not $PSCmdlet.ShouldProcess($dest, "复制备份集（$([math]::Round($bytes/1MB,2)) MB）")) {
        return 'WHATIF'
    }

    New-Item -ItemType Directory -Path $dest -Force | Out-Null
    foreach ($f in $files) {
        Copy-Item -LiteralPath $f.FullName -Destination (Join-Path $dest $f.Name) -Force
    }
    # 保留源目录时间，便于目标端按保留期清理
    try { (Get-Item -LiteralPath $dest).LastWriteTime = $Set.LastWriteTime } catch { }

    $problems = Test-SetIntegrity -SetPath $dest
    if ($problems.Count -gt 0) {
        foreach ($p in $problems) { Write-Log "  校验失败：$p" 'ERROR' }
        return 'FAILED'
    }
    return 'OK'
}

# ---------------------------------------------------------------- 清理

function Remove-ExpiredSets {
    [CmdletBinding(SupportsShouldProcess = $true)]
    param(
        [Parameter(Mandatory = $true)][string]$TargetRoot,
        [Parameter(Mandatory = $true)][int]$Days
    )
    $removed = 0
    $cutoff = (Get-Date).AddDays(-$Days)
    $rootFull = (Resolve-Path -LiteralPath $TargetRoot).Path.TrimEnd('\')

    foreach ($d in (Get-SetDirectories -Root $TargetRoot)) {
        if ($d.LastWriteTime -ge $cutoff) { continue }
        $full = $d.FullName
        # 双保险：只删本同步目录内、名字符合备份集规范的目录
        if (-not $full.StartsWith($rootFull + '\', [StringComparison]::OrdinalIgnoreCase)) {
            Write-Log "  拒绝删除（路径不在同步目录内）：$full" 'WARN'
            continue
        }
        if ($d.Name -notmatch $script:SetNamePattern) { continue }

        if ($PSCmdlet.ShouldProcess($full, "删除过期备份集（早于 $($cutoff.ToString('yyyy-MM-dd'))）")) {
            try {
                Remove-Item -LiteralPath $full -Recurse -Force
                $removed++
                Write-Log "  已删除过期备份集：$($d.Name)"
            } catch {
                Write-Log "  删除失败：$($d.Name)（$($_.Exception.Message)）" 'ERROR'
            }
        }
    }
    return $removed
}

# ---------------------------------------------------------------- 主流程

# 1) 源目录
if (-not $SourceDir) {
    if ($env:BACKUP_DIR) { $SourceDir = $env:BACKUP_DIR } else { $SourceDir = 'D:\backup\yuanliang' }
}
if (-not (Test-Path -LiteralPath $SourceDir)) {
    throw "源备份目录不存在：$SourceDir（请先运行 backup-db.ps1，或用 -SourceDir 指定）"
}
$SourceDir = (Resolve-Path -LiteralPath $SourceDir).Path.TrimEnd('\')
$script:LogPath = Join-Path $SourceDir 'offsite-sync.log'
$statusPath = Join-Path $SourceDir 'offsite-sync-status.json'

Write-Log "===== 异地备份同步开始 ====="
Write-Log "源目录：$SourceDir"
if ($WhatIfPreference) { Write-Log '当前为 -WhatIf 演练模式：只打印将要执行的操作，不会写入任何文件。' 'WARN' }

# 2) 可选：先做一次新备份
if ($RunBackupFirst) {
    $backupScript = Join-Path $PSScriptRoot 'backup-db.ps1'
    if (-not (Test-Path -LiteralPath $backupScript)) { throw "未找到备份脚本：$backupScript" }
    Write-Log '先执行一次本地备份 ...'
    if ($PSCmdlet.ShouldProcess($backupScript, '运行 backup-db.ps1')) {
        & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $backupScript -BackupDir $SourceDir
        if ($LASTEXITCODE -ne 0) { throw "本地备份失败（退出码 $LASTEXITCODE），已中止同步。" }
    }
}

# 3) 解析目标
$targets = @()
if ($TargetDir -and $TargetDir.Count -gt 0) {
    foreach ($t in $TargetDir) { if ($t) { $targets += $t } }
    $mode = '显式指定'
} else {
    # USB 移动硬盘在 Windows 下常被识别为「固定盘」(DriveType=3)，所以两种都扫；
    # 真正的可移动介质（U 盘等）是 DriveType=2。要求根目录下已存在标记目录，
    # 避免误写内部磁盘——标记目录需要人工先建一次。
    $disks = @()
    $saveWI = $WhatIfPreference
    $WhatIfPreference = $false
    try { $disks = @(Get-CimInstance Win32_LogicalDisk -ErrorAction Stop) } catch { $disks = @() } finally { $WhatIfPreference = $saveWI }
    foreach ($d in $disks) {
        if ($d.DriveType -ne 2 -and $d.DriveType -ne 3) { continue }
        if (-not $d.DeviceID) { continue }
        $candidate = Join-Path ($d.DeviceID + '\') $MarkerName
        if (Test-Path -LiteralPath $candidate) {
            $kind = if ($d.DriveType -eq 2) { '可移动' } else { '固定' }
            Write-Log "  发现标记目录：$candidate（$kind，卷标 $($d.VolumeName)）"
            $targets += $candidate
        }
    }
    $mode = "自动识别（扫描可移动/固定盘根目录下的 $MarkerName）"
}
Write-Log "目标识别方式：$mode"

if ($targets.Count -eq 0) {
    Write-Log '未找到任何异地介质，本次跳过（插上移动硬盘后重跑即可自动补齐）。' 'WARN'
    Write-Log "  提示：自动识别需要盘根目录已存在 $MarkerName 目录；也可用 -TargetDir 显式指定。" 'WARN'
    $status = [ordered]@{
        lastRunAt    = (Get-Date).ToString('o')
        lastResult   = 'SKIPPED_NO_TARGET'
        sourceDir    = $SourceDir
        targets      = @()
        note         = '未检测到可移动磁盘或指定的目标目录'
    }
    try { $status | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $statusPath -Encoding UTF8 -WhatIf:$false } catch { }
    Write-Log '===== 结束：SKIPPED_NO_TARGET ====='
    exit 0
}

# 4) 源端备份集
$sourceSets = @(Get-CompleteSets -Root $SourceDir)
Write-Log "源端可用备份集：$($sourceSets.Count) 个"
if ($sourceSets.Count -eq 0) {
    Write-Log '源目录里没有可同步的备份集。' 'WARN'
    exit 0
}

$srcRoot = [IO.Path]::GetPathRoot($SourceDir)
$totalCopied = 0
$totalVerified = 0
$totalRepaired = 0
$totalFailed = 0
$totalWhatIf = 0
$targetReports = @()

foreach ($t in $targets) {
    Write-Log ''
    Write-Log "--- 目标：$t ---"
    $report = [ordered]@{
        root        = $t
        copied      = 0
        verified    = 0
        repaired    = 0
        failed      = 0
        pruned      = 0
        lastSuccess = $null
    }

    # 4.1 安全检查（必须先于建目录，避免在错误的盘上留下空目录）
    $candidate = $t
    if (Test-Path -LiteralPath $t) { $candidate = (Resolve-Path -LiteralPath $t).Path }
    $candidate = $candidate.TrimEnd('\')

    $candRoot = [IO.Path]::GetPathRoot($candidate)
    if ($candRoot -and $srcRoot -and ($candRoot.TrimEnd('\') -ieq $srcRoot.TrimEnd('\')) -and -not $AllowSameDrive) {
        Write-Log "  目标与源在同一块盘（$srcRoot），不构成异地备份，已拒绝。" 'ERROR'
        Write-Log '  如仅做演练，可显式加 -AllowSameDrive。' 'WARN'
        $report.failed = 1
        $totalFailed++
        $targetReports += $report
        continue
    }
    if ($candidate.StartsWith($SourceDir + '\', [StringComparison]::OrdinalIgnoreCase)) {
        Write-Log '  目标位于源目录内部，已拒绝。' 'ERROR'
        $report.failed = 1
        $totalFailed++
        $targetReports += $report
        continue
    }

    # 4.2 落盘目录
    if (-not (Test-Path -LiteralPath $t)) {
        if ($PSCmdlet.ShouldProcess($t, '创建同步目录')) {
            try {
                New-Item -ItemType Directory -Path $t -Force | Out-Null
                Write-Log "  已创建同步目录：$t"
            } catch {
                Write-Log "  无法创建同步目录：$($_.Exception.Message)" 'ERROR'
                $report.failed = 1
                $totalFailed++
                $targetReports += $report
                continue
            }
        }
    }
    if (-not (Test-Path -LiteralPath $t)) {
        Write-Log '  目录不存在（WhatIf），跳过该目标。' 'WARN'
        $targetReports += $report
        continue
    }
    $targetFull = (Resolve-Path -LiteralPath $t).Path.TrimEnd('\')

    # 4.3 空间检查
    $need = 0
    $existingNames = @{}
    foreach ($d in (Get-SetDirectories -Root $targetFull)) { $existingNames[$d.Name] = $true }
    $missing = @()
    foreach ($s in $sourceSets) {
        if (-not $existingNames.ContainsKey($s.Name)) { $missing += $s }
    }
    foreach ($s in $missing) {
        $sum = (Get-ChildItem -LiteralPath $s.FullName -File | Measure-Object -Property Length -Sum).Sum
        if ($sum) { $need += [int64]$sum }
    }
    $free = Get-TargetFreeSpace -Path $targetFull
    if ($free -ne $null) {
        Write-Log ("  目标剩余空间：{0} GB，待复制 {1} MB" -f [math]::Round($free/1GB,2), [math]::Round($need/1MB,2))
        if ($need -gt 0 -and $free -lt ($need * 1.2)) {
            Write-Log '  剩余空间不足（需预留 20% 余量），已跳过该目标。' 'ERROR'
            $report.failed = 1
            $totalFailed++
            $targetReports += $report
            continue
        }
    }

    # 4.4 增量复制
    if ($missing.Count -eq 0) {
        Write-Log '  无新增备份集，无需复制。'
    } else {
        Write-Log "  待复制：$($missing.Count) 个"
        foreach ($s in $missing) {
            Write-Log "  复制 $($s.Name) ..."
            $res = 'FAILED'
            try {
                $res = Copy-BackupSet -Set $s -TargetRoot $targetFull
            } catch {
                Write-Log "  复制异常：$($_.Exception.Message)" 'ERROR'
                $res = 'FAILED'
            }
            if ($res -eq 'OK') {
                Write-Log "  [OK] $($s.Name) 已复制并通过 SHA-256 校验"
                $report.copied++
                $totalCopied++
            } elseif ($res -eq 'WHATIF') {
                Write-Log "  [演练] $($s.Name) 未实际复制"
                $totalWhatIf++
            } else {
                Write-Log "  [失败] $($s.Name)" 'ERROR'
                $report.failed++
                $totalFailed++
            }
        }
    }

    # 4.5 已有副本复核
    if ($VerifyExisting) {
        $checked = 0
        foreach ($s in $sourceSets) {
            $tp = Join-Path $targetFull $s.Name
            if (-not (Test-Path -LiteralPath $tp)) { continue }
            $problems = Compare-SetWithSource -SourceSet $s.FullName -TargetSet $tp
            $checked++
            if ($problems.Count -eq 0) {
                $report.verified++
                $totalVerified++
                continue
            }

            foreach ($p in $problems) { Write-Log "  复核不一致 $($s.Name)：$p" 'ERROR' }

            if ($Repair) {
                Write-Log "  尝试重新复制以修复 $($s.Name) ..."
                if ($PSCmdlet.ShouldProcess($tp, '删除损坏副本并重新复制')) {
                    try { Remove-Item -LiteralPath $tp -Recurse -Force } catch {
                        Write-Log "  无法删除损坏副本：$($_.Exception.Message)" 'ERROR'
                    }
                }
                $res = 'FAILED'
                try { $res = Copy-BackupSet -Set $s -TargetRoot $targetFull } catch {
                    Write-Log "  修复复制异常：$($_.Exception.Message)" 'ERROR'
                }
                if ($res -eq 'OK') {
                    Write-Log "  [OK] $($s.Name) 已修复并通过 SHA-256 校验"
                    $report.repaired++
                    $report.verified++
                    $totalVerified++
                    $totalRepaired++
                } elseif ($res -eq 'WHATIF') {
                    Write-Log "  [演练] $($s.Name) 未实际修复"
                    $totalWhatIf++
                } else {
                    Write-Log "  [失败] $($s.Name) 修复未成功" 'ERROR'
                    $report.failed++
                    $totalFailed++
                }
            } else {
                Write-Log "  未加 -Repair，仅报告不覆盖。加 -Repair 可重新复制修复。" 'WARN'
                $report.failed++
                $totalFailed++
            }
        }
        Write-Log "  已复核 $checked 个已有副本。"
    }

    # 4.6 目标端清理
    if ($PruneTarget) {
        Write-Log "  清理目标端早于 $KeepDays 天的备份集 ..."
        $n = Remove-ExpiredSets -TargetRoot $targetFull -Days $KeepDays
        $report.pruned = $n
    } else {
        $old = @(Get-SetDirectories -Root $targetFull | Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-$KeepDays) })
        if ($old.Count -gt 0) {
            Write-Log "  目标端有 $($old.Count) 个早于 $KeepDays 天的备份集（未加 -PruneTarget，不删除）。" 'WARN'
        }
    }

    if ($report.failed -eq 0) { $report.lastSuccess = (Get-Date).ToString('o') }
    $targetReports += $report
}

# 5) 状态文件
$status = [ordered]@{
    lastRunAt      = (Get-Date).ToString('o')
    lastResult     = if ($totalFailed -gt 0) { 'FAILED' } else { 'OK' }
    sourceDir      = $SourceDir
    sourceSets     = $sourceSets.Count
    copiedTotal    = $totalCopied
    verifiedTotal  = $totalVerified
    repairedTotal  = $totalRepaired
    failedTotal    = $totalFailed
    keepDays       = $KeepDays
    targets        = $targetReports
}
try { $status | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath $statusPath -Encoding UTF8 -WhatIf:$false } catch { }

Write-Log ''
if ($totalWhatIf -gt 0) {
    Write-Log "汇总（演练模式，未实际落盘）：计划处理 $totalWhatIf 个，已复制 $totalCopied 个，复核 $totalVerified 个，失败 $totalFailed 个"
} else {
    Write-Log "汇总：复制 $totalCopied 个，复核 $totalVerified 个，修复 $totalRepaired 个，失败 $totalFailed 个"
}
if ($totalFailed -gt 0) {
    Write-Log "===== 结束：FAILED（$totalFailed 项） =====" 'ERROR'
    exit 1
}
Write-Log '===== 结束：OK ====='
exit 0

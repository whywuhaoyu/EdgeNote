$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

function Assert-PlainPath([string]$Path) {
    for ($part = $Path; $part; $part = [IO.Path]::GetDirectoryName($part)) {
        try { $attributes = [IO.File]::GetAttributes($part) }
        catch [IO.FileNotFoundException], [IO.DirectoryNotFoundException] { continue }
        if ($attributes -band [IO.FileAttributes]::ReparsePoint) {
            throw "目录或文件使用了重解析点：$part"
        }
    }
}

function Read-JsonFile([string]$Path) {
    Assert-PlainPath $Path
    [IO.File]::ReadAllText($Path, [Text.Encoding]::UTF8) | ConvertFrom-Json
}

function Get-Digest([string]$Path) {
    Assert-PlainPath $Path
    if (-not [IO.File]::Exists($Path)) { throw "文件不存在：$Path" }
    $stream = [IO.File]::OpenRead($Path)
    $sha = [Security.Cryptography.SHA256]::Create()
    try { [BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-', '').ToLowerInvariant() }
    finally { $sha.Dispose(); $stream.Dispose() }
}

function Write-JsonFile([string]$Path, $Value) {
    $temporary = Join-Path ([IO.Path]::GetDirectoryName($Path)) ([guid]::NewGuid().ToString('N') + '.tmp')
    try {
        [IO.File]::WriteAllText($temporary, ($Value | ConvertTo-Json -Compress -Depth 6), [Text.UTF8Encoding]::new($false))
        if ([IO.File]::Exists($Path)) { [IO.File]::Replace($temporary, $Path, [NullString]::Value) }
        else { [IO.File]::Move($temporary, $Path) }
    } finally {
        if ([IO.File]::Exists($temporary)) { [IO.File]::Delete($temporary) }
    }
}

function Copy-Verified([string]$Source, [string]$Target, [string]$Digest) {
    Assert-PlainPath $Source
    Assert-PlainPath $Target
    $expected = if ($Digest) { $Digest } else { Get-Digest $Source }
    [IO.File]::Copy($Source, $Target, $false)
    if ((Get-Digest $Target) -cne $expected) { throw "复制后校验失败：$Target" }
    $expected
}

function Read-ProgramVersion([string]$Path) {
    $info = [Diagnostics.FileVersionInfo]::GetVersionInfo($Path)
    if ($info.ProductName -cne 'EdgeNote' -or $info.FileDescription -cne 'EdgeNote' -or
        $info.CompanyName -cne 'edgenote' -or $info.ProductVersion -cne $info.FileVersion -or
        $info.FileVersion -notmatch '^\d+\.\d+\.\d+$') {
        throw "程序身份无法确认，已保留原文件：$Path"
    }
    [version]$info.FileVersion
}

function Confirm-ApplicationClosed {
    if ([EdgeNoteSetup.Windows]::FindWindowW('local.edgenote.prototype-sic', 'local.edgenote.prototype-siw') -ne [IntPtr]::Zero) {
        throw '请先从托盘菜单正常退出悬笺，确认草稿保存后再运行部署。'
    }
    foreach ($process in @(Get-Process -Name 'EdgeNote' -ErrorAction SilentlyContinue)) {
        try {
            if ($process.SessionId -eq $sessionId -and ($process.Path -ieq $target -or -not $process.Path)) {
                throw '原悬笺程序仍在运行，请从托盘菜单正常退出后重试。'
            }
        } finally { $process.Dispose() }
    }
}

function Open-LibraryLock([string]$Directory) {
    if (-not [IO.Directory]::Exists($Directory)) { return }
    $path = Join-Path $Directory 'edgenote.lock'
    Assert-PlainPath $path
    try { [IO.File]::Open($path, 'OpenOrCreate', 'ReadWrite', 'None') }
    catch { throw "当前资料库仍在使用或不可写。请退出正在使用它的悬笺后重试：$Directory" }
}

function Get-ActiveLibrary([string]$Root) {
    $selection = Join-Path $Root 'edgenote-library.json'
    Assert-PlainPath $selection
    if (-not [IO.File]::Exists($selection)) { return $Root }
    $directory = [string](Read-JsonFile $selection).active
    if ($directory.StartsWith('\\?\UNC\', [StringComparison]::OrdinalIgnoreCase)) {
        $directory = '\\' + $directory.Substring(8)
    } elseif ($directory.StartsWith('\\?\', [StringComparison]::Ordinal)) {
        $directory = $directory.Substring(4)
    }
    if ($directory -notmatch '^(?:[a-zA-Z]:[\\/]|\\\\[^\\.][^\\]*\\[^\\]+)') {
        throw '已有资料库的路径无效，请先在旧版的「数据与备份」中核对。'
    }
    $directory = [IO.Path]::GetFullPath($directory)
    Assert-PlainPath $directory
    if (-not [IO.Directory]::Exists($directory)) { throw "现用资料库无法访问：$directory" }
    $directory
}

function Backup-Library([string]$Directory, [string]$Destination) {
    $names = @('edgenote-library.json', 'edgenote-v3.json', 'edgenote-v3.json.bak',
        'edgenote-v2.json', 'edgenote-v2.json.bak', 'edgenote.json', 'edgenote.json.bak',
        'calendar-preferences.json', 'calendar-preferences.json.bak', 'reminders.json', 'reminders.json.bak')
    foreach ($name in $names) {
        $path = Join-Path $Directory $name
        Assert-PlainPath $path
        if ([IO.Directory]::Exists($path)) { throw "资料文件路径指向目录：$path" }
        if (-not [IO.File]::Exists($path)) { continue }
        [IO.Directory]::CreateDirectory($Destination) > $null
        @{ name = $name; sha256 = (Copy-Verified $path (Join-Path $Destination $name)) }
    }
}

function Confirm-Shortcut {
    Assert-PlainPath $shortcutPath
    if ([IO.Directory]::Exists($shortcutPath)) { throw "开始菜单入口位置已被占用：$shortcutPath" }
    if (-not [IO.File]::Exists($shortcutPath)) { return $false }
    $existing = $shell.CreateShortcut($shortcutPath)
    if ($existing.TargetPath -ine $target -or $existing.Arguments -or $existing.WorkingDirectory -ine $homePath) {
        throw "开始菜单已有其他悬笺入口，已保留原快捷方式：$shortcutPath"
    }
    $true
}

function New-Shortcut {
    if (Confirm-Shortcut) { return }
    [IO.Directory]::CreateDirectory($programs) > $null
    $temporary = Join-Path $programs ([guid]::NewGuid().ToString('N') + '.lnk')
    try {
        $shortcut = $shell.CreateShortcut($temporary)
        $shortcut.TargetPath = $target
        $shortcut.WorkingDirectory = $homePath
        $shortcut.Description = '悬笺 EdgeNote 桌面纸笺'
        $shortcut.Save()
        [IO.File]::Move($temporary, $shortcutPath)
    } finally {
        if ([IO.File]::Exists($temporary)) { [IO.File]::Delete($temporary) }
    }
}

function Start-Candidate([string]$Receipt, [string]$Version) {
    $previousReceipt = $env:EDGENOTE_INSTALL_READY_FILE
    try {
        $env:EDGENOTE_INSTALL_READY_FILE = $Receipt
        $script:startedProcess = Start-Process -FilePath $target -WorkingDirectory $homePath -WindowStyle Hidden -PassThru
    } finally { $env:EDGENOTE_INSTALL_READY_FILE = $previousReceipt }
    $deadline = [Diagnostics.Stopwatch]::StartNew()
    while ($deadline.Elapsed.TotalSeconds -lt 35) {
        if ($script:startedProcess.HasExited) { throw "候选程序在就绪前退出（退出码 $($script:startedProcess.ExitCode)）。" }
        if ([IO.File]::Exists($Receipt)) {
            $ready = Read-JsonFile $Receipt
            if ($ready.pid -ne $script:startedProcess.Id -or $ready.version -cne $Version) {
                throw '启动回执与本次运行的程序不一致。'
            }
            if ($script:startedProcess.HasExited) { throw '候选程序刚启动便退出。' }
            return
        }
        Start-Sleep -Milliseconds 180
    }
    throw '候选程序启动未确认。请关闭悬笺后再运行这份部署包。'
}

function Restore-Program($Transaction, [string]$Directory) {
    Confirm-ApplicationClosed
    if ((Get-Digest $target) -cne $Transaction.newSha256) { throw '待恢复的程序已发生变化，已保留备份供核对。' }
    if ($Transaction.oldSha256) {
        $oldProgram = Join-Path $Directory 'backup\EdgeNote.exe'
        $restoring = Join-Path $Directory ([guid]::NewGuid().ToString('N') + '.restore')
        $null = Copy-Verified $oldProgram $restoring $Transaction.oldSha256
        [IO.File]::Replace($restoring, $target, [NullString]::Value)
        if ((Get-Digest $target) -cne $Transaction.oldSha256) { throw '恢复后的程序校验失败。' }
    } else {
        [IO.File]::Move($target, (Join-Path $Directory '未启动的候选.exe'))
    }
    [IO.File]::Move($pendingPath, (Join-Path $Directory '已恢复.json'))
}

$installLock = $null
$libraryLock = $null
$startedProcess = $null
$receipt = $null
try {
    $package = [IO.Path]::GetFullPath($env:EDGENOTE_SETUP_SOURCE)
    $source = Join-Path $package 'EdgeNote.exe'
    $manifest = Join-Path $package '部署清单.json'
    if (-not [IO.File]::Exists($source) -or -not [IO.File]::Exists($manifest)) { throw '请先完整解压部署包。' }
    $payload = Read-JsonFile $manifest
    if ($payload.format -ne 1 -or $payload.application -cne 'local.edgenote.prototype' -or
        $payload.version -notmatch '^\d+\.\d+\.\d+$' -or $payload.sha256 -cnotmatch '^[0-9a-f]{64}$') {
        throw '部署清单无效，请重新获取完整压缩包。'
    }
    $sourceHash = Get-Digest $source
    if ($sourceHash -cne $payload.sha256) { throw '包内程序 SHA-256 与部署清单不一致，请重新获取部署包。' }
    $channel = $payload.PSObject.Properties['channel']
    if ($channel -and $channel.Value -cin @('sale', 'public')) {
        $signed = Get-AuthenticodeSignature -LiteralPath $source
        $publisher = [Security.Cryptography.X509Certificates.X509NameType]::SimpleName
        if ($signed.Status -ne 'Valid' -or !$signed.TimeStamperCertificate -or
            $signed.SignerCertificate.Thumbprint -ne $payload.signer -or
            $signed.SignerCertificate.GetNameInfo($publisher, $false) -ne $payload.publisher) {
            throw '无法验证部署包发行者，请从原发行入口重新获取。'
        }
    }
    $sourceVersion = Read-ProgramVersion $source
    if ($sourceVersion -ne [version]$payload.version -or $sourceVersion -lt [version]'0.4.0') { throw '包内程序版本与部署清单不符。' }

    $homePath = [IO.Path]::GetFullPath((Join-Path $env:LOCALAPPDATA 'Programs\EdgeNote'))
    $target = Join-Path $homePath 'EdgeNote.exe'
    $dataRoot = Join-Path $homePath 'data'
    $programs = [IO.Path]::GetFullPath((Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'))
    $shortcutPath = Join-Path $programs '悬笺 EdgeNote.lnk'
    $setupDirectory = Join-Path $homePath '.edgenote-setup'
    $pendingPath = Join-Path $setupDirectory 'pending.json'
    $installedPath = Join-Path $setupDirectory 'installed.json'
    $installLockPath = Join-Path $setupDirectory 'installer.lock'
    foreach ($path in @($target, $dataRoot, $shortcutPath, $pendingPath, $installedPath, $installLockPath)) { Assert-PlainPath $path }
    if ($source -ieq $target) { throw '请将部署包解压到安装目录以外的文件夹。' }
    $shell = New-Object -ComObject WScript.Shell
    $hasShortcut = Confirm-Shortcut
    [IO.Directory]::CreateDirectory($setupDirectory) > $null
    try { $installLock = [IO.File]::Open($installLockPath, 'OpenOrCreate', 'ReadWrite', 'None') }
    catch { throw '无法取得部署锁。若另一个部署窗口仍在运行，请等待它结束。' }
    $sessionId = [Diagnostics.Process]::GetCurrentProcess().SessionId
    Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
namespace EdgeNoteSetup {
    public static class Windows {
        [DllImport("user32.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
        public static extern IntPtr FindWindowW(string className, string windowName);
    }
}
"@
    Confirm-ApplicationClosed
    $hasShortcut = Confirm-Shortcut
    if ([IO.Directory]::Exists($target)) { throw "已有同名目录，无法安装：$target" }
    $currentHash = if ([IO.File]::Exists($target)) { Get-Digest $target } else { '' }
    $installed = if ([IO.File]::Exists($installedPath)) { Read-JsonFile $installedPath } else { $null }
    $transaction = $null
    $transactionDirectory = $null
    if ([IO.File]::Exists($pendingPath)) {
        $transaction = Read-JsonFile $pendingPath
        if ($transaction.id -cnotmatch '^[0-9a-f]{32}$' -or $transaction.newSha256 -cnotmatch '^[0-9a-f]{64}$' -or
            ($transaction.oldSha256 -and $transaction.oldSha256 -cnotmatch '^[0-9a-f]{64}$')) {
            throw '上次部署记录无法确认，已保留现有程序与资料。'
        }
        $transactionDirectory = Join-Path $setupDirectory $transaction.id
        Assert-PlainPath $transactionDirectory
        if ($currentHash -ceq $transaction.oldSha256 -or ($installed -and $installed.sha256 -ceq $currentHash -and $currentHash -ceq $transaction.newSha256)) {
            [IO.File]::Move($pendingPath, (Join-Path $transactionDirectory '上次中断.json'))
            $transaction = $null
        } elseif ($currentHash -cne $transaction.newSha256 -or $sourceHash -cne $transaction.newSha256) {
            throw '有一笔尚未完成的升级。请用上一次的完整部署包继续处理。'
        }
    }

    if (-not $transaction -and $currentHash -cne $sourceHash) {
        if ($currentHash) {
            $oldVersion = Read-ProgramVersion $target
            $knownLegacy = $oldVersion -eq [version]'0.3.0' -and $hasShortcut -and -not $installed
            $knownManaged = $installed -and $installed.application -ceq $payload.application -and $installed.sha256 -ceq $currentHash -and
                $installed.version -ceq $oldVersion.ToString() -and $hasShortcut
            if (-not ($knownLegacy -or $knownManaged)) { throw '现有程序或开始菜单入口无法确认为一键部署版，已保留原安装。' }
            if ($oldVersion -ge $sourceVersion) { throw "已安装版本 $oldVersion，部署包须使用更高版本。" }
        } elseif ($installed) {
            throw '安装记录仍在，但原程序已缺失。已保留安装目录，请先核对旧安装。'
        }
        $id = [guid]::NewGuid().ToString('N')
        $transactionDirectory = Join-Path $setupDirectory $id
        [IO.Directory]::CreateDirectory($transactionDirectory) > $null
        $staged = Join-Path $transactionDirectory '待安装.exe'
        $null = Copy-Verified $source $staged $sourceHash
        $backup = Join-Path $transactionDirectory 'backup'
        if ($currentHash -or [IO.Directory]::Exists($dataRoot)) {
            $activeLibrary = Get-ActiveLibrary $dataRoot
            $libraryLock = Open-LibraryLock $activeLibrary
            if ((Get-ActiveLibrary $dataRoot) -ine $activeLibrary) { throw '资料库位置在备份前发生变化，请关闭其他悬笺后重试。' }
            [IO.Directory]::CreateDirectory($backup) > $null
            if ($currentHash) { $null = Copy-Verified $target (Join-Path $backup 'EdgeNote.exe') $currentHash }
            $rootFiles = @(Backup-Library $dataRoot (Join-Path $backup '原数据根'))
            $activeFiles = if ($activeLibrary -ine $dataRoot) { @(Backup-Library $activeLibrary (Join-Path $backup '活动外部库')) }
            Write-JsonFile (Join-Path $backup '备份清单.json') @{
                oldSha256 = $currentHash; dataRoot = $dataRoot; rootFiles = $rootFiles; activeLibrary = $activeLibrary; activeFiles = $activeFiles
            }
        }
        Confirm-ApplicationClosed
        $transaction = @{ id = $id; oldSha256 = $currentHash; newSha256 = $sourceHash }
        Write-JsonFile $pendingPath $transaction
        if ($currentHash) { [IO.File]::Replace($staged, $target, [NullString]::Value) }
        else { [IO.File]::Move($staged, $target) }
        if ($libraryLock) { $libraryLock.Dispose(); $libraryLock = $null }
    }

    if ((Get-Digest $target) -cne $sourceHash) { throw '安装后的程序 SHA-256 校验失败。' }
    $receipt = Join-Path $setupDirectory ([guid]::NewGuid().ToString('N') + '.ready.json')
    try { Start-Candidate $receipt $payload.version }
    catch {
        $why = $_.Exception.Message
        if ($transaction -and (-not $startedProcess -or $startedProcess.HasExited)) {
            Restore-Program $transaction $transactionDirectory
            throw "$why 新程序已撤回，原有资料未回写。可在安装目录中查看备份。"
        }
        throw
    }
    New-Shortcut
    Write-JsonFile $installedPath $payload
    if ($transaction) { [IO.File]::Move($pendingPath, (Join-Path $transactionDirectory '已完成.json')) }
    Write-Host "悬笺 $($payload.version) 已部署并启动。安装目录：$homePath"
    if ($transaction -and $transaction.oldSha256) { Write-Host "更新前备份：$transactionDirectory\backup" }
} catch {
    Write-Host "部署未完成：$($_.Exception.Message)"
    exit 1
} finally {
    if ($libraryLock) { $libraryLock.Dispose() }
    if ($installLock) { $installLock.Dispose() }
    if ($startedProcess) { $startedProcess.Dispose() }
    if ($receipt -and [IO.File]::Exists($receipt)) { [IO.File]::Delete($receipt) }
}

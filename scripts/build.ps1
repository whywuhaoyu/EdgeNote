param([switch]$DebugBuild, [switch]$RustTest, [string]$SalesPublicKeyFile)

if ($DebugBuild -and $RustTest) { throw '请选择调试构建或 Rust 单元测试。' }

$ErrorActionPreference = 'Stop'
$projectRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$localCache = 'F:\10_AI\Cache\PersonalBuilds'
$localGuard = 'F:\10_AI\AppData\PersonalBuildTools\build-guard.ps1'
$lease = $null
$releaseAssets = $null
$portableRelease = !$DebugBuild -and !$RustTest
$previousEnvironment = @{}

function Get-ReleasePathMappings([string]$Target, [string]$BuildDirectory, [string]$Cache) {
    $userDirectory = [Environment]::GetFolderPath('UserProfile')
    $cargoDirectory = if ($env:CARGO_HOME) { $env:CARGO_HOME } else { Join-Path $userDirectory '.cargo' }
    $rustupDirectory = if ($env:RUSTUP_HOME) { $env:RUSTUP_HOME } else { Join-Path $userDirectory '.rustup' }
    $mappings = [ordered]@{
        home = $userDirectory
        cargo = $cargoDirectory
        rustup = $rustupDirectory
        source = $projectRoot
        cache = $Cache
        target = $Target
        build = $BuildDirectory
    }
    foreach ($entry in $mappings.GetEnumerator()) {
        if (!$entry.Value) { continue }
        $absolute = [IO.Path]::GetFullPath($entry.Value).TrimEnd('\', '/')
        if ($absolute.Length -le 2) { continue }
        $withBackslashes = $absolute.Replace('/', '\')
        foreach ($prefix in @($withBackslashes, $withBackslashes.Replace('\', '/')) | Select-Object -Unique) {
            [pscustomobject]@{ Prefix = $prefix; Alias = "/edgenote/$($entry.Key)" }
        }
    }
}

function Assert-ShareableRelease([string]$Executable, [object[]]$Mappings) {
    $binary = [Text.Encoding]::Latin1.GetString([IO.File]::ReadAllBytes($Executable))
    foreach ($mapping in $Mappings) {
        foreach ($encoding in @([Text.Encoding]::UTF8, [Text.Encoding]::Unicode)) {
            $needle = [Text.Encoding]::Latin1.GetString($encoding.GetBytes($mapping.Prefix))
            if ($binary.Contains($needle, [StringComparison]::OrdinalIgnoreCase)) {
                throw '生成的程序含有本机构建路径，已停止输出部署版本。'
            }
        }
    }
    if ($binary -match '(?is)RSDS.{20}(?:[a-z]:[\\/]|\\\\)[^\x00]{0,260}\.pdb\x00') {
        throw '生成的程序含有绝对调试文件路径，已停止输出部署版本。'
    }
}

Push-Location -LiteralPath $projectRoot
try {
    $buildEnvironment = @{}
    $tauriConfig = if (!$portableRelease -and $env:TAURI_CONFIG) { $env:TAURI_CONFIG | ConvertFrom-Json -AsHashtable } else { @{} }
    if ((Test-Path -LiteralPath '.cargo/config.toml' -PathType Leaf) -and
        (Test-Path -LiteralPath $localCache -PathType Container) -and (Test-Path -LiteralPath $localGuard -PathType Leaf)) {
        . $localGuard
        $lease = Enter-PersonalBuildGuard -ProjectName EdgeNote
        if ($null -eq $lease) { throw '悬笺正在构建或清理缓存，请等当前操作结束。' }

        if ([IO.DriveInfo]::new('F').AvailableFreeSpace -lt 30GB) {
            throw "F 盘可用空间不足 30 GiB。构建目录位于 $localCache\EdgeNote。"
        }
        $buildRoot = Join-Path $localCache 'EdgeNote'
        $targetRoot = Join-Path $buildRoot 'cargo-target'
        $nativeRoot = Join-Path $buildRoot 'dist-native'
        $webDist = Join-Path $buildRoot 'web-dist'
        if (-not $tauriConfig.build) { $tauriConfig.build = @{} }
        # Tauri 会先尝试将盘符路径解析为 URL，扩展路径前缀可明确它是本地目录。
        $tauriConfig.build.frontendDist = '\\?\' + $webDist
        $buildEnvironment = @{
            CARGO_TARGET_DIR = $targetRoot
            CARGO_BUILD_BUILD_DIR = (Join-Path $buildRoot 'cargo-build')
            EDGENOTE_WEB_DIST = $webDist
            TAURI_CONFIG = ($tauriConfig | ConvertTo-Json -Depth 50 -Compress)
        }
    } else {
        $targetRoot = if ($env:CARGO_TARGET_DIR) {
            [IO.Path]::GetFullPath($env:CARGO_TARGET_DIR)
        } else {
            Join-Path $projectRoot 'src-tauri\target'
        }
        $nativeRoot = Join-Path $projectRoot 'dist-native'
    }

    if ($portableRelease) {
        # Tauri embeds frontendDist verbatim. Build into a fresh relative directory
        # so neither a local path nor files left from another build enter the program.
        $workRoot = Join-Path $projectRoot 'work'
        [void][IO.Directory]::CreateDirectory($workRoot)
        if ((Get-Item -LiteralPath $workRoot -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) {
            throw '部署构建的临时目录不能使用目录联接。'
        }
        $assetsRelative = 'work/release-assets-' + [guid]::NewGuid().ToString('N')
        $releaseAssets = Join-Path $projectRoot $assetsRelative
        [void][IO.Directory]::CreateDirectory($releaseAssets)
        if (-not $tauriConfig.build) { $tauriConfig.build = @{} }
        $tauriConfig.build.frontendDist = "../$assetsRelative"
        $buildEnvironment.EDGENOTE_WEB_DIST = $releaseAssets
        $buildEnvironment.TAURI_CONFIG = $tauriConfig | ConvertTo-Json -Depth 50 -Compress

        $mappings = @(Get-ReleasePathMappings $targetRoot ($buildEnvironment.CARGO_BUILD_BUILD_DIR ?? $env:CARGO_BUILD_BUILD_DIR) $buildRoot)
        $separator = [char]31
        $flags = if ($env:CARGO_ENCODED_RUSTFLAGS) { $env:CARGO_ENCODED_RUSTFLAGS.Split($separator) } else { $env:RUSTFLAGS -split '\s+' }
        $remaps = @($mappings | ForEach-Object { "--remap-path-prefix=$($_.Prefix)=$($_.Alias)" })
        $buildEnvironment.CARGO_ENCODED_RUSTFLAGS = (@($flags | Where-Object { $_ }) + $remaps) -join $separator
        $buildEnvironment.EDGENOTE_SHARE_BUILD = '1'
    }
    foreach ($name in $buildEnvironment.Keys) {
        $previousEnvironment[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
        [Environment]::SetEnvironmentVariable($name, $buildEnvironment[$name], 'Process')
    }

    if ($portableRelease) {
        & npm.cmd run build -- --outDir $releaseAssets
    } else {
        & npm.cmd run build
    }
    if ($LASTEXITCODE -ne 0) { throw '前端构建失败。' }

    $action = if ($RustTest) { 'test' } else { 'build' }
    $arguments = @($action, '--locked', '--manifest-path', (Join-Path $projectRoot 'src-tauri\Cargo.toml'))
    if ($SalesPublicKeyFile) {
        $name = 'EDGENOTE_SALES_PUBLIC_KEY'
        $previousEnvironment[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
        $publicKey = (Get-Content -LiteralPath $SalesPublicKeyFile -Raw -Encoding utf8).Trim()
        if ([Convert]::FromBase64String($publicKey).Length -ne 64) { throw '商用公钥须为 64 字节 P-256 公钥坐标。' }
        [Environment]::SetEnvironmentVariable($name, $publicKey, 'Process')
        $arguments += @('--features', 'commercial')
    }
    if (-not $DebugBuild -and -not $RustTest) { $arguments += '--release' }
    & cargo @arguments
    if ($LASTEXITCODE -ne 0) { throw "Rust 执行失败。操作 $action，退出码 $LASTEXITCODE。" }
    if ($RustTest) { return }

    $profile = if ($DebugBuild) { 'debug' } else { 'release' }
    $executable = Join-Path $targetRoot "$profile\edgenote.exe"
    if ($portableRelease) { Assert-ShareableRelease $executable $mappings }
    $version = (Get-Content -LiteralPath 'package.json' -Raw | ConvertFrom-Json).version
    $buildSuffix = "$(if ($SalesPublicKeyFile) { '-商用' })$(if ($DebugBuild) { '-调试' })"
    $outputDirectory = Join-Path $nativeRoot "EdgeNote-Windows-$version$buildSuffix"
    [void][IO.Directory]::CreateDirectory($outputDirectory)
    $result = Join-Path $outputDirectory 'EdgeNote.exe'
    Copy-Item -LiteralPath $executable -Destination $result -Force
    Get-FileHash -LiteralPath $result -Algorithm SHA256
} finally {
    foreach ($name in $previousEnvironment.Keys) {
        [Environment]::SetEnvironmentVariable($name, $previousEnvironment[$name], 'Process')
    }
    try {
        if ($releaseAssets -and [IO.Directory]::Exists($releaseAssets)) {
            $stage = Get-Item -LiteralPath $releaseAssets -Force
            if ($stage.Parent.FullName -eq (Join-Path $projectRoot 'work') -and
                $stage.Name -cmatch '^release-assets-[a-f0-9]{32}$' -and
                !($stage.Attributes -band [IO.FileAttributes]::ReparsePoint) -and
                !($stage.Parent.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
                [IO.Directory]::Delete($stage.FullName, $true)
            }
        }
    } finally {
        if ($null -ne $lease) { $lease.Dispose() }
        Pop-Location
    }
}

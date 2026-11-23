param([switch]$DebugBuild)

$ErrorActionPreference = 'Stop'
$projectRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$releaseAssets = $null
$previousEnvironment = @{}

function Get-ReleasePathMappings([string]$Target) {
    $userDirectory = [Environment]::GetFolderPath('UserProfile')
    $cargoDirectory = if ($env:CARGO_HOME) { $env:CARGO_HOME } else { Join-Path $userDirectory '.cargo' }
    $rustupDirectory = if ($env:RUSTUP_HOME) { $env:RUSTUP_HOME } else { Join-Path $userDirectory '.rustup' }
    $mappings = [ordered]@{
        home = $userDirectory
        cargo = $cargoDirectory
        rustup = $rustupDirectory
        source = $projectRoot
        target = $Target
        build = $env:CARGO_BUILD_BUILD_DIR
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
    $targetRoot = if ($env:CARGO_TARGET_DIR) { [IO.Path]::GetFullPath($env:CARGO_TARGET_DIR) } else { Join-Path $projectRoot 'src-tauri\target' }
    if ($DebugBuild) {
        & npm.cmd run build
    } else {
        # Tauri 会原样嵌入前端目录。用新建的相对目录隔离发送者路径和历史输出。
        $workRoot = Join-Path $projectRoot 'work'
        [void][IO.Directory]::CreateDirectory($workRoot)
        if ((Get-Item -LiteralPath $workRoot -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) {
            throw '部署构建的临时目录不能使用目录联接。'
        }
        $assetsRelative = 'work/release-assets-' + [guid]::NewGuid().ToString('N')
        $releaseAssets = Join-Path $projectRoot $assetsRelative
        [void][IO.Directory]::CreateDirectory($releaseAssets)
        $mappings = @(Get-ReleasePathMappings $targetRoot)
        $separator = [char]31
        $flags = if ($env:CARGO_ENCODED_RUSTFLAGS) { $env:CARGO_ENCODED_RUSTFLAGS.Split($separator) } else { $env:RUSTFLAGS -split '\s+' }
        $remaps = @($mappings | ForEach-Object { "--remap-path-prefix=$($_.Prefix)=$($_.Alias)" })
        $buildEnvironment = @{
            TAURI_CONFIG = (@{ build = @{ frontendDist = "../$assetsRelative" } } | ConvertTo-Json -Depth 4 -Compress)
            CARGO_ENCODED_RUSTFLAGS = (@($flags | Where-Object { $_ }) + $remaps) -join $separator
            EDGENOTE_SHARE_BUILD = '1'
        }
        foreach ($name in $buildEnvironment.Keys) {
            $previousEnvironment[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
            [Environment]::SetEnvironmentVariable($name, $buildEnvironment[$name], 'Process')
        }
        & npm.cmd run build -- --outDir $releaseAssets
    }
    if ($LASTEXITCODE -ne 0) { throw '前端构建失败。' }

    $arguments = @('build','--locked','--manifest-path',(Join-Path $projectRoot 'src-tauri\Cargo.toml'))
    if (-not $DebugBuild) { $arguments += '--release' }
    & cargo @arguments
    if ($LASTEXITCODE -ne 0) { throw '原生层构建失败。' }
    $profile = if ($DebugBuild) { 'debug' } else { 'release' }
    $executable = Join-Path $targetRoot "$profile\edgenote.exe"
    if (-not $DebugBuild) { Assert-ShareableRelease $executable $mappings }

    $version = (Get-Content -LiteralPath 'package.json' -Raw | ConvertFrom-Json).version
    $buildSuffix = if ($DebugBuild) { '-调试' } else { '' }
    $outputDirectory = Join-Path $projectRoot ('dist-native\EdgeNote-Windows-' + $version + $buildSuffix)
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
        Pop-Location
    }
}

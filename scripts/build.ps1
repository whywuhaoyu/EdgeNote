param([switch]$DebugBuild)
$ErrorActionPreference = 'Stop'
$projectRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
Push-Location -LiteralPath $projectRoot
try {
    & npm.cmd run build
    if ($LASTEXITCODE -ne 0) { throw '前端构建失败。' }
    $arguments = @('build','--locked','--manifest-path',(Join-Path $projectRoot 'src-tauri\Cargo.toml'))
    if (-not $DebugBuild) { $arguments += '--release' }
    & cargo @arguments
    if ($LASTEXITCODE -ne 0) { throw '原生层构建失败。' }
    $profile = if ($DebugBuild) { 'debug' } else { 'release' }
    $executable = Join-Path $projectRoot ('src-tauri\target\' + $profile + '\edgenote.exe')
    $version = (Get-Content -LiteralPath 'package.json' -Raw | ConvertFrom-Json).version
    $buildSuffix = if ($DebugBuild) { '-调试' } else { '' }
    $outputDirectory = Join-Path $projectRoot ('dist-native\EdgeNote-Windows-' + $version + $buildSuffix)
    [System.IO.Directory]::CreateDirectory($outputDirectory) | Out-Null
    Copy-Item -LiteralPath $executable -Destination (Join-Path $outputDirectory 'EdgeNote.exe') -Force
    Get-FileHash -LiteralPath (Join-Path $outputDirectory 'EdgeNote.exe') -Algorithm SHA256
}
finally { Pop-Location }

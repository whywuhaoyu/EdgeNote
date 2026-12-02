#requires -Version 7.0
[CmdletBinding()]
param([Parameter(Mandatory)][string]$OutputDirectory)

$ErrorActionPreference = 'Stop'
$project = Split-Path -Parent $PSScriptRoot
$output = Get-Item -LiteralPath $OutputDirectory
if (!$output.PSIsContainer -or ($output.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
    throw '请选择独立的本地输出目录。'
}
$version = (Get-Content -LiteralPath (Join-Path $project 'package.json') -Raw | ConvertFrom-Json).version
$archive = Join-Path $output.FullName "悬笺-$version-源码候选.zip"
$rootFiles = @(
    '.gitignore', 'LICENSE', 'README.md', 'CHANGELOG.md', 'index.html', 'package.json',
    'package-lock.json', 'tsconfig.json', 'vite.config.ts', 'scripts/build.ps1',
    'src-tauri/build.rs', 'src-tauri/Cargo.toml', 'src-tauri/Cargo.lock', 'src-tauri/tauri.conf.json'
)
$sourceDirectories = @(
    'src', 'src-tauri/src', 'src-tauri/icons', 'src-tauri/capabilities', 'src-tauri/package-share',
    'docs/ball-design', 'docs/third-party', 'docs/releases', 'tests/fixtures'
)
$sources = @($rootFiles | ForEach-Object { Get-Item -LiteralPath (Join-Path $project $_) })
foreach ($name in $sourceDirectories) {
    $directory = Get-Item -LiteralPath (Join-Path $project $name)
    if ($directory.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "源码目录不能使用链接：$name" }
    $sources += Get-ChildItem -LiteralPath $directory.FullName -Recurse -File
}
$entries = foreach ($file in $sources) {
    $relative = [IO.Path]::GetRelativePath($project, $file.FullName).Replace('\', '/')
    if ($file.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "源码文件不能使用链接：$relative" }
    if ($relative.StartsWith('../') -or $file.Name -match '^\.env($|\.)|\.(pfx|p12|pem|key|sqlite|sqlite3|db)$') {
        throw "待公开源码包含独立数据或私钥文件：$relative"
    }
    if ($relative -eq 'src/SalesEntitlement.tsx') { continue }
    [pscustomobject]@{ Path = $file.FullName; Entry = $relative }
}
$stream = [IO.File]::Open($archive, [IO.FileMode]::CreateNew)
try {
    $zip = [IO.Compression.ZipArchive]::new($stream, [IO.Compression.ZipArchiveMode]::Create, $true)
    try {
        foreach ($entry in $entries | Sort-Object Entry) {
            [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $entry.Path, $entry.Entry)
        }
    } finally { $zip.Dispose() }
} finally { $stream.Dispose() }

[pscustomobject]@{ Package = $archive; Entries = @($entries).Count; SHA256 = (Get-FileHash -LiteralPath $archive).Hash }

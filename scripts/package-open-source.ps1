#requires -Version 7.0
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Executable,
    [Parameter(Mandatory)][string]$OutputDirectory,
    [Parameter(Mandatory)][string]$Publisher,
    [Parameter(Mandatory)][ValidatePattern('^[0-9a-fA-F]{64}$')][string]$VerifiedSha256,
    [Parameter(Mandatory)][uri]$SourceUrl,
    [Parameter(Mandatory)][uri]$SupportUrl
)

$ErrorActionPreference = 'Stop'
foreach ($url in @($SourceUrl, $SupportUrl)) {
    if (!$url.IsAbsoluteUri -or $url.Scheme -ne 'https' -or $url.UserInfo) {
        throw '请提供对应版本源码和公开反馈入口的 HTTPS 地址。'
    }
}
if (!$Publisher.Trim() -or $Publisher -match '[\r\n]') { throw '请填写可核对的发行者名称。' }
$exe = Get-Item -LiteralPath $Executable
if ($exe.PSIsContainer -or $exe.Name -cne 'EdgeNote.exe' -or
    $exe.Directory.Name -match '商用|调试') { throw '请选择普通发行构建的 EdgeNote.exe。' }
$exeHash = (Get-FileHash -LiteralPath $exe.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
if ($exeHash -ne $VerifiedSha256) { throw '程序文件与签名候选实测记录的 SHA-256 不一致。' }
$version = [version]$exe.VersionInfo.FileVersion
$signature = Get-AuthenticodeSignature -LiteralPath $exe.FullName
$nameType = [Security.Cryptography.X509Certificates.X509NameType]::SimpleName
if ($signature.Status -ne 'Valid' -or !$signature.TimeStamperCertificate -or
    $signature.SignerCertificate.GetNameInfo($nameType, $false) -ne $Publisher) {
    throw '公开部署包需要有效的 Windows 代码签名、受信时间戳和匹配的发行者。'
}

$output = Get-Item -LiteralPath $OutputDirectory
if (!$output.PSIsContainer -or ($output.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
    throw '请选择实际输出目录。'
}
$project = Split-Path -Parent $PSScriptRoot
$installer = Join-Path $project 'src-tauri/package-share'
$package = Join-Path $output.FullName "悬笺-$version-Windows-x64.zip"
$checksum = "$package.sha256.txt"
if ([IO.File]::Exists($package) -or [IO.File]::Exists($checksum)) { throw '已有同名发行文件，请另选目录。' }

$encoding = [Text.UTF8Encoding]::new($false)
$manifest = [ordered]@{
    format = 1
    application = 'local.edgenote.prototype'
    version = $version.ToString()
    sha256 = $exeHash
    channel = 'public'
    publisher = $Publisher
    signer = $signature.SignerCertificate.Thumbprint
}
$release = @"
悬笺 EdgeNote $version
发行者 $Publisher
对应版本源码 $SourceUrl
反馈入口 $SupportUrl

完整解压。对照发行页公布的整包 SHA-256，并在 EdgeNote.exe 属性中核对数字签名。
安装和升级步骤见「使用说明.txt」。
"@
$handle = [IO.File]::Open($package, [IO.FileMode]::CreateNew)
try {
    $zip = [IO.Compression.ZipArchive]::new($handle, [IO.Compression.ZipArchiveMode]::Create, $true)
    try {
        $entries = @{
            '一键部署.cmd' = (Join-Path $installer '一键部署.cmd')
            '部署悬笺.ps1' = (Join-Path $installer '部署悬笺.ps1')
            '使用说明.txt' = (Join-Path $installer '试用说明.txt')
            'LICENSE' = (Join-Path $project 'LICENSE')
            'EdgeNote.exe' = $exe.FullName
        }
        foreach ($file in Get-ChildItem -LiteralPath (Join-Path $project 'docs/third-party') -File) {
            $entries["第三方许可/$($file.Name)"] = $file.FullName
        }
        foreach ($entry in $entries.GetEnumerator()) {
            [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $entry.Value, $entry.Key)
        }
        foreach ($entry in @{ '发行信息.txt' = $release; '部署清单.json' = ($manifest | ConvertTo-Json -Compress) }.GetEnumerator()) {
            $stream = $zip.CreateEntry($entry.Key).Open()
            try { $stream.Write($encoding.GetBytes($entry.Value)) } finally { $stream.Dispose() }
        }
    } finally { $zip.Dispose() }
} finally { $handle.Dispose() }

$packed = [IO.Compression.ZipFile]::OpenRead($package)
try {
    $entryStream = $packed.GetEntry('EdgeNote.exe').Open()
    try {
        $packedHash = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($entryStream))
        if ($packedHash -ne $VerifiedSha256) { throw '打包期间程序已变化，请重新核对候选。' }
    } finally { $entryStream.Dispose() }
} finally { $packed.Dispose() }

$hash = (Get-FileHash -LiteralPath $package -Algorithm SHA256).Hash
$hashFile = [IO.File]::Open($checksum, [IO.FileMode]::CreateNew)
try { $hashFile.Write($encoding.GetBytes("$hash  $([IO.Path]::GetFileName($package))`n")) }
finally { $hashFile.Dispose() }
[pscustomobject]@{ Package = $package; SHA256 = $hash; Signature = $signature.Status }

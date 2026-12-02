#requires -Version 7.0
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Executable,
    [Parameter(Mandatory)][string]$OutputDirectory,
    [Parameter(Mandatory)][string]$Publisher,
    [Parameter(Mandatory)][uri]$SupportUrl,
    [switch]$FreeTrial
)
$ErrorActionPreference = 'Stop'
if ($SupportUrl.Scheme -ne 'https' -or $SupportUrl.UserInfo -or $SupportUrl.Fragment -or $SupportUrl.Query) {
    throw '请填写公开的 HTTPS 售后入口，不带账号、查询参数或片段。'
}
if (!$Publisher.Trim() -or $Publisher -match '[\r\n]') { throw '请输入买家可核对的发行者名称。' }
$exe = Get-Item -LiteralPath $Executable
$output = Get-Item -LiteralPath $OutputDirectory
if (!$output.PSIsContainer -or ($output.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw '请选择实际输出目录。' }
if ($exe.Name -cne 'EdgeNote.exe' -or !$exe.Directory.Name.EndsWith('-商用')) { throw '请从商用构建目录选择 EdgeNote.exe。' }
$version = [version]$exe.VersionInfo.FileVersion
$signed = Get-AuthenticodeSignature -LiteralPath $exe.FullName
if (!$FreeTrial -and ($signed.Status -ne 'Valid' -or !$signed.TimeStamperCertificate -or
    $signed.SignerCertificate.GetNameInfo([Security.Cryptography.X509Certificates.X509NameType]::SimpleName, $false) -ne $Publisher)) {
    throw '收费包需要有效、带受信时间戳且发行者名称匹配的 Windows 签名。'
}
$encoding = [Text.UTF8Encoding]::new($false)
$project = Split-Path -Parent $PSScriptRoot
$installer = Join-Path $project 'src-tauri/package-share'
$distribution = if ($FreeTrial) { '邀请试装' } else { '个人完整版' }
$package = Join-Path $output.FullName "悬笺-$version-Windows-x64-$distribution.zip"
$checksum = "$package.sha256.txt"
if ([IO.File]::Exists($package) -or [IO.File]::Exists($checksum)) { throw '已有同名发行文件，请另选目录。' }
$signatureNote = if ($FreeTrial) { '本包仅发给受邀试装者。签名状态请以 Windows 属性为准。无需付款。' } else { '打开 EdgeNote.exe 的属性，确认数字签名发行者与本说明一致。' }
$plainGuide = @"
悬笺 EdgeNote $version · $distribution
发行者 $Publisher
订单与售后 $SupportUrl

Windows x64，需要 Microsoft Edge WebView2 Runtime。
对照商品或邀请页公布的整包 SHA-256，完整解压后双击「一键部署.cmd」。
$signatureNote
从开始菜单搜索「悬笺 EdgeNote」。在「设置 → 数据与备份 → 购买与授权」导入订单或邀请收到的许可文件。
升级前从托盘正常退出程序，先导出资料库备份并另存外部引用文件。重装时先确认正在使用的数据目录。
当前商用版本与 1.x 可按所购许可离线使用。AI 功能使用各自的服务商密钥，服务商可能收费。
遇到问题请提交订单号、版本、Windows 版本和操作步骤，可附已遮盖私密信息的截图。
"@
$handle = [IO.File]::Open($package, [IO.FileMode]::CreateNew)
$zip = [IO.Compression.ZipArchive]::new($handle, [IO.Compression.ZipArchiveMode]::Create, $false)
try {
    foreach ($name in '一键部署.cmd','部署悬笺.ps1') {
        [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, (Join-Path $installer $name), $name)
    }
    [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $exe.FullName, 'EdgeNote.exe')
    foreach ($file in Get-ChildItem -LiteralPath (Join-Path $project 'docs/third-party') -File) {
        [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $file.FullName, "第三方许可/$($file.Name)")
    }
    $metadata = [ordered]@{
        format=1;application='local.edgenote.prototype';version=$version.ToString()
        sha256=(Get-FileHash -LiteralPath $exe.FullName).Hash.ToLowerInvariant()
        publisher=$Publisher;channel=$(if ($FreeTrial) { 'trial' } else { 'sale' })
        signer=$(if (!$FreeTrial) { $signed.SignerCertificate.Thumbprint } else { $null })
    }
    foreach ($entry in @{ '开始使用.txt'=$plainGuide; '部署清单.json'=($metadata | ConvertTo-Json -Compress) }.GetEnumerator()) {
        $stream = $zip.CreateEntry($entry.Key).Open()
        try { $stream.Write($encoding.GetBytes($entry.Value)) } finally { $stream.Dispose() }
    }
} finally { $zip.Dispose() }
$hashFile = [IO.File]::Open($checksum, [IO.FileMode]::CreateNew)
try {
    $hash = (Get-FileHash -LiteralPath $package).Hash
    $hashFile.Write($encoding.GetBytes("$hash  $([IO.Path]::GetFileName($package))`n"))
} finally { $hashFile.Dispose() }
[pscustomobject]@{ Package=$package; SHA256=$hash; Signature=$signed.Status; Channel=$distribution }

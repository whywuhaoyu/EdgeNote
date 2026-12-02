#requires -Version 7.0
[CmdletBinding(DefaultParameterSetName = 'Issue')]
param(
    [Parameter(Mandatory, ParameterSetName = 'NewKey')][switch]$NewKey,
    [Parameter(Mandatory)][string]$KeyFile,
    [Parameter(Mandatory, ParameterSetName = 'NewKey')][string]$PublicKeyFile,
    [Parameter(Mandatory, ParameterSetName = 'Issue')][ValidateSet('trial','personal','suite')][string]$Tier,
    [Parameter(Mandatory, ParameterSetName = 'Issue')][ValidateLength(1,80)][string]$Order,
    [Parameter(Mandatory, ParameterSetName = 'Issue')][string]$Output
)
$ErrorActionPreference = 'Stop'
$encoding = [Text.UTF8Encoding]::new($false)

function Write-NewFile([string]$Name, [byte[]]$Data) {
    $path = [IO.Path]::GetFullPath($Name)
    $file = [IO.File]::Open($path, [IO.FileMode]::CreateNew)
    try { $file.Write($Data); $file.Flush($true) } finally { $file.Dispose() }
}

$secret = Read-Host '许可签发密钥口令' -AsSecureString
if ($secret.Length -lt 12) { throw '密钥口令至少 12 个字符。' }
$credential = [pscredential]::new('销售许可', $secret)
$password = $credential.GetNetworkCredential().Password
$key = [Security.Cryptography.ECDsa]::Create([Security.Cryptography.ECCurve+NamedCurves]::nistP256)
try {
    if ($NewKey) {
        if ((Test-Path -LiteralPath $KeyFile) -or (Test-Path -LiteralPath $PublicKeyFile)) {
            throw '密钥文件已经存在。请继续使用原发行密钥。'
        }
        $encrypt = [Security.Cryptography.PbeParameters]::new(
            [Security.Cryptography.PbeEncryptionAlgorithm]::Aes256Cbc, [Security.Cryptography.HashAlgorithmName]::SHA256, 600000)
        Write-NewFile $KeyFile ($encoding.GetBytes($key.ExportEncryptedPkcs8PrivateKeyPem($password, $encrypt)))
        $point = $key.ExportParameters($false).Q
        Write-NewFile $PublicKeyFile ($encoding.GetBytes([Convert]::ToBase64String([byte[]]($point.X + $point.Y))))
        return
    }
    if ($Order.Trim() -ne $Order -or $Order -match '\p{Cc}|\p{Cf}') { throw '请输入可见的订单或邀请标识。' }
    $key.ImportFromEncryptedPem([IO.File]::ReadAllText([IO.Path]::GetFullPath($KeyFile)), $password)
    $point = $key.ExportParameters($false).Q
    if ($point.X.Length -ne 32 -or $point.Y.Length -ne 32) { throw '密钥曲线须为 P-256。' }
    $now = [DateTimeOffset]::UtcNow
    $end = if ($Tier -eq 'trial') { $now.AddDays(14).ToUnixTimeSeconds() } else { $null }
    $data = [ordered]@{version=1;product='edgenote';tier=$Tier;order=$Order;startsAt=$now.ToUnixTimeSeconds();expiresAt=$end;maxMajor=1}
    $payload = $encoding.GetBytes(($data | ConvertTo-Json -Compress))
    $signature = $key.SignData($payload, [Security.Cryptography.HashAlgorithmName]::SHA256,
        [Security.Cryptography.DSASignatureFormat]::IeeeP1363FixedFieldConcatenation)
    $document = [ordered]@{payload=[Convert]::ToBase64String($payload);signature=[Convert]::ToBase64String($signature)}
    Write-NewFile $Output ($encoding.GetBytes(($document | ConvertTo-Json -Compress)))
} finally {
    $key.Dispose()
    $secret.Dispose()
}

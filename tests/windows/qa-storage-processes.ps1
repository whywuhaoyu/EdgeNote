[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [ValidateSet('Owner', 'Active')]
    [string]$Action,
    [Parameter(Mandatory = $true)]
    [uint32]$OwnerPid,
    [string]$ScratchDirectory,
    [string]$StagedExecutable
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$owner = Get-CimInstance -ClassName Win32_Process -Filter "ProcessId=$OwnerPid" -Property CreationDate, SessionId
if ($null -eq $owner -or $null -eq $owner.CreationDate) {
    throw '找不到验收脚本的进程启动时间。'
}

if ($Action -eq 'Owner') {
    @{ ownerStartedUtc = $owner.CreationDate.ToUniversalTime().ToString('o') } | ConvertTo-Json -Compress
    return
}

if (!$ScratchDirectory -or !$StagedExecutable) {
    throw '核对验收进程时必须提供临时目录和候选程序路径。'
}
$scratchPrefix = $ScratchDirectory.TrimEnd('\') + '\'
$sessionId = $owner.SessionId
$filter = "SessionId=$sessionId AND (Name='EdgeNote.exe' OR Name='msedgewebview2.exe' OR Name='msedge_crashpad_handler.exe' OR Name='crashpad_handler.exe')"
$processIds = @(Get-CimInstance -ClassName Win32_Process -Filter $filter -Property ProcessId, ExecutablePath, CommandLine |
    Where-Object {
        ($_.ExecutablePath -and $_.ExecutablePath.Equals($StagedExecutable, [StringComparison]::OrdinalIgnoreCase)) -or
        ($_.CommandLine -and $_.CommandLine.Contains($scratchPrefix, [StringComparison]::OrdinalIgnoreCase))
    } |
    Select-Object -ExpandProperty ProcessId)
@{ processIds = $processIds } | ConvertTo-Json -Compress

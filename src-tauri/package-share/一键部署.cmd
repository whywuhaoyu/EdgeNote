@echo off
setlocal DisableDelayedExpansion
chcp 65001 >nul
set "EDGENOTE_SHARE_SOURCE=%~dp0EdgeNote.exe"
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -NonInteractive -Command ^
    "& {" ^
    "  $ErrorActionPreference = 'Stop';" ^
    "  function AssertPlainPath([string]$path) {" ^
    "    for ($node = $path; $node; $node = [IO.Path]::GetDirectoryName($node)) {" ^
    "      try { $attributes = [IO.File]::GetAttributes($node) }" ^
    "      catch [IO.FileNotFoundException], [IO.DirectoryNotFoundException] { continue };" ^
    "      if ($attributes -band [IO.FileAttributes]::ReparsePoint) { throw ('目录或文件使用了重解析点：' + $node) };" ^
    "    }" ^
    "  };" ^
    "  function GetDigest([string]$path) {" ^
    "    $stream = [IO.File]::OpenRead($path);" ^
    "    $sha = [Security.Cryptography.SHA256]::Create();" ^
    "    try { [Convert]::ToBase64String($sha.ComputeHash($stream)) }" ^
    "    finally { $sha.Dispose(); $stream.Dispose() }" ^
    "  };" ^
    "  $stagedExe = $null;" ^
    "  $stagedShortcut = $null;" ^
    "  try {" ^
    "    $source = [IO.Path]::GetFullPath($env:EDGENOTE_SHARE_SOURCE);" ^
    "    if (-not [IO.File]::Exists($source)) { throw '请先解压整个部署包，再运行一键部署。' };" ^
    "    $homePath = [IO.Path]::GetFullPath((Join-Path $env:LOCALAPPDATA 'Programs\EdgeNote'));" ^
    "    $programs = [IO.Path]::GetFullPath((Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'));" ^
    "    $target = Join-Path $homePath 'EdgeNote.exe';" ^
    "    $dataPath = Join-Path $homePath 'data';" ^
    "    $shortcutPath = Join-Path $programs '悬笺 EdgeNote.lnk';" ^
    "    foreach ($path in @($source, $target, $dataPath, $shortcutPath)) { AssertPlainPath $path };" ^
    "    $existingExe = Test-Path -LiteralPath $target;" ^
    "    if ($existingExe -and (-not [IO.File]::Exists($target) -or (GetDigest $target) -cne (GetDigest $source))) {" ^
    "      throw ('这里已有不同的悬笺程序，已保留原程序和数据：' + $homePath)" ^
    "    };" ^
    "    $shell = New-Object -ComObject WScript.Shell;" ^
    "    $existingShortcut = Test-Path -LiteralPath $shortcutPath;" ^
    "    if ($existingShortcut) {" ^
    "      $existing = $shell.CreateShortcut($shortcutPath);" ^
    "      if ($existing.TargetPath -ine $target -or $existing.Arguments -or $existing.WorkingDirectory -ine $homePath) {" ^
    "        throw ('开始菜单已有其他悬笺入口，已保留原快捷方式：' + $shortcutPath)" ^
    "      }" ^
    "    };" ^
    "    if (-not $existingExe) {" ^
    "      [IO.Directory]::CreateDirectory($homePath) > $null;" ^
    "      AssertPlainPath $target;" ^
    "      $stagedExe = Join-Path $homePath ([guid]::NewGuid().ToString() + '.tmp');" ^
    "      [IO.File]::Copy($source, $stagedExe, $false);" ^
    "      [IO.File]::Move($stagedExe, $target);" ^
    "      $stagedExe = $null;" ^
    "    };" ^
    "    if (-not $existingShortcut) {" ^
    "      [IO.Directory]::CreateDirectory($programs) > $null;" ^
    "      AssertPlainPath $shortcutPath;" ^
    "      $stagedShortcut = Join-Path $programs ([guid]::NewGuid().ToString() + '.lnk');" ^
    "      $shortcut = $shell.CreateShortcut($stagedShortcut);" ^
    "      $shortcut.TargetPath = $target;" ^
    "      $shortcut.WorkingDirectory = $homePath;" ^
    "      $shortcut.Description = '悬笺 EdgeNote 桌面便签';" ^
    "      $shortcut.Save();" ^
    "      [IO.File]::Move($stagedShortcut, $shortcutPath);" ^
    "      $stagedShortcut = $null;" ^
    "    };" ^
    "    Start-Process -FilePath $target -WorkingDirectory $homePath;" ^
    "    Write-Host ('悬笺已部署，应用目录：' + $homePath)" ^
    "  } catch {" ^
    "    Write-Host ('部署未完成：' + $_.Exception.Message);" ^
    "    exit 1" ^
    "  } finally {" ^
    "    foreach ($tempPath in @($stagedExe, $stagedShortcut)) { if ($tempPath) { [IO.File]::Delete($tempPath) } }" ^
    "  }" ^
    "}"
if errorlevel 1 (
    pause
    exit /b 1
)

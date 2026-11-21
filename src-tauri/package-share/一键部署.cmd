@echo off
setlocal DisableDelayedExpansion
chcp 65001 >nul
set "EDGENOTE_SETUP_SOURCE=%~dp0"
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -NonInteractive -Command "$ErrorActionPreference = 'Stop'; $scriptPath = Join-Path $env:EDGENOTE_SETUP_SOURCE '部署悬笺.ps1'; if (-not [IO.File]::Exists($scriptPath)) { Write-Error '请先完整解压部署包。' }; & ([scriptblock]::Create([IO.File]::ReadAllText($scriptPath, [Text.Encoding]::UTF8)))"
set "EDGENOTE_SETUP_EXIT=%ERRORLEVEL%"
if not "%EDGENOTE_SETUP_EXIT%"=="0" pause
exit /b %EDGENOTE_SETUP_EXIT%

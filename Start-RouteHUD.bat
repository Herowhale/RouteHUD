@echo off
setlocal
chcp 65001 >nul
set "RH_NODE=%~dp0runtime\node.exe"
if not exist "%RH_NODE%" set "RH_NODE=node.exe"
"%RH_NODE%" -e "process.exit(Number(process.versions.node.split('.')[0]) >= 22 ? 0 : 1)" >nul 2>&1
if errorlevel 1 (
    echo RouteHUD requires Node.js 22+. Use the Windows portable ZIP or install Node.js.
    echo 请下载 Windows 便携包，或安装 Node.js 22 及以上版本。
    pause
    exit /b 1
)
"%RH_NODE%" "%~dp0demo\launcher.mjs" --panel
if errorlevel 1 (
    pause
    exit /b 1
)

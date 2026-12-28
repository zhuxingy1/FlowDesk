@echo off
setlocal EnableExtensions
cd /d "%~dp0"
title FlowDesk Launcher

set "LOG=%CD%\flowdesk-startup.log"
> "%LOG%" echo [%date% %time%] FlowDesk launcher started.

where node >nul 2>&1
if errorlevel 1 goto :missing_node
where npm >nul 2>&1
if errorlevel 1 goto :missing_npm

if not exist "node_modules\" (
  echo Installing dependencies...
  call npm install >> "%LOG%" 2>&1
  if errorlevel 1 goto :failed
)

if not exist "node_modules\electron\dist\electron.exe" (
  echo Preparing Electron runtime...
  call node "node_modules\electron\install.js" >> "%LOG%" 2>&1
  if errorlevel 1 goto :failed
)

if not exist "out\renderer\index.html" (
  echo Building FlowDesk...
  call npm run build >> "%LOG%" 2>&1
  if errorlevel 1 goto :failed
)

echo Starting FlowDesk...
set "FLOWDESK_ROOT=%CD%"
start "FlowDesk" /min "%CD%\node_modules\electron\dist\electron.exe" .
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0focus-flowdesk.ps1" -RootPath "%FLOWDESK_ROOT%"
if errorlevel 1 goto :failed
exit /b 0

:missing_node
echo Node.js was not found. Please install Node.js 22 or newer.
echo Node.js was not found. Please install Node.js 22 or newer. >> "%LOG%"
goto :failed

:missing_npm
echo npm was not found. Please reinstall Node.js with npm enabled.
echo npm was not found. Please reinstall Node.js with npm enabled. >> "%LOG%"
goto :failed

:failed
echo.
echo FlowDesk could not start. Check: %LOG% >> "%LOG%"
exit /b 1

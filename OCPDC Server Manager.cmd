@echo off
setlocal
title OCPDC Zoning - Server Manager

:: Check for Administrator rights; re-launch elevated (UAC) if needed
net session >nul 2>&1
if %errorlevel% neq 0 (
    echo Requesting Administrator permission...
    powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
    exit /b
)

cd /d "%~dp0"

where node >nul 2>&1
if %errorlevel% neq 0 (
    echo.
    echo [ERROR] Node.js was not found on this PC.
    echo Install Node.js 24 LTS ^(Windows .msi^) from https://nodejs.org
    echo and double-click this file again.
    echo.
    pause
    exit /b 1
)

node --no-warnings scripts\server-manager.js
if %errorlevel% neq 0 (
    echo.
    pause
)

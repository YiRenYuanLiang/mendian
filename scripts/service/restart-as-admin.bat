@echo off
chcp 65001 >nul
title Restart YuanliangApp Service

net session >nul 2>&1
if %errorlevel% neq 0 (
    echo.
    echo   [!] Administrator privileges required.
    echo   Please right-click this file and select "Run as administrator".
    echo.
    pause
    exit /b 1
)

echo.
echo === [1/4] Stopping YuanliangApp service ===
net stop YuanliangApp
if %errorlevel% neq 0 (
    echo [ERROR] Failed to stop service.
    pause
    exit /b 1
)

echo.
echo === [2/4] Waiting for port 3000 to be released ===
:wait_port
netstat -ano | findstr ":3000" | findstr LISTENING >nul
if %errorlevel% equ 0 (
    echo   Port 3000 still in use, waiting...
    timeout /t 2 /nobreak >nul
    goto wait_port
)
echo   Port 3000 released.

echo.
echo === [3/4] Starting YuanliangApp service ===
net start YuanliangApp
if %errorlevel% neq 0 (
    echo [ERROR] Failed to start service.
    pause
    exit /b 1
)
timeout /t 5 /nobreak >nul

echo.
echo === [4/4] Verification ===
curl -s http://127.0.0.1:3000/api/health
echo.
curl -s http://127.0.0.1:3000/login | findstr /c:"记住账号" >nul
if %errorlevel% equ 0 (
    echo   New login page: OK
) else (
    echo   New login page: NOT LOADED - please report to assistant
)

echo.
echo Done. Press any key to close.
pause >nul

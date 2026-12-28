@echo off
chcp 65001 >nul
title Helpdesk SPŠ dopravní Motol

cd /d "%~dp0"

where node >nul 2>nul
if %errorlevel% neq 0 (
    echo [CHYBA] V pocitaci neni nainstalovan Node.js.
    echo Stahni ho z https://nodejs.org a spust tento soubor znovu.
    pause
    exit /b 1
)

if not exist "node_modules" (
    echo Instaluji potrebne knihovny (jen pri prvnim spusteni)...
    call npm install
    if %errorlevel% neq 0 (
        echo [CHYBA] Instalace knihoven selhala.
        pause
        exit /b 1
    )
)

echo.
echo Spoustim Helpdesk server na http://localhost:3000 ...
echo Pro ukonceni stiskni Ctrl+C nebo zavri toto okno.
echo.
start "" /b cmd /c "timeout /t 2 /nobreak >nul & start http://localhost:3000"
node server.js
pause

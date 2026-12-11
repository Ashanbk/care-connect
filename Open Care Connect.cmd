@echo off
cd /d "%~dp0"
node scripts\start-local.mjs
if errorlevel 1 (
    echo.
    echo Startup failed. Make sure Docker Desktop is running.
    pause
)

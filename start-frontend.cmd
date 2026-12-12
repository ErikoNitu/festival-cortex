@echo off
rem Starts the whole Festival Cortex frontend on Windows. Double-click it, or run it from a terminal:
rem   start-frontend.cmd [--lan] [--port 5173] [--prod] [--no-open]
setlocal
cd /d "%~dp0frontend" || (echo The frontend folder is missing next to this script. & pause & exit /b 1)

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo   Node.js is not installed. Install Node 22 LTS from https://nodejs.org and run this again.
  echo.
  pause
  exit /b 1
)

node scripts\start.mjs %*
if errorlevel 1 pause
endlocal

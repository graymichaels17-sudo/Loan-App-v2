@echo off
setlocal
cd /d "%~dp0"

call :checkServer
if not errorlevel 1 goto openApp

where.exe npm >nul 2>nul
if errorlevel 1 (
    echo Node.js with npm is required. Install Node.js LTS, then try again.
    pause
    exit /b 1
)

if not exist "node_modules\tsx" (
    echo Installing app dependencies...
    call npm install
    if errorlevel 1 (
        echo Dependency installation failed.
        pause
        exit /b 1
    )
)

start "Microfinance Manager" /min cmd /c "npm start"
set /a attempts=0

:waitloop
timeout /t 1 /nobreak >nul
call :checkServer
if not errorlevel 1 goto openApp
set /a attempts+=1
if %attempts% geq 30 (
    echo The server did not start. Check the minimized server window for errors.
    pause
    exit /b 1
)
goto waitloop

:openApp
start "" "http://localhost:3000"
exit /b 0

:checkServer
powershell -NoProfile -Command "try { Invoke-WebRequest -Uri 'http://localhost:3000/api/health' -UseBasicParsing -TimeoutSec 1 | Out-Null; exit 0 } catch { exit 1 }" >nul 2>nul
exit /b %errorlevel%
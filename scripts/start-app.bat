@echo off
cd /d "%~dp0"

powershell -Command "try { Invoke-WebRequest -Uri 'http://localhost:3000/api/health' -UseBasicParsing -TimeoutSec 1 | Out-Null; exit 0 } catch { exit 1 }"
if %errorlevel% neq 0 (
    start "Microfinance Manager" /min cmd /c "npm start"
    :waitloop
    timeout /t 1 /nobreak >nul
    powershell -Command "try { Invoke-WebRequest -Uri 'http://localhost:3000/api/health' -UseBasicParsing -TimeoutSec 1 | Out-Null; exit 0 } catch { exit 1 }"
    if %errorlevel% neq 0 goto waitloop
)

start "" "http://localhost:3000"
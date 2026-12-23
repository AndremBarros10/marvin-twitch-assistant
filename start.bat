@echo off
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is not installed. Get the LTS version from https://nodejs.org & pause & exit /b 1)
if not exist node_modules call npm install --omit=dev
start "" /min cmd /c "timeout /t 2 >nul & start http://localhost:4747"
node src/index.js
pause

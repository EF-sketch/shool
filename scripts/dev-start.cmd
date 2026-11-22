@echo off
setlocal
rem ---------------------------------------------------------------------------
rem  One-click start: backend window + admin window + open browser
rem ---------------------------------------------------------------------------
echo Starting backend (window 1) ...
start "zhijue-backend" cmd /k "%~dp0dev-backend.cmd"
timeout /t 4 >nul
echo Starting admin dev server (window 2) ...
start "zhijue-admin" cmd /k "%~dp0dev-admin.cmd"
timeout /t 8 >nul
start "" http://localhost:5173
echo.
echo   backend API   http://localhost:3000/api/health
echo   admin         http://localhost:5173    login 2024000001 / zhijue@123
echo   miniprogram   open frontend\miniprogram in WeChat DevTools (test appid)
echo.
echo Close those two console windows to stop the services.
pause

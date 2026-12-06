@echo off
setlocal
rem ---------------------------------------------------------------------------
rem  One-click dev environment: backend API (:3000) + admin console (:5173)
rem  Opens two separate windows so closing one does not kill the other.
rem  Usage: double-click scripts\dev-start.cmd
rem ---------------------------------------------------------------------------
echo.
echo  zhijue / campus space booking - dev start
echo  ------------------------------------------
echo  backend : http://localhost:3000/api/health
echo  admin   : http://localhost:5173
echo.

call "%~dp0find-node.cmd"
if errorlevel 1 (
  echo [error] prerequisites missing, fix the message above and run again.
  pause
  exit /b 1
)

start "zhijue-backend" cmd /k "%~dp0dev-backend.cmd"
echo [info] backend window opened, waiting 8s for it to boot (first run takes longer)...
timeout /t 8 /nobreak >nul

start "zhijue-admin" cmd /k "%~dp0dev-admin.cmd"
echo [info] admin window opened, waiting 8s...
timeout /t 8 /nobreak >nul

start "" http://localhost:5173
echo.
echo [info] if the browser page is blank, wait a few more seconds and refresh.
echo [info] API health check: http://localhost:3000/api/health
echo.

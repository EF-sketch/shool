@echo off
setlocal
rem ---------------------------------------------------------------------------
rem  Start admin console (Vue 3 + Vite) at http://localhost:5173
rem  /api is proxied to http://127.0.0.1:3000 by default.
rem  To use a teammate's backend instead of a local one:
rem      set VITE_PROXY_TARGET=http://192.168.1.20:3000
rem  Usage: double-click. Start the backend first.
rem ---------------------------------------------------------------------------
cd /d "%~dp0..\frontend\admin"

call "%~dp0find-node.cmd"
if errorlevel 1 exit /b 1

if not exist "node_modules" (
  echo [info] first run: installing frontend dependencies ^(1-2 min^)
  call %PNPM_CMD% install
  if errorlevel 1 (
    echo [error] pnpm install failed, see the messages above
    exit /b 1
  )
)

if not defined VITE_PROXY_TARGET (
  echo [info] /api -^> http://127.0.0.1:3000
) else (
  echo [info] /api -^> %VITE_PROXY_TARGET%
)

echo.
echo [info] admin console starting at http://localhost:5173
echo [info] login 2024000001 / zhijue@123  (college admin)
echo [info] login 2024000002 / zhijue@123  (venue admin, A301)
echo.
call %PNPM_CMD% run dev

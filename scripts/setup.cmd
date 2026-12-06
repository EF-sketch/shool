@echo off
setlocal
rem ---------------------------------------------------------------------------
rem  First-time setup for a fresh clone: deps + .env + SQLite + demo data.
rem  Safe to re-run (existing .env / dev.db / node_modules are kept).
rem  Usage: double-click after cloning (needs Git, Node 20+, pnpm).
rem ---------------------------------------------------------------------------
echo.
echo  zhijue - first time setup
echo  -------------------------
echo.

call "%~dp0find-node.cmd"
if errorlevel 1 goto failed

cd /d "%~dp0..\backend"
if not exist ".env" (
  copy /y ".env.example" ".env" >nul
  echo [info] backend\.env created
)
echo [info] installing backend dependencies...
call %PNPM_CMD% install
if errorlevel 1 goto failed
echo [info] pushing schema to SQLite...
call %PNPM_CMD% run db:push:sqlite
if errorlevel 1 goto failed
echo [info] seeding demo data (5 venues / 8 accounts / 39 bookings)...
call %PNPM_CMD% run db:seed
if errorlevel 1 goto failed

cd /d "%~dp0..\frontend\admin"
echo [info] installing admin dependencies...
call %PNPM_CMD% install
if errorlevel 1 goto failed

echo.
echo [done] setup finished. Next: double-click scripts\dev-start.cmd
echo        backend : http://localhost:3000/api/health
echo        admin   : http://localhost:5173   (2024000001 / zhijue@123)
echo.
pause
exit /b 0

:failed
echo.
echo [error] setup failed, see the messages above.
echo         Network slow in mainland China? Try:
echo             %PNPM_CMD% config set registry https://registry.npmmirror.com
echo.
pause
exit /b 1

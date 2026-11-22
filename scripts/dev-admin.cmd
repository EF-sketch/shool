@echo off
setlocal
rem ---------------------------------------------------------------------------
rem  Start admin dev server (Vite, port 5173, proxies /api to :3000)
rem  Usage: start backend first, then double-click this file
rem ---------------------------------------------------------------------------
cd /d "%~dp0..\frontend\admin"

where node >nul 2>nul
if not errorlevel 1 goto havenode
set "DSH_NODE=C:\Users\disguiser\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin"
if not exist "%DSH_NODE%\node.exe" goto nonode
set "PATH=%DSH_NODE%;%PATH%"
echo [info] node not in PATH, using bundled Node from DSH runtime
goto havenode

:nonode
echo [error] node not found, please install Node 20+ first
exit /b 1

:havenode
set "DSH_PNPM=C:\Users\disguiser\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\pnpm\bin\pnpm.cjs"
where pnpm >nul 2>nul
if not errorlevel 1 goto usepnpm
if not exist "%DSH_PNPM%" goto nopnpm
set "PNPM_CMD=node "%DSH_PNPM%""
goto install
:nopnpm
echo [error] pnpm not found, run: npm i -g pnpm
exit /b 1
:usepnpm
set "PNPM_CMD=pnpm"

:install
if exist "node_modules" goto run
echo [info] first run: installing frontend dependencies (1-2 min)
call %PNPM_CMD% install

:run
echo [info] admin starting at http://localhost:5173  (login 2024000001 / zhijue@123)
call %PNPM_CMD% dev

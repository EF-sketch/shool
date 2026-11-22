@echo off
setlocal
rem ---------------------------------------------------------------------------
rem  Start backend (NestJS, port 3000)
rem  Usage: double-click, or run scripts\dev-backend.cmd from repo root
rem ---------------------------------------------------------------------------
cd /d "%~dp0..\backend"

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
if exist ".env" goto haveenv
echo [warn] backend\.env missing, copying from .env.example
copy /y ".env.example" ".env" >nul

:haveenv
if exist "dev.db" goto havedb
echo [info] first run: create tables and seed demo data
call node node_modules\prisma\build\index.js db push --schema prisma\schema.sqlite.prisma --skip-generate
call node node_modules\ts-node\dist\bin.js prisma\seed.ts

:havedb
echo [info] backend starting at http://localhost:3000/api  (Ctrl+C to stop)
call node node_modules\ts-node\dist\bin.js -r tsconfig-paths/register src\main.ts

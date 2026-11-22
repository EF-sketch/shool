@echo off
setlocal
rem ---------------------------------------------------------------------------
rem  Run 28 acceptance tests (Jest + supertest, fresh prisma/test.db each run)
rem  Usage: double-click, or run scripts\dev-test.cmd
rem ---------------------------------------------------------------------------
cd /d "%~dp0..\backend"

where node >nul 2>nul
if not errorlevel 1 goto havenode
set "DSH_NODE=C:\Users\disguiser\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin"
if not exist "%DSH_NODE%\node.exe" goto nonode
set "PATH=%DSH_NODE%;%PATH%"
goto havenode

:nonode
echo [error] node not found
exit /b 1

:havenode
call node node_modules\jest\bin\jest.js --runInBand
echo.
if errorlevel 1 echo [fail] some cases failed
if not errorlevel 1 echo [ok] all 28 cases passed
pause

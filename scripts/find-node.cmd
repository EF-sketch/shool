@echo off
rem ---------------------------------------------------------------------------
rem  zhijue / scripts / find-node.cmd
rem  Locate node.exe and pnpm, in this order:
rem    1) already on PATH
rem    2) standard Windows install locations
rem    3) %DSH_NODE% (optional escape hatch, e.g. a bundled runtime)
rem  Sets NODE_DIR / NODE_EXE / PNPM_CMD in the *caller's* scope (no setlocal).
rem  Exit code 1 + hint when node is missing.
rem ---------------------------------------------------------------------------

set "NODE_DIR="
set "NODE_EXE="
set "PNPM_CMD="

where node >nul 2>nul
if not errorlevel 1 (
  for /f "delims=" %%i in ('where node') do if not defined NODE_EXE set "NODE_EXE=%%i"
  for %%i in ("%NODE_EXE%") do set "NODE_DIR=%%~dpi"
  goto gotnode
)

call :probe "%ProgramFiles%\nodejs"
if defined NODE_EXE goto gotnode
call :probe "%ProgramFiles(x86)%\nodejs"
if defined NODE_EXE goto gotnode
call :probe "%LOCALAPPDATA%\Programs\nodejs"
if defined NODE_EXE goto gotnode
if defined DSH_NODE call :probe "%DSH_NODE%"
if defined NODE_EXE goto gotnode
rem last resort: a runtime bundled under the current user profile (only exists on
rem machines that ship one; harmless everywhere else)
call :probe "%USERPROFILE%\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin"
if defined NODE_EXE goto gotnode

echo.
echo [error] Node.js not found.
echo         Install Node 20 or newer from https://nodejs.org/  (LTS)
echo         Keep the "Add to PATH" option checked, then re-run this script.
echo.
exit /b 1

:probe
if defined NODE_EXE exit /b 0
if "%~1"=="" exit /b 0
if not exist "%~1\node.exe" exit /b 0
set "NODE_EXE=%~1\node.exe"
set "NODE_DIR=%~1"
exit /b 0

:gotnode
set "PATH=%NODE_DIR%;%PATH%"
echo [info] node: %NODE_EXE%

rem ---- pnpm -----------------------------------------------------------------
where pnpm >nul 2>nul
if not errorlevel 1 (
  set "PNPM_CMD=pnpm"
  goto gotpnpm
)
if exist "%APPDATA%\npm\pnpm.cmd" (
  set "PNPM_CMD="%APPDATA%\npm\pnpm.cmd""
  goto gotpnpm
)
if exist "%NODE_DIR%\pnpm.cmd" (
  set "PNPM_CMD="%NODE_DIR%\pnpm.cmd""
  goto gotpnpm
)
if exist "%USERPROFILE%\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\pnpm\bin\pnpm.cjs" (
  set "PNPM_CMD=node "%USERPROFILE%\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\pnpm\bin\pnpm.cjs""
  goto gotpnpm
)
where corepack >nul 2>nul
if not errorlevel 1 (
  call corepack enable >nul 2>nul
  where pnpm >nul 2>nul
  if not errorlevel 1 (
    set "PNPM_CMD=pnpm"
    goto gotpnpm
  )
)

echo.
echo [error] pnpm not found.
echo         Install it once with:  npm install -g pnpm
echo         (or enable corepack:    corepack enable)
echo.
exit /b 1

:gotpnpm
echo [info] pnpm: %PNPM_CMD%
exit /b 0

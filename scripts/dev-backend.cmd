@echo off
setlocal
rem ---------------------------------------------------------------------------
rem  Start backend API (NestJS + Prisma + SQLite) at http://localhost:3000/api
rem  First run: creates .env, creates dev.db, pushes schema, seeds demo data.
rem  Usage: double-click. Close the window (or Ctrl+C) to stop the API.
rem ---------------------------------------------------------------------------
cd /d "%~dp0..\backend"

call "%~dp0find-node.cmd"
if errorlevel 1 exit /b 1

if not exist ".env" (
  if exist ".env.example" (
    copy /y ".env.example" ".env" >nul
    echo [info] created backend\.env from .env.example
  ) else (
    echo [error] backend\.env.example is missing - is the repo complete?
    exit /b 1
  )
)

if not exist "node_modules" (
  echo [info] first run: installing backend dependencies ^(2-3 min^)
  call %PNPM_CMD% install
  if errorlevel 1 (
    echo [error] pnpm install failed, see the messages above
    exit /b 1
  )
)

if not exist "dev.db" (
  echo [info] first run: creating SQLite database dev.db
  call %PNPM_CMD% run db:push:sqlite
  if errorlevel 1 (
    echo [error] db push failed
    exit /b 1
  )
  echo [info] first run: seeding demo data ^(5 venues / 8 accounts / 39 bookings^)
  call %PNPM_CMD% run db:seed
  if errorlevel 1 (
    echo [error] seed failed
    exit /b 1
  )
)

echo.
echo [info] API starting at http://localhost:3000/api/health
echo [info] admin login:  2024000001 / zhijue@123  (college admin)
echo [info] student login: 202425001431 / zhijue@123
echo.
call %PNPM_CMD% run start:dev

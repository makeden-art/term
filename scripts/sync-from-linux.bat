@echo off
setlocal EnableExtensions

rem === задайте свои значения ===
set "REMOTE=user@host"
set "REMOTE_DIR=/home/user/path/to/DMTerm"
set "DEST=%USERPROFILE%\Documents\DMTerm-src"
rem ==============================

if not defined DEST (
  echo ERROR: DEST is empty.
  exit /b 1
)

mkdir "%DEST%" 2>nul
cd /d "%DEST%" || (
  echo ERROR: cannot cd to "%DEST%"
  exit /b 1
)

echo Sync into: %CD%
echo.

scp "%REMOTE%:%REMOTE_DIR%/package.json" .
if errorlevel 1 goto :fail
scp "%REMOTE%:%REMOTE_DIR%/package-lock.json" .
if errorlevel 1 goto :fail
scp "%REMOTE%:%REMOTE_DIR%/vite.config.ts" .
if errorlevel 1 goto :fail
scp "%REMOTE%:%REMOTE_DIR%/tsconfig.json" .
if errorlevel 1 goto :fail
scp "%REMOTE%:%REMOTE_DIR%/index.html" .
if errorlevel 1 goto :fail

scp -r "%REMOTE%:%REMOTE_DIR%/electron" .
if errorlevel 1 goto :fail
scp -r "%REMOTE%:%REMOTE_DIR%/src" .
if errorlevel 1 goto :fail
scp -r "%REMOTE%:%REMOTE_DIR%/assets" .
if errorlevel 1 goto :fail

echo.
echo OK. Next: npm install
exit /b 0

:fail
echo.
echo SCP failed (password wrong, network, or paths). Fix and retry.
exit /b 1

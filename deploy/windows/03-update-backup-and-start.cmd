@echo off
setlocal
title Yingyan AI - Backup, update, and start
for %%I in ("%~dp0..\..") do set "APP_DIR=%%~fI"
cd /d "%APP_DIR%" || goto :failed
docker info >nul 2>nul || goto :docker_not_running

echo Stopping the app before making a consistent data backup...
docker compose stop || goto :failed
if exist ".data" (
  for /f %%I in ('powershell -NoProfile -Command "Get-Date -Format yyyyMMdd-HHmmss"') do set "STAMP=%%I"
  if not exist "backups" mkdir "backups"
  xcopy ".data" "backups\data-%STAMP%\" /E /I /H /Y /Q >nul || goto :failed
  echo Backup created in backups\data-%STAMP%
)

echo Downloading the latest verified project files...
git pull --ff-only || goto :restore_start
docker compose up -d --build || goto :failed
docker compose ps
start "" "http://localhost:5174"
exit /b 0

:restore_start
echo Update was not applied. Restarting the existing version...
docker compose up -d
goto :failed
:docker_not_running
echo Docker Desktop is not running. Start it and try again.
:failed
pause
exit /b 1


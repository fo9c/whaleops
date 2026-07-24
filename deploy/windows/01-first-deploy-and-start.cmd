@echo off
setlocal
title Yingyan AI - First deployment

set "REPO_URL=https://github.com/fo9c3a/yingyan-ai-video-studio.git"
set "SCRIPT_DIR=%~dp0"
for %%I in ("%SCRIPT_DIR%..\..") do set "BUNDLED_ROOT=%%~fI"

where docker >nul 2>nul || goto :docker_missing
docker info >nul 2>nul || goto :docker_not_running

if exist "%BUNDLED_ROOT%\compose.yaml" (
  set "APP_DIR=%BUNDLED_ROOT%"
) else (
  set "APP_DIR=%USERPROFILE%\YingyanAI"
  if not exist "%APP_DIR%\compose.yaml" (
    where git >nul 2>nul || goto :git_missing
    git clone "%REPO_URL%" "%APP_DIR%" || goto :failed
  )
)

cd /d "%APP_DIR%" || goto :failed
if not exist ".env" copy /y ".env.docker.example" ".env" >nul
if not exist ".data" mkdir ".data"

echo Building and starting Yingyan AI for the first time...
docker compose up -d --build || goto :failed
docker compose ps
start "" "http://localhost:5174"
echo.
echo Deployment complete. Keep this window's project folder for future updates.
pause
exit /b 0

:docker_missing
echo Docker Desktop is not installed. Install it first, then run this file again.
goto :failed_pause
:docker_not_running
echo Docker Desktop is not running. Start it and wait until it is ready.
goto :failed_pause
:git_missing
echo Git is not installed or is not available in PATH.
goto :failed_pause
:failed
echo Deployment did not complete. Review the error above.
:failed_pause
pause
exit /b 1


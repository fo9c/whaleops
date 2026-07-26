@echo off
setlocal
title Yingyan AI - Start
for %%I in ("%~dp0..\..") do set "APP_DIR=%%~fI"
cd /d "%APP_DIR%" || goto :failed
docker info >nul 2>nul || goto :docker_not_running
if not exist ".data" mkdir ".data"
docker compose up -d || goto :failed
docker compose ps
start "" "http://localhost:5174"
exit /b 0

:docker_not_running
echo Docker Desktop is not running. Start it and try again.
:failed
pause
exit /b 1


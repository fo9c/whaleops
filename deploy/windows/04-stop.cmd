@echo off
setlocal
title Yingyan AI - Stop
for %%I in ("%~dp0..\..") do set "APP_DIR=%%~fI"
cd /d "%APP_DIR%" || goto :failed
docker compose stop || goto :failed
echo Yingyan AI is stopped. Local data was not removed.
exit /b 0

:failed
pause
exit /b 1


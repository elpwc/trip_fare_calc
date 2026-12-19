@echo off
setlocal
cd /d "%~dp0" || exit /b 1
title tripfarecalc deployment

echo ---- Pulling ----
call git pull --ff-only
if errorlevel 1 exit /b 1
call _deploy.bat
exit /b %errorlevel%

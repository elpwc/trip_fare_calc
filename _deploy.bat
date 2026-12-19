@echo off
setlocal
cd /d "%~dp0" || exit /b 1
set "NODE_ENV=production"
set "APP=tripFareCalc-app"
where pm2 >nul 2>&1 || (
    echo PM2 not found. Deployment stopped.
    exit /b 1
)

echo ---- Applying migrations and verifying database columns ----
call npm run db:deploy
if errorlevel 1 (
    echo Database upgrade failed. PM2 has not been changed.
    exit /b 1
)

call pm2 describe "%APP%" >nul 2>&1
if not errorlevel 1 (
    call pm2 stop "%APP%"
    if errorlevel 1 exit /b 1
)

echo ---- Generating Prisma Client and building Next.js ----
call npm run build
if errorlevel 1 (
    echo Build failed. Fix the error and rerun _deploy.bat before starting the app.
    exit /b 1
)

echo ---- Starting the app ----
call pm2 startOrRestart ecosystem.config.js --only "%APP%" --update-env
if errorlevel 1 exit /b 1
echo ---- Done ----
exit /b 0

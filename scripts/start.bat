@echo off
setlocal enabledelayedexpansion
cd /d "%~dp0.."

rem ruankao-buddy launcher for Windows (ASCII echoes only: cmd codepage safety)

if /i "%~1"=="--legacy-java" goto :legacy

if not exist "packages\cli\dist\cli.js" (
  echo [ruankao-buddy] build output not found, building with pnpm...
  call pnpm build
  if errorlevel 1 exit /b 1
)

echo [ruankao-buddy] Starting on http://127.0.0.1:18080 (local SQLite)...
node packages\cli\dist\cli.js serve %*
goto :eof

:legacy
cd /d legacy-java
set "JAR_PATH="
for %%F in (target\study-hub-*.jar) do (
  echo %%F | findstr /i ".original" >nul || set "JAR_PATH=%%F"
)
if "!JAR_PATH!"=="" (
  echo [ruankao-buddy] legacy Java jar not found, building with Maven...
  call mvn -B package -DskipTests
  if errorlevel 1 exit /b 1
  for %%F in (target\study-hub-*.jar) do (
    echo %%F | findstr /i ".original" >nul || set "JAR_PATH=%%F"
  )
)
echo [ruankao-buddy] Starting legacy Java app...
java -jar "!JAR_PATH!" %*

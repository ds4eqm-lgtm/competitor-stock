@echo off
rem Hourly auto check. Opens product pages with #autotrack, then the dashboard #flush page uploads everything
rem Since 2026-12-04: the real work is in auto_run.ps1 (gets the newest copy from GitHub every hour)
rem   Chrome first. If 3 or more products fail, only the failed ones are opened again in Edge, then Whale
rem   (Edge / Whale are used only after Tampermonkey + tracker is set up there). Log: auto_run_log.txt
cd /d "%~dp0"
rem Night (00:00 to 05:59): full check only every 2 hours (runs at 0, 2, 4 o'clock, skips 1, 3, 5)
for /f %%h in ('powershell -NoProfile -Command "(Get-Date).Hour"') do set HH=%%h
if "%HH%"=="1" exit
if "%HH%"=="3" exit
if "%HH%"=="5" exit
git fetch -q origin main >nul 2>&1
git checkout origin/main -- auto_run.ps1 >nul 2>&1
if exist "%~dp0auto_run.ps1" (
  powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0auto_run.ps1"
  exit
)
rem fallback: old way (Chrome only)
for /f "usebackq tokens=1" %%u in (`findstr /b /i "http" "products.txt"`) do (
  start "" "chrome.exe" "%%u#autotrack"
  timeout /t 6 /nobreak >nul
)
timeout /t 30 /nobreak >nul
start "" "chrome.exe" "https://ds4eqm-lgtm.github.io/competitor-stock/#flush"
exit

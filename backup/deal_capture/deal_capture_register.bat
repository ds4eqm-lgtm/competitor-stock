@echo off
rem ============================================================
rem  Ohouse today deals: daily capture with date and time
rem  - registers task OhouDealCapture (every day at TIME_AT)
rem  - asks the GitHub token once so captures also go to the Ohouse dashboard calendar
rem    (stored encrypted on this PC only, press Enter to skip)
rem  - takes one capture now and opens the Desktop capture folder
rem  - keep deal_capture.ps1 in the same folder as this file
rem  To change the time: edit TIME_AT (24-hour, HH:MM) and run again
rem ============================================================
set TIME_AT=10:30
cd /d "%~dp0"
if not exist "%~dp0deal_capture.ps1" (
  echo ERROR: deal_capture.ps1 must be in the same folder as this file.
  pause
  exit /b
)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0deal_capture.ps1" -Install -Time %TIME_AT%
pause

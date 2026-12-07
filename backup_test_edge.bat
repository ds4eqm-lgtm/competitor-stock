@echo off
rem Test the backup browser: opens 3 products in Edge and uploads them as a backup run
rem Takes about 2 to 6 minutes. A phone alert "backup run (Edge)" should arrive
cd /d "%~dp0"
git pull origin main --no-rebase --no-edit
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0auto_run.ps1" -Test edge
echo.
echo Done. Take a photo of this window if anything says FAILED or no result.
pause

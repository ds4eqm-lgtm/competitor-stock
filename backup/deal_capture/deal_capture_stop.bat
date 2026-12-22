@echo off
rem Stop the daily Ohouse today deals capture (saved captures stay on the Desktop)
echo Removing daily task: OhouDealCapture
schtasks /delete /tn "OhouDealCapture" /f
pause

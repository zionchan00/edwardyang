@echo off
cd /d "%~dp0"
echo Launching Edward Yang Archival Digital Edition (100%% Offline Mode)...
python start_offline.py || py -3 start_offline.py
pause

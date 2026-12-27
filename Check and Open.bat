@echo off
setlocal
pushd "%~dp0" || exit /b 1
where py >nul 2>nul
if errorlevel 1 (
  python launcher.py
) else (
  py -3 launcher.py
)
if errorlevel 1 (
  echo Check the message above. The launcher requires Python 3.10 or newer.
  pause
  popd
  exit /b 1
)
popd

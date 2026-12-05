@echo off
setlocal
cd /d "%~dp0"
node scripts/start-engine-audio-lab.mjs %*
set "audio_lab_exit_code=%errorlevel%"
if not "%audio_lab_exit_code%"=="0" (
  echo Engine Audio Lab could not start. See the message above.
  pause
)
exit /b %audio_lab_exit_code%

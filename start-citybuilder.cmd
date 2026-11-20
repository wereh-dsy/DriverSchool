@echo off
setlocal
cd /d "%~dp0"
npx -y pnpm@11.19.0 run citybuilder
set "citybuilder_exit_code=%errorlevel%"
if not "%citybuilder_exit_code%"=="0" (
  echo City Builder could not start. See the message above.
  pause
)
exit /b %citybuilder_exit_code%

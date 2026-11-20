@echo off
setlocal
cd /d "%~dp0"
npx -y pnpm@11.19.0 run citymap
set "citymap_exit_code=%errorlevel%"
if not "%citymap_exit_code%"=="0" (
  echo CityMap Studio could not start. See the message above.
  pause
)
exit /b %citymap_exit_code%

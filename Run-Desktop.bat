@echo off
cd /d "%~dp0"
if not exist node_modules\electron\package.json (
 echo Run Build-Windows.bat first to install dependencies.
 pause
 exit /b 1
)
call npm run build || goto :failed
call npm run desktop || goto :failed
exit /b 0
:failed
pause
exit /b 1

@echo off
setlocal
cd /d "%~dp0"
title PhysiLoop Dynamics 2026 - Installer Builder
where node >nul 2>nul || goto :nodeerror
where npm >nul 2>nul || goto :nodeerror
node -e "const [a,b]=process.versions.node.split('.').map(Number);process.exit(a>22||(a===22&&b>=12)?0:1)" || goto :nodeerror
 echo [1/5] Installing original locked project dependencies...
call npm ci || goto :failed
 echo [2/5] Installing desktop packaging tools...
call npm install --save-dev --save-exact electron electron-builder || goto :failed
 echo [3/5] Running original physics verification suite...
call npm run test:physics || goto :failed
 echo [4/5] Building production frontend...
if exist dist rmdir /s /q dist
call npm run build || goto :failed
 echo [5/5] Packaging Windows installer...
if exist Windows-Installer-2026 rmdir /s /q Windows-Installer-2026
call npm run dist:win || goto :failed
if not exist "Windows-Installer-2026\PhysiLoop-Dynamics-2026-Setup.exe" goto :failed
 echo SUCCESS: Windows-Installer-2026\PhysiLoop-Dynamics-2026-Setup.exe
explorer "%CD%\Windows-Installer-2026"
pause
exit /b 0
:nodeerror
 echo Install Node.js 22.12 or later (LTS recommended), then reopen this file.
pause
exit /b 1
:failed
 echo BUILD FAILED. Read the error above. No successful installer is claimed.
pause
exit /b 1

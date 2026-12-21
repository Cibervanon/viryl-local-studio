@echo off
chcp 65001 >nul
title Viryl Local Studio
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js no esta instalado. Ejecuta primero instalar.bat
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo [INFO] Primera ejecucion: instalando dependencias...
  call npm install
  if errorlevel 1 (
    echo [ERROR] Fallo npm install.
    pause
    exit /b 1
  )
)

echo Iniciando Viryl Local Studio en http://localhost:3456 ...
start "" cmd /c "timeout /t 2 /nobreak >nul && start http://localhost:3456"
call npm start
pause

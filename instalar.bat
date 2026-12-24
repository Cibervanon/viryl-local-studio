@echo off
chcp 65001 >nul
title Viryl Local Studio - Instalador
color 0B
echo ============================================
echo    Viryl Local Studio - Instalador Facil
echo ============================================
echo.

cd /d "%~dp0"

:: 1. Node.js
where node >nul 2>nul
if errorlevel 1 (
  echo [FALTA] Node.js no esta instalado.
  echo         Instalalo con: winget install OpenJS.NodeJS.LTS
  echo         o descargalo en: https://nodejs.org/
  echo.
  pause
  exit /b 1
) else (
  for /f "delims=" %%v in ('node -v') do echo [OK] Node.js %%v
)

:: 2. Dependencias npm
echo.
echo [INFO] Instalando dependencias de Node.js (npm install)...
call npm install
if errorlevel 1 (
  echo [ERROR] Fallo npm install. Revisa tu conexion e intentalo de nuevo.
  pause
  exit /b 1
)
echo [OK] Dependencias de Node.js listas.
echo.

:: 3. ffmpeg
where ffmpeg >nul 2>nul
if errorlevel 1 (
  echo [FALTA] ffmpeg no encontrado (necesario para exportar MP4 y detectar escenas).
  echo         Instalalo con: winget install Gyan.FFmpeg
) else (
  echo [OK] ffmpeg encontrado.
)

:: 4. yt-dlp
where yt-dlp >nul 2>nul
if errorlevel 1 (
  echo [AVISO] yt-dlp no encontrado (opcional: importar desde YouTube).
  echo         Instalalo con: winget install yt-dlp.yt-dlp
) else (
  echo [OK] yt-dlp encontrado.
)

:: 5. Python + faster-whisper (opcional)
set PY_CMD=
where python >nul 2>nul
if not errorlevel 1 (
  python -c "import sys" >nul 2>nul
  if not errorlevel 1 set PY_CMD=python
)
if "%PY_CMD%"=="" (
  where py >nul 2>nul
  if not errorlevel 1 set PY_CMD=py
)
if "%PY_CMD%"=="" (
  echo [AVISO] Python no encontrado (opcional: letras con IA local faster-whisper).
  echo         Instalalo con: winget install Python.Python.3.12
) else (
  for /f "delims=" %%p in ('%PY_CMD% --version 2^>^&1') do echo [OK] %%p
  %PY_CMD% -c "import faster_whisper" >nul 2>nul
  if errorlevel 1 (
    echo [AVISO] faster-whisper no esta instalado (opcional para letras IA local).
    set /p INSTALL_FW="Quieres instalar faster-whisper ahora? (s/n): "
    if /i "%INSTALL_FW%"=="s" (
      echo [INFO] Instalando faster-whisper...
      %PY_CMD% -m pip install -U faster-whisper
    )
  ) else (
    echo [OK] faster-whisper instalado.
  )
)

echo.
echo ============================================
echo   Instalacion comprobada correctamente!
echo   Para abrir la app usa: iniciar.bat
echo ============================================
echo.
set /p RUN_NOW="Quieres arrancar Viryl Local Studio ahora? (s/n): "
if /i "%RUN_NOW%"=="s" (
  call "%~dp0iniciar.bat"
)

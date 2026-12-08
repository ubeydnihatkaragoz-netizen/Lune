@echo off
setlocal
cd /d "%~dp0"
where py >nul 2>nul && (set "PY=py -3") || (set "PY=python")
echo [LuneWin] Python surumu:
%PY% --version || (echo Python 3.11+ bulunamadi. https://www.python.org adresinden kurun. & pause & exit /b 1)
%PY% -m venv .venv || (echo venv olusturulamadi & pause & exit /b 1)
".venv\Scripts\python.exe" -m pip install --upgrade pip
".venv\Scripts\python.exe" -m pip install -r requirements.txt || (echo Paket kurulumu basarisiz & pause & exit /b 1)
".venv\Scripts\python.exe" -m py_compile main.py
echo [LuneWin] Kurulum tamam. LuneWin.bat ile baslatin.
pause

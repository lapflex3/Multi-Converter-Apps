@echo off
setlocal
echo [RepoToExe Builder] Menyemak pemasangan Python dan PyInstaller...
where python >nul 2>nul
if errorlevel 1 (
  echo [RALAT] Python tidak dijumpai dalam PATH. Sila pasang Python 3.10+.
  exit /b 1
)
python -m pip show pyinstaller >nul 2>nul
if errorlevel 1 (
  echo [INFO] Memasang PyInstaller...
  python -m pip install pyinstaller
)
if exist requirements.txt (
  echo [INFO] Memasang dependensi projek dari requirements.txt...
  python -m pip install -r requirements.txt
)
echo [INFO] Menjalankan: pyinstaller --onefile --noconsole --noconfirm --clean --name kalkulator-tkinter --distpath ./dist_output main.py
pyinstaller --onefile --noconsole --noconfirm --clean --name kalkulator-tkinter --distpath ./dist_output main.py
if errorlevel 1 (
  echo [RALAT] Pembinaan .exe gagal.
  exit /b 1
)
echo [SELESAI] Fail output tersedia di ./dist_output
pause

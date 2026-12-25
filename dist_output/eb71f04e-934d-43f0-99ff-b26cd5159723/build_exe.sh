#!/usr/bin/env bash
set -euo pipefail
echo "[RepoToExe Builder] Menyemak pemasangan Python & PyInstaller..."
if ! command -v python3 >/dev/null 2>&1; then
  echo "[RALAT] python3 tidak dijumpai."
  exit 1
fi
if ! command -v pyinstaller >/dev/null 2>&1; then
  echo "[INFO] Memasang PyInstaller..."
  python3 -m pip install pyinstaller
fi
if [ -f requirements.txt ]; then
  echo "[INFO] Memasang dependensi projek dari requirements.txt..."
  python3 -m pip install -r requirements.txt
fi
echo "[INFO] Menjalankan: pyinstaller --onefile --noconsole --noconfirm --clean --name kalkulator-tkinter --distpath ./dist_output main.py"
pyinstaller --onefile --noconsole --noconfirm --clean --name kalkulator-tkinter --distpath ./dist_output main.py
echo "[SELESAI] Fail output tersedia di ./dist_output"

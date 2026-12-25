@echo off
setlocal EnableExtensions
chcp 65001 >nul
cd /d "%~dp0"
title RepoToExe Builder - Auto Setup, Install & Build EXE (1-Click)

echo ========================================================================
echo   RepoToExe Builder - Auto Setup, Install ^& Build EXE (1-Click)
echo   Cap Dagangan: RazifApps(TM)@Nasadef(R)
echo ========================================================================
echo.

REM --- [1/6] Semak Node.js & npm ---
echo [1/6] Menyemak pemasangan Node.js dan npm...
where node >nul 2>&1
if errorlevel 1 (
    echo [AMARAN] Node.js tidak ditemui pada sistem ini.
    where winget >nul 2>&1
    if not errorlevel 1 (
        echo [INFO] Memasang Node.js LTS secara automatik melalui winget...
        winget install --id OpenJS.NodeJS.LTS -e --accept-source-agreements --accept-package-agreements
        if errorlevel 1 (
            echo [RALAT] Pemasangan automatik Node.js gagal.
            echo         Sila muat turun dari https://nodejs.org dan jalankan semula skrip ini.
            goto :fail
        )
        echo [OK] Node.js LTS dipasang. Sila tutup dan jalankan semula skrip ini supaya PATH dikemas kini.
        pause
        exit /b 0
    ) else (
        echo [RALAT] Sila pasang Node.js LTS dari https://nodejs.org terlebih dahulu.
        goto :fail
    )
)
for /f "delims=" %%v in ('node -v') do echo       Node.js dikesan: %%v
for /f "delims=" %%v in ('call npm -v') do echo       npm dikesan    : v%%v
echo.

REM --- [2/6] Sediakan fail .env jika belum wujud ---
echo [2/6] Menyediakan konfigurasi persekitaran (.env)...
if not exist ".env" (
    if exist ".env.example" (
        copy /Y ".env.example" ".env" >nul
        echo       Fail .env dicipta daripada .env.example.
    ) else (
        echo       Tiada .env.example ditemui; langkah dilangkau.
    )
) else (
    echo       Fail .env sedia ada dikekalkan.
)
echo.

REM --- [3/6] Semak Python & pasang PyInstaller (opsyenal) ---
echo [3/6] Menyemak Python dan PyInstaller (untuk bina .exe projek Python)...
where python >nul 2>&1
if not errorlevel 1 (
    for /f "delims=" %%p in ('python --version 2^>^&1') do echo       %%p
    echo       Memasang / mengemas kini PyInstaller...
    python -m pip install --upgrade pip >nul 2>&1
    python -m pip install --upgrade pyinstaller
    if errorlevel 1 (
        echo [AMARAN] Gagal memasang PyInstaller secara automatik. Proses Electron diteruskan.
    ) else (
        echo       [OK] PyInstaller sedia digunakan.
    )
) else (
    echo [AMARAN] Python tidak ditemui. Anda masih boleh membina aplikasi Electron .exe.
    echo          Untuk binaan Python PyInstaller, pasang Python 3.10+ dari https://python.org
)
echo.

REM --- [4/6] Pasang dependensi projek (npm install) ---
echo [4/6] Memasang dependensi projek (npm install)...
call npm install
if errorlevel 1 (
    echo [RALAT] npm install gagal. Semak sambungan internet dan log di atas.
    goto :fail
)
echo       [OK] Dependensi projek berjaya dipasang.
echo.

REM --- [5/6] Pasang Electron & electron-builder jika belum dipasang ---
echo [5/6] Menyemak Electron dan electron-builder...
if not exist "node_modules\electron" (
    echo       Memasang electron dan electron-builder sebagai devDependencies...
    call npm install --save-dev electron electron-builder
    if errorlevel 1 (
        echo [RALAT] Gagal memasang electron / electron-builder.
        goto :fail
    )
) else (
    if not exist "node_modules\electron-builder" (
        echo       Memasang electron-builder...
        call npm install --save-dev electron-builder
        if errorlevel 1 (
            echo [RALAT] Gagal memasang electron-builder.
            goto :fail
        )
    ) else (
        echo       Electron dan electron-builder sudah tersedia.
    )
)
echo.

REM --- [6/6] Bina aplikasi web & pemasang desktop Windows (.exe) ---
echo [6/6] Membina aplikasi dan fail pemasang Windows (.exe)...
call npm run electron:build
if errorlevel 1 (
    echo [RALAT] Proses binaan electron:build gagal. Sila semak log di atas.
    goto :fail
)

echo.
echo ========================================================================
echo   [SELESAI] Fail .exe berjaya dibina!
echo   Lokasi output: "%~dp0release"
echo ========================================================================
if exist "release\*.exe" (
    dir /b "release\*.exe"
)
echo.
echo Membuka folder output...
if exist "%~dp0release" start "" "%~dp0release"
echo.
echo RazifApps(TM)@Nasadef(R)
pause
exit /b 0

:fail
echo.
echo ========================================================================
echo   [GAGAL] Proses dihentikan. Sila rujuk mesej ralat di atas.
echo ========================================================================
pause
exit /b 1

@echo off
setlocal EnableExtensions
chcp 65001 >nul
cd /d "%~dp0"
title [0%%] RepoToExe Builder - Auto Setup, Driver, Auto-Fix ^& Build EXE

set "LOGFILE=%~dp0setup_build.log"
echo [RepoToExe Builder] Log dimulakan pada %DATE% %TIME% > "%LOGFILE%"

set "ST_VCREDIST=BELUM"
set "ST_NODE=BELUM"
set "ST_GIT=BELUM"
set "ST_PYTHON=BELUM"
set "ST_PYINSTALLER=BELUM"
set "ST_FFMPEG=BELUM"
set "ST_DOTNET=BELUM"
set "ST_WIX=BELUM"
set "ST_QEMU=BELUM"
set "ST_LUA=BELUM"
set "ST_PKG=BELUM"
set "ST_NPM=BELUM"
set "ST_ELECTRON=BELUM"
set "ST_BUILD=BELUM"

echo ========================================================================
echo   RepoToExe Builder - Auto Setup, All Drivers, Auto-Fix ^& Build EXE
echo   Cap Dagangan: RazifApps(TM)@Nasadef(R)
echo ========================================================================
echo.

call :show_progress 2 "Mula" "Menyemak Windows Package Manager winget..."

REM --- Semak winget (Windows Package Manager) ---
set "HAS_WINGET=0"
where winget >nul 2>&1
if not errorlevel 1 set "HAS_WINGET=1"
if "%HAS_WINGET%"=="0" (
    echo [AMARAN] winget tidak ditemui pada Windows ini.
    echo          Skrip akan menggunakan alat sedia ada dan memberi pautan rasmi jika perlu.
    echo [AMARAN] winget tiada >> "%LOGFILE%"
    echo.
)

REM --- [1/9] Driver Visual C++ Redistributable 2015-2022 x64 ---
call :show_progress 8 "[1/9]" "Menyemak driver Microsoft Visual C++ Redistributable x64..."
if exist "%SystemRoot%\System32\vcruntime140.dll" (
    echo       [OK] vcruntime140.dll ditemui.
    echo [1/9] VC++ Redist: OK >> "%LOGFILE%"
    set "ST_VCREDIST=OK"
) else (
    if "%HAS_WINGET%"=="1" (
        call :show_progress 10 "[1/9]" "Memuat turun dan memasang Microsoft.VCRedist.2015+.x64..."
        winget install --id Microsoft.VCRedist.2015+.x64 -e --accept-source-agreements --accept-package-agreements
        if not errorlevel 1 (
            echo       [OK] Visual C++ Redistributable berjaya dipasang.
            echo [1/9] VC++ Redist: DIPASANG >> "%LOGFILE%"
            set "ST_VCREDIST=DIPASANG"
        ) else (
            echo       [AMARAN] Gagal pasang VC++ secara automatik. Semak setup_build.log.
            echo [1/9] VC++ Redist: GAGAL AUTO-INSTALL >> "%LOGFILE%"
            set "ST_VCREDIST=AMARAN"
        )
    ) else (
        echo       [AMARAN] Sila pasang VC++ Redist x64 daripada https://aka.ms/vs/17/release/vc_redist.x64.exe
        echo [1/9] VC++ Redist: AMARAN - winget tiada >> "%LOGFILE%"
        set "ST_VCREDIST=AMARAN"
    )
)
echo.

REM --- [2/9] Node.js LTS dan npm ---
call :show_progress 18 "[2/9]" "Menyemak Node.js LTS dan npm..."
where node >nul 2>&1
if errorlevel 1 (
    if "%HAS_WINGET%"=="1" (
        call :show_progress 20 "[2/9]" "Memuat turun dan memasang OpenJS.NodeJS.LTS..."
        winget install --id OpenJS.NodeJS.LTS -e --accept-source-agreements --accept-package-agreements
        call :refresh_path
    )
)
where node >nul 2>&1
if errorlevel 1 (
    echo       [RALAT] Node.js masih tidak ditemui selepas cubaan auto-install.
    echo               Muat turun rasmi: https://nodejs.org
    echo [2/9] Node.js: GAGAL >> "%LOGFILE%"
    set "ST_NODE=GAGAL"
    goto :fail
)
for /f "delims=" %%v in ('node -v') do echo       [OK] Node.js: %%v
for /f "delims=" %%v in ('call npm -v') do echo       [OK] npm    : v%%v
echo [2/9] Node.js ^& npm: OK >> "%LOGFILE%"
set "ST_NODE=OK"
echo.

REM --- [3/9] Git for Windows ---
call :show_progress 28 "[3/9]" "Menyemak Git for Windows..."
where git >nul 2>&1
if errorlevel 1 (
    if "%HAS_WINGET%"=="1" (
        call :show_progress 30 "[3/9]" "Memuat turun dan memasang Git.Git..."
        winget install --id Git.Git -e --accept-source-agreements --accept-package-agreements
        call :refresh_path
    )
)
where git >nul 2>&1
if not errorlevel 1 (
    for /f "delims=" %%g in ('git --version') do echo       [OK] %%g
    echo [3/9] Git: OK >> "%LOGFILE%"
    set "ST_GIT=OK"
) else (
    echo       [AMARAN] Git belum tersedia. Klon URL GitHub mungkin tidak berfungsi sehingga Git dipasang.
    echo [3/9] Git: AMARAN >> "%LOGFILE%"
    set "ST_GIT=AMARAN"
)
echo.

REM --- [4/9] Python 3 + pip + PyInstaller ---
call :show_progress 38 "[4/9]" "Menyemak Python 3, pip dan PyInstaller..."
python --version >nul 2>&1
if errorlevel 1 (
    if "%HAS_WINGET%"=="1" (
        call :show_progress 40 "[4/9]" "Memuat turun dan memasang Python.Python.3.12..."
        winget install --id Python.Python.3.12 -e --accept-source-agreements --accept-package-agreements
        call :refresh_path
    )
)
python --version >nul 2>&1
if not errorlevel 1 (
    for /f "delims=" %%p in ('python --version 2^>^&1') do echo       [OK] %%p
    echo [4/9] Python: OK >> "%LOGFILE%"
    set "ST_PYTHON=OK"
    python -m pip --version >nul 2>&1
    if errorlevel 1 (
        echo       [AUTO-FIX] pip tidak lengkap; menjalankan ensurepip...
        python -m ensurepip --upgrade >> "%LOGFILE%" 2>&1
    )
    call :show_progress 45 "[4/9]" "Memuat turun dan mengemas kini pip dan PyInstaller..."
    python -m pip install --upgrade --progress-bar on pip
    python -m pip install --upgrade --progress-bar on pyinstaller
    if not errorlevel 1 (
        echo       [OK] PyInstaller sedia digunakan.
        echo [4/9] PyInstaller: OK >> "%LOGFILE%"
        set "ST_PYINSTALLER=OK"
    ) else (
        echo       [AMARAN] PyInstaller gagal dipasang. Cuba jalankan sebagai Administrator.
        echo [4/9] PyInstaller: AMARAN >> "%LOGFILE%"
        set "ST_PYINSTALLER=AMARAN"
    )
) else (
    echo       [AMARAN] Python tidak ditemui. Binaan Electron masih diteruskan.
    echo [4/9] Python: AMARAN >> "%LOGFILE%"
    set "ST_PYTHON=AMARAN"
    set "ST_PYINSTALLER=AMARAN"
)
echo.

REM --- [5/9] FFmpeg, .NET SDK 8, WiX v4, QEMU, Lua ---
call :show_progress 50 "[5/9]" "Menyemak alat penukar tambahan - FFmpeg..."
where ffmpeg >nul 2>&1
if errorlevel 1 (
    if "%HAS_WINGET%"=="1" (
        call :show_progress 52 "[5/9]" "Memuat turun dan memasang Gyan.FFmpeg..."
        winget install --id Gyan.FFmpeg -e --accept-source-agreements --accept-package-agreements
        call :refresh_path
    )
)
where ffmpeg >nul 2>&1
if not errorlevel 1 (
    echo       [OK] FFmpeg tersedia.
    echo [5/9] FFmpeg: OK >> "%LOGFILE%"
    set "ST_FFMPEG=OK"
) else (
    echo       [AMARAN] FFmpeg belum tersedia - diperlukan untuk nyahkod .webm dan .avif.
    echo [5/9] FFmpeg: AMARAN >> "%LOGFILE%"
    set "ST_FFMPEG=AMARAN"
)

call :show_progress 55 "[5/9]" "Menyemak Microsoft .NET SDK 8 dan WiX Toolset v4..."
where dotnet >nul 2>&1
if errorlevel 1 (
    if "%HAS_WINGET%"=="1" (
        call :show_progress 56 "[5/9]" "Memuat turun dan memasang Microsoft.DotNet.SDK.8..."
        winget install --id Microsoft.DotNet.SDK.8 -e --accept-source-agreements --accept-package-agreements
        call :refresh_path
    )
)
where dotnet >nul 2>&1
if not errorlevel 1 (
    echo       [OK] .NET SDK tersedia.
    echo [5/9] .NET SDK: OK >> "%LOGFILE%"
    set "ST_DOTNET=OK"
    where wix >nul 2>&1
    if errorlevel 1 (
        call :show_progress 58 "[5/9]" "Memasang WiX Toolset v4 melalui dotnet tool..."
        dotnet tool install --global wix
        if errorlevel 1 (
            dotnet tool update --global wix
        )
        call :refresh_path
    )
    where wix >nul 2>&1
    if not errorlevel 1 (
        echo       [OK] WiX Toolset v4 sedia untuk bina fail .msi.
        echo [5/9] WiX v4: OK >> "%LOGFILE%"
        set "ST_WIX=OK"
    ) else (
        echo       [AMARAN] WiX v4 belum dalam PATH. Pakej .wxs masih boleh dijana.
        echo [5/9] WiX v4: AMARAN >> "%LOGFILE%"
        set "ST_WIX=AMARAN"
    )
) else (
    echo       [AMARAN] .NET SDK belum tersedia.
    echo [5/9] .NET SDK: AMARAN >> "%LOGFILE%"
    set "ST_DOTNET=AMARAN"
    set "ST_WIX=AMARAN"
)

call :show_progress 60 "[5/9]" "Menyemak QEMU qemu-img untuk sokongan cakera tambahan..."
where qemu-img >nul 2>&1
if errorlevel 1 (
    if "%HAS_WINGET%"=="1" (
        call :show_progress 61 "[5/9]" "Memuat turun dan memasang SoftwareFreedomConservancy.QEMU..."
        winget install --id SoftwareFreedomConservancy.QEMU -e --accept-source-agreements --accept-package-agreements
        call :refresh_path
    )
)
where qemu-img >nul 2>&1
if not errorlevel 1 (
    echo       [OK] qemu-img tersedia.
    echo [5/9] qemu-img: OK >> "%LOGFILE%"
    set "ST_QEMU=OK"
) else (
    echo       [INFO] qemu-img tiada - enjin VHDX terbina dalam akan digunakan.
    echo [5/9] qemu-img: TERBINA >> "%LOGFILE%"
    set "ST_QEMU=TERBINA"
)

call :show_progress 63 "[5/9]" "Menyemak Lua compiler luac..."
where luac >nul 2>&1
if errorlevel 1 (
    if "%HAS_WINGET%"=="1" (
        call :show_progress 64 "[5/9]" "Memuat turun dan memasang DEVCOM.Lua..."
        winget install --id DEVCOM.Lua -e --accept-source-agreements --accept-package-agreements
        call :refresh_path
    )
)
where luac >nul 2>&1
if not errorlevel 1 (
    echo       [OK] Lua luac tersedia.
    echo [5/9] Lua luac: OK >> "%LOGFILE%"
    set "ST_LUA=OK"
) else (
    echo       [INFO] luac tiada - enjin bytecode Lua 5.3 terbina dalam akan digunakan.
    echo [5/9] Lua luac: TERBINA >> "%LOGFILE%"
    set "ST_LUA=TERBINA"
)
echo.

REM --- [6/9] Konfigurasi fail .env ---
call :show_progress 68 "[6/9]" "Menyediakan konfigurasi persekitaran .env..."
if not exist ".env" (
    if exist ".env.example" (
        copy /Y ".env.example" ".env" >nul
        echo       [OK] Fail .env dicipta daripada .env.example.
        echo [6/9] .env: DICIPTA >> "%LOGFILE%"
    ) else (
        (
            echo GEMINI_API_KEY=""
            echo APP_URL="http://localhost:3000"
            echo ADMIN_USERNAME=
            echo ADMIN_PASSWORD=
        ) > ".env"
        echo       [AUTO-FIX] Fail .env asas dijana secara automatik.
        echo [6/9] .env: AUTO-FIX >> "%LOGFILE%"
    )
) else (
    echo       [OK] Fail .env sedia ada dikekalkan.
    echo [6/9] .env: DIKEKALKAN >> "%LOGFILE%"
)
echo.

REM --- [7/9] Pasang dependensi npm dengan Auto-Fix ---
call :show_progress 72 "[7/9]" "Memuat turun dan memasang dependensi projek npm..."
call npm install --no-audit --no-fund --progress=true
if errorlevel 1 (
    echo       [AUTO-FIX] Cubaan pertama gagal; membersihkan cache npm dan mencuba legacy-peer-deps...
    echo [7/9] npm install cubaan 1 gagal, auto-fix cubaan 2 >> "%LOGFILE%"
    call npm cache clean --force >> "%LOGFILE%" 2>&1
    call npm install --legacy-peer-deps --no-audit --no-fund --progress=true
    if errorlevel 1 (
        echo       [AUTO-FIX] Memadam node_modules rosak dan memasang semula secara bersih...
        echo [7/9] npm install cubaan 2 gagal, padam node_modules dan cubaan 3 >> "%LOGFILE%"
        if exist "node_modules" rmdir /s /q "node_modules"
        call npm install --legacy-peer-deps --no-audit --no-fund --progress=true
        if errorlevel 1 (
            echo       [RALAT] npm install gagal selepas 3 cubaan. Rujuk setup_build.log.
            echo [7/9] npm install: GAGAL >> "%LOGFILE%"
            set "ST_NPM=GAGAL"
            goto :fail
        )
        set "ST_NPM=AUTO-FIX"
    ) else (
        set "ST_NPM=AUTO-FIX"
    )
) else (
    set "ST_NPM=OK"
)
echo [7/9] npm install: %ST_NPM% >> "%LOGFILE%"
echo       [OK] Dependensi projek berjaya dipasang.

REM Pasang @yao-pkg/pkg untuk projek Node.js
call :show_progress 78 "[7/9]" "Menyemak @yao-pkg/pkg untuk projek Node.js..."
where pkg >nul 2>&1
if errorlevel 1 (
    echo       [AUTO-INSTALL] Memasang @yao-pkg/pkg secara global...
    call npm install -g @yao-pkg/pkg --progress=true
)
where pkg >nul 2>&1
if not errorlevel 1 (
    echo       [OK] pkg tersedia untuk bina .exe Node.js.
    echo [7/9] pkg: OK >> "%LOGFILE%"
    set "ST_PKG=OK"
) else (
    echo       [AMARAN] pkg global gagal dipasang - boleh pasang kemudian.
    echo [7/9] pkg: AMARAN >> "%LOGFILE%"
    set "ST_PKG=AMARAN"
)
echo.

REM --- [8/9] Electron dan electron-builder ---
call :show_progress 84 "[8/9]" "Menyemak Electron dan electron-builder..."
set "NEED_ELEC=0"
if not exist "node_modules\electron" set "NEED_ELEC=1"
if not exist "node_modules\electron-builder" set "NEED_ELEC=1"
if "%NEED_ELEC%"=="1" (
    call :show_progress 86 "[8/9]" "Memuat turun dan memasang electron dan electron-builder..."
    call npm install --save-dev electron electron-builder --no-audit --no-fund --progress=true
    if errorlevel 1 (
        echo       [AUTO-FIX] Mencuba semula dengan --legacy-peer-deps...
        echo [8/9] electron install cubaan 1 gagal, mencuba legacy-peer-deps >> "%LOGFILE%"
        call npm install --save-dev electron electron-builder --legacy-peer-deps --no-audit --no-fund --progress=true
        if errorlevel 1 (
            echo       [RALAT] Gagal memasang electron / electron-builder. Rujuk setup_build.log.
            echo [8/9] Electron: GAGAL >> "%LOGFILE%"
            set "ST_ELECTRON=GAGAL"
            goto :fail
        )
        set "ST_ELECTRON=AUTO-FIX"
    ) else (
        set "ST_ELECTRON=DIPASANG"
    )
) else (
    echo       [OK] Electron dan electron-builder sudah tersedia.
    set "ST_ELECTRON=OK"
)
echo [8/9] Electron: %ST_ELECTRON% >> "%LOGFILE%"
echo.

REM --- [9/9] Bina pemasang desktop Windows .exe dengan Auto-Fix ---
call :show_progress 92 "[9/9]" "Membina aplikasi web dan pemasang desktop Windows .exe..."
call npm run electron:build
if errorlevel 1 (
    echo       [AUTO-FIX] Binaan pertama gagal; membersihkan folder dist/release dan mencuba semula...
    echo [9/9] electron:build cubaan 1 gagal, membersihkan dist/release >> "%LOGFILE%"
    if exist "dist" rmdir /s /q "dist"
    if exist "release" rmdir /s /q "release"
    call :show_progress 94 "[9/9]" "Menjalankan semula vite build..."
    call npm run build
    if errorlevel 1 (
        echo       [RALAT] Proses vite build gagal. Rujuk 20 baris terakhir setup_build.log.
        echo [9/9] vite build: GAGAL >> "%LOGFILE%"
        set "ST_BUILD=GAGAL"
        goto :fail
    )
    call :show_progress 97 "[9/9]" "Menjalankan semula electron-builder..."
    call npm run electron:build
    if errorlevel 1 (
        echo       [RALAT] Proses electron:build gagal. Rujuk 20 baris terakhir setup_build.log.
        echo [9/9] electron:build: GAGAL >> "%LOGFILE%"
        set "ST_BUILD=GAGAL"
        goto :fail
    )
    set "ST_BUILD=AUTO-FIX"
) else (
    set "ST_BUILD=OK"
)
echo [9/9] Build EXE: %ST_BUILD% >> "%LOGFILE%"

call :show_progress 100 "Selesai" "Semua peringkat pemasangan dan pembinaan .exe selesai!"
echo.
echo ========================================================================
echo   RINGKASAN STATUS SEMUA BAHASA, DRIVER ^& BINAAN
echo ========================================================================
echo   VC++ Redist x64 : %ST_VCREDIST%
echo   Node.js ^& npm   : %ST_NODE%
echo   Git             : %ST_GIT%
echo   Python 3        : %ST_PYTHON%
echo   PyInstaller     : %ST_PYINSTALLER%
echo   FFmpeg          : %ST_FFMPEG%
echo   .NET SDK 8      : %ST_DOTNET%
echo   WiX Toolset v4  : %ST_WIX%
echo   QEMU qemu-img   : %ST_QEMU%
echo   Lua luac        : %ST_LUA%
echo   Node pkg        : %ST_PKG%
echo   Dependensi npm  : %ST_NPM%
echo   Electron        : %ST_ELECTRON%
echo   Build EXE       : %ST_BUILD%
echo ========================================================================
echo   Lokasi output: "%~dp0release"
if exist "release\*.exe" (
    echo   Fail .exe dijana:
    dir /b "release\*.exe"
)
echo.
echo   Log ringkas disimpan di: setup_build.log
echo   Cap Dagangan: RazifApps(TM)@Nasadef(R)
echo ========================================================================
if exist "%~dp0release" start "" "%~dp0release"
pause
exit /b 0

:show_progress
REM Parameter: %1=peratus (0-100), %2=label peringkat, %3=mesej status
set "PCT=%~1"
set "STAGE=%~2"
set "MSG=%~3"
set /a "FILLED=%PCT%/5"
set /a "EMPTY=20-%FILLED%"
set "BAR="
for /l %%I in (1,1,%FILLED%) do call set "BAR=%%BAR%%#"
for /l %%I in (1,1,%EMPTY%) do call set "BAR=%%BAR%%-"
set "PCT_PAD=  %PCT%"
set "PCT_PAD=%PCT_PAD:~-3%"
title [%PCT%%%] RepoToExe Builder - %STAGE% - Auto Setup ^& Build EXE
echo.
echo [%BAR%] %PCT_PAD%%%  %STAGE%  %MSG%
exit /b 0

:refresh_path
REM Muat semula PATH daripada registry Windows supaya alat yang baru dipasang terus dikenali
set "TMPPATH=%TEMP%\r2e_path_%RANDOM%.txt"
powershell -NoProfile -Command "$parts = @([Environment]::GetEnvironmentVariable('Path','Machine'), [Environment]::GetEnvironmentVariable('Path','User'), $env:PATH) -join ';' -split ';' | Where-Object { $_ -and $_.Trim() } | Select-Object -Unique; $parts -join ';'" > "%TMPPATH%" 2>nul
if exist "%TMPPATH%" (
    for /f "usebackq delims=" %%P in ("%TMPPATH%") do set "PATH=%%P"
    del /q "%TMPPATH%" >nul 2>&1
)
exit /b 0

:fail
echo.
echo ========================================================================
echo   [GAGAL] Proses dihentikan. Rujuk log diagnostik di: setup_build.log
echo ========================================================================
if exist "%LOGFILE%" (
    echo --- 20 baris terakhir setup_build.log ---
    powershell -NoProfile -Command "Get-Content -LiteralPath $env:LOGFILE -Tail 20"
)
echo.
pause
exit /b 1

# RepoToExe Builder

Aplikasi desktop (**Electron**) & web untuk menjana fail `.exe` daripada tiga sumber projek:
1. **Pautan repositori GitHub (URL)** — klon automatik ke folder kerja sementara.
2. **Fail ZIP repositori GitHub** — ekstrak selamat dengan pengesanan folder akar projek automatik.
3. **Folder tempatan (Local Folder)** — pilih terus melalui dialog natif Electron atau pemilih folder pelayar.

Dibangunkan dengan cap dagangan **RazifApps™@Nasadef®**.

## Ciri Utama
- **Auto-detect jenis projek**: mengutamakan projek Python (**PyInstaller**) dan menyokong asas **Node.js (`pkg`)** dengan amaran jelas jika bukan projek Python.
- **Konfigurasi lengkap**: pemilihan *entry point* automatik, nama fail output `.exe`, ikon opsyenal `.ico`, mod **One-File (`--onefile`)** / **One-Folder (`--onedir`)**, mod **Console** / **Windowed (`--noconsole`)**, dan folder output lalai `./dist_output`.
- **Pembinaan tak segerak (non-blocking)**: dijalankan dalam proses berasingan supaya antara muka tidak membeku, lengkap dengan **live build log (`stdout`/`stderr`)** yang boleh disalin dan butang **Buka Folder Output**.
- **Pakej binaan sedia guna**: menjana fail `.spec`, `build_exe.bat`, `build_exe.sh`, dan arkib `*_build_bundle.zip` apabila PyInstaller atau `pkg` belum dipasang pada hos.
- **Panel Admin**: pengurusan tetapan lalai, semakan persekitaran, pembersihan ruang kerja sementara, sejarah binaan, log audit, dan eksport sandaran JSON.

## Keperluan & Pemasangan Dependensi

### 1. Dependensi Node.js (Aplikasi Web / Pelayan)
```bash
npm install
```

### 2. Dependensi Python & PyInstaller (Untuk membina fail .exe Python)
```bash
python --version   # Python 3.10 atau lebih baharu disyorkan
pip install pyinstaller
```

### 3. Dependensi Pilihan untuk Projek Node.js
```bash
npm install -g pkg
```

### 4. Jalankan dalam Mod Web / Pembangunan
```bash
npm run dev
```
Buka pelayar di `http://localhost:3000`.

## 1-Click Auto Setup, Install & Build EXE (Windows)

Dwi-klik fail **`AUTO_SETUP_BUILD_EXE.bat`** di folder akar projek (atau muat turun dari tab **Electron Desktop** dalam aplikasi). Skrip ini akan secara automatik:
1. Menyemak pemasangan **Node.js & npm** (memasang Node.js LTS melalui `winget` jika belum tersedia).
2. Menyediakan fail `.env` daripada `.env.example` (jika belum wujud).
3. Memasang/mengemas kini **PyInstaller** (jika Python dipasang).
4. Menjalankan `npm install` serta memasang **Electron** & **`electron-builder`** jika belum ada.
5. Menjalankan `npm run electron:build` dan membuka folder output `./release` yang mengandungi pemasang **NSIS** dan fail **Portable `.exe`**.

## Menjalankan & Membina Aplikasi Desktop Electron

Pasang Electron dan `electron-builder` sebagai dependensi pembangunan:
```bash
npm install -D electron electron-builder
```

### Jalankan Aplikasi Desktop (Mod Dev)
```bash
# Terminal 1: mulakan pelayan & Vite
npm run dev

# Terminal 2: lancarkan tetingkap Electron
ELECTRON_START_URL=http://localhost:3000 npm run electron:dev
```

### Bina Pemasang Desktop (.exe NSIS / Portable)
```bash
npm run electron:build
```
Fail pemasang desktop akan disimpan di folder `./release`.

## Konfigurasi Administrator (Panel Admin)
Secara lalai, aplikasi menyediakan borang **Tetapan Pertama Administrator** di tab **Panel Admin** apabila tiada kata laluan dikonfigurasi dalam persekitaran pelayan. Anda juga boleh menetapkan pembolehubah persekitaran berikut (lihat `.env.example`):

```env
ADMIN_USERNAME=id_admin_anda
ADMIN_PASSWORD=kata_laluan_anda
```

Kata laluan disimpan menggunakan *scrypt salted hash* di pelayan dan sesi menggunakan token *Bearer* dalam memori.

---
© RazifApps™@Nasadef®

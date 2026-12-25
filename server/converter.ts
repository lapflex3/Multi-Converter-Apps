import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { spawn } from 'child_process';
import AdmZip from 'adm-zip';
import sharp from 'sharp';
import * as tar from 'tar';
import * as XLSX from 'xlsx';
import type {
  ApkInspectionInfo,
  AppSourceFormat,
  AppTargetFormat,
  ConversionRecord,
  ConverterCategory,
  DiskSourceFormat,
  FileTargetFormat,
  ImageTargetFormat,
  UniversalTargetFormat,
} from '../src/types/converter.js';
import {
  APP_CONVERSION_MAP,
  bomRowsToFileContent,
  detectExtLower,
  escapeXml,
  extractTextFromDocxXml,
  normalizeRowsToBom,
  parseHtmlToRows,
  parsePeHeader,
  parseTextToRows,
  parseXmlToRows,
  rasterToGerber,
  rasterToKiCadSch,
  rasterToSvg,
  rowsToSvgDocument,
  sanitizeBaseName,
  UNIVERSAL_OUTPUT_FORMATS,
} from '../src/utils/converterLogic.js';
import {
  buildBinOutput,
  buildLua53BytecodeChunk,
  buildPowerShellScript,
  buildVhdxFromRawImage,
  buildWindowsBatchScript,
  buildWixMsiManifest,
  inspectDiskImage,
} from '../src/utils/binaryConverterLogic.js';
import {
  buildCommandArgs,
  detectProjectFromFiles,
  generateBuildScripts,
  generatePyInstallerSpec,
} from '../src/utils/builderLogic.js';
import { DATA_DIR } from './store.js';
import { resolveConfinedPath } from './workspace.js';

export const CONVERSIONS_DIR = path.resolve(DATA_DIR, 'conversions');
const CONVERSION_HISTORY_PATH = path.resolve(CONVERSIONS_DIR, 'history.json');

function ensureConversionsDir(): void {
  if (!fs.existsSync(CONVERSIONS_DIR)) {
    fs.mkdirSync(CONVERSIONS_DIR, { recursive: true });
  }
}

export function loadConversionHistory(): ConversionRecord[] {
  ensureConversionsDir();
  if (!fs.existsSync(CONVERSION_HISTORY_PATH)) return [];
  try {
    const raw = fs.readFileSync(CONVERSION_HISTORY_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveConversionRecord(record: ConversionRecord): void {
  ensureConversionsDir();
  const list = loadConversionHistory();
  list.unshift(record);
  const trimmed = list.slice(0, 60);
  const tmp = `${CONVERSION_HISTORY_PATH}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(trimmed, null, 2), 'utf8');
  fs.renameSync(tmp, CONVERSION_HISTORY_PATH);
}

export function deleteConversionRecord(id: string): boolean {
  if (!/^[a-f0-9-]{8,64}$/i.test(id)) return false;
  const list = loadConversionHistory();
  const idx = list.findIndex((r) => r.id === id);
  if (idx === -1) return false;
  list.splice(idx, 1);
  ensureConversionsDir();
  fs.writeFileSync(CONVERSION_HISTORY_PATH, JSON.stringify(list, null, 2), 'utf8');
  const jobDir = resolveConfinedPath(CONVERSIONS_DIR, id);
  if (fs.existsSync(jobDir)) {
    fs.rmSync(jobDir, { recursive: true, force: true });
  }
  return true;
}

export function getConversionOutputFile(id: string, filename: string): string {
  if (!/^[a-f0-9-]{8,64}$/i.test(id)) {
    throw new Error('ID penukaran tidak sah.');
  }
  const safeName = path.basename(filename);
  const jobDir = resolveConfinedPath(CONVERSIONS_DIR, id);
  const target = resolveConfinedPath(jobDir, safeName);
  if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
    throw new Error('Fail output tidak dijumpai.');
  }
  return target;
}

function createJobDir(): { id: string; jobDir: string } {
  ensureConversionsDir();
  const id = crypto.randomUUID();
  const jobDir = resolveConfinedPath(CONVERSIONS_DIR, id);
  fs.mkdirSync(jobDir, { recursive: true });
  return { id, jobDir };
}

function runBinary(cmd: string, args: string[], timeoutMs = 25_000): Promise<{ stdout: string; stderr: string; code: number | null }> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore
      }
      reject(new Error(`Proses ${cmd} melebihi had masa.`));
    }, timeoutMs);

    child.stdout.on('data', (c) => {
      stdout += String(c);
    });
    child.stderr.on('data', (c) => {
      stderr += String(c);
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ stdout, stderr, code });
    });
  });
}

function safeExtractZip(zipBuffer: Buffer, destDir: string): string[] {
  const zip = new AdmZip(zipBuffer);
  const entries = zip.getEntries();
  if (entries.length === 0) throw new Error('Arkib ZIP kosong.');
  if (entries.length > 4000) throw new Error('Bilangan fail dalam arkib terlalu banyak.');

  const extracted: string[] = [];
  let totalBytes = 0;

  for (const entry of entries) {
    const rel = entry.entryName.replace(/\\/g, '/');
    if (!rel || rel.startsWith('__MACOSX/')) continue;
    if (rel.startsWith('/') || rel.includes('\0') || rel.split('/').includes('..')) {
      throw new Error('Arkib mengandungi laluan fail tidak selamat.');
    }
    const target = resolveConfinedPath(destDir, rel);
    if (entry.isDirectory) {
      fs.mkdirSync(target, { recursive: true });
      continue;
    }
    const data = entry.getData();
    totalBytes += data.length;
    if (totalBytes > 120 * 1024 * 1024) {
      throw new Error('Saiz fail selepas diekstrak melebihi had keselamatan (120 MB).');
    }
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, data);
    extracted.push(rel);
  }
  return extracted;
}

function inspectApkBuffer(buffer: Buffer): ApkInspectionInfo {
  try {
    const zip = new AdmZip(buffer);
    const entries = zip.getEntries().map((e) => e.entryName.replace(/\\/g, '/'));
    const nativeLibs = entries
      .filter((n) => n.startsWith('lib/') && n.endsWith('.so'))
      .map((n) => n.split('/')[1])
      .filter(Boolean);
    return {
      isValidZip: true,
      hasAndroidManifest: entries.includes('AndroidManifest.xml'),
      hasClassesDex: entries.some((n) => /^classes\d*\.dex$/.test(n)),
      entryCount: entries.length,
      resourcesCount: entries.filter((n) => n.startsWith('res/')).length,
      nativeLibs: [...new Set(nativeLibs)],
      sampleEntries: entries.slice(0, 20),
    };
  } catch {
    return {
      isValidZip: false,
      hasAndroidManifest: false,
      hasClassesDex: false,
      entryCount: 0,
      resourcesCount: 0,
      nativeLibs: [],
      sampleEntries: [],
    };
  }
}

function buildHtml5IndexHtml(appName: string, files: string[]): string {
  const safeTitle = escapeXml(appName);
  const fileItems = files
    .slice(0, 120)
    .map((f) => `<li><code>${escapeXml(f)}</code></li>`)
    .join('\n');
  return `<!doctype html>
<html lang="ms">
<head>
  <meta charset="UTF-8"/>
  <meta name="viewport" content="width=device-width,initial-scale=1.0"/>
  <title>${safeTitle} — HTML5 Bundle</title>
  <style>
    body{font-family:system-ui,sans-serif;background:#0b1120;color:#f1f5f9;margin:0;padding:32px;}
    .card{max-width:860px;margin:0 auto;background:#0f172a;border:1px solid #1e293b;border-radius:10px;padding:24px;}
    h1{margin:0 0 8px;font-size:22px;}
    p{color:#94a3b8;font-size:14px;line-height:1.5;}
    ul{columns:2;gap:16px;padding-left:20px;font-size:12px;color:#cbd5e1;}
    li{margin-bottom:6px;word-break:break-all;}
    footer{margin-top:24px;font-size:11px;color:#64748b;border-top:1px solid #1e293b;padding-top:12px;}
  </style>
</head>
<body>
  <main class="card">
    <h1>${safeTitle}</h1>
    <p>Pakej web HTML5 ini dijana daripada arkib sumber oleh <strong>RepoToExe Builder</strong> (${files.length} fail disertakan).</p>
    <ul>
${fileItems}
    </ul>
    <footer>RazifApps™@Nasadef®</footer>
  </main>
</body>
</html>
`;
}

function generateAndroidProjectIntoZip(
  zip: AdmZip,
  appName: string,
  pkgSuffix: string,
  readmeNote: string,
  reportJson?: Record<string, unknown>
): void {
  const safePkg = pkgSuffix.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 20) || 'convertedapp';
  const manifest = `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android"
    package="com.razifapps.nasadef.${safePkg}">
    <uses-permission android:name="android.permission.INTERNET" />
    <application
        android:allowBackup="true"
        android:label="${escapeXml(appName)}"
        android:theme="@android:style/Theme.Material.NoActionBar">
        <activity
            android:name=".MainActivity"
            android:exported="true">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
        </activity>
    </application>
</manifest>
`;
  const mainActivity = `package com.razifapps.nasadef.${safePkg};

import android.app.Activity;
import android.os.Bundle;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

public class MainActivity extends Activity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        WebView webView = new WebView(this);
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        webView.setWebViewClient(new WebViewClient());
        webView.loadUrl("file:///android_asset/www/index.html");
        setContentView(webView);
    }
}
`;
  const gradle = `plugins {
    id 'com.android.application'
}

android {
    namespace 'com.razifapps.nasadef.${safePkg}'
    compileSdk 34
    defaultConfig {
        applicationId "com.razifapps.nasadef.${safePkg}"
        minSdk 24
        targetSdk 34
        versionCode 1
        versionName "1.0.0"
    }
}
`;
  const buildSh = `#!/usr/bin/env bash
set -euo pipefail
echo "[RepoToExe Builder] Membina APK Android bagi ${appName}..."
if ! command -v gradle >/dev/null 2>&1; then
  echo "[RALAT] Gradle / Android SDK diperlukan untuk menjana APK bertandatangan."
  echo "Buka folder ini dalam Android Studio -> Build -> Build APK(s)."
  exit 1
fi
gradle assembleDebug
echo "[SELESAI] APK dijana di app/build/outputs/apk/debug/app-debug.apk"
`;

  zip.addFile('app/src/main/AndroidManifest.xml', Buffer.from(manifest, 'utf8'));
  zip.addFile(
    `app/src/main/java/com/razifapps/nasadef/${safePkg}/MainActivity.java`,
    Buffer.from(mainActivity, 'utf8')
  );
  zip.addFile('app/build.gradle', Buffer.from(gradle, 'utf8'));
  zip.addFile('build_apk.sh', Buffer.from(buildSh, 'utf8'));
  zip.addFile('README_APK.txt', Buffer.from(`${readmeNote}\n\n© RazifApps™@Nasadef®\n`, 'utf8'));
  if (reportJson) {
    zip.addFile('conversion_report.json', Buffer.from(JSON.stringify(reportJson, null, 2), 'utf8'));
  }
}

export async function convertAppArchive(
  buffer: Buffer,
  originalFilename: string,
  targetFormat: AppTargetFormat,
  customAppName?: string
): Promise<ConversionRecord> {
  const inputFormat = detectExtLower(originalFilename) as AppSourceFormat;
  const allowedTargets = APP_CONVERSION_MAP[inputFormat];
  if (!allowedTargets || !allowedTargets.includes(targetFormat)) {
    throw new Error(
      `Penukaran daripada .${inputFormat || '?'} kepada .${targetFormat} tidak disokong.`
    );
  }

  const isUniversalTarget = (UNIVERSAL_OUTPUT_FORMATS as readonly string[]).includes(targetFormat);
  if (isUniversalTarget) {
    return convertUniversalFile(
      buffer,
      originalFilename,
      targetFormat as UniversalTargetFormat,
      { customName: customAppName, categoryOverride: 'app' }
    );
  }

  const baseName = sanitizeBaseName(customAppName || originalFilename, 'ConvertedApp');
  const { id, jobDir } = createJobDir();
  const logs: string[] = [];
  const log = (lvl: string, msg: string) => logs.push(`[${lvl}] ${msg}`);

  log('INFO', `Memulakan penukaran aplikasi: ${originalFilename} -> .${targetFormat}`);

  let outputFilename = '';
  let status: ConversionRecord['status'] = 'completed';
  let summary = '';
  let metadata: ConversionRecord['metadata'] = {};

  if (inputFormat === 'zip') {
    const extractDir = path.join(jobDir, 'source');
    fs.mkdirSync(extractDir, { recursive: true });
    const extractedFiles = safeExtractZip(buffer, extractDir);
    log('OK', `${extractedFiles.length} fail berjaya diekstrak daripada arkib ZIP.`);

    const detected = detectProjectFromFiles(extractedFiles, null, baseName);
    const projectRoot = detected.rootRelativePath
      ? resolveConfinedPath(extractDir, detected.rootRelativePath)
      : extractDir;

    metadata = {
      sourceFiles: extractedFiles.length,
      detectedProjectKind: detected.projectKind,
      recommendedEntryPoint: detected.recommendedEntryPoint || null,
    };

    if (targetFormat === 'tar' || targetFormat === 'tgz') {
      outputFilename = `${baseName}.${targetFormat}`;
      const outPath = resolveConfinedPath(jobDir, outputFilename);
      await tar.create(
        {
          gzip: targetFormat === 'tgz',
          file: outPath,
          cwd: projectRoot,
        },
        fs.readdirSync(projectRoot)
      );
      status = 'completed';
      summary = `Arkib .${targetFormat} tulen berjaya dijana (${extractedFiles.length} fail).`;
      log('OK', `Fail arkib siap: ${outputFilename}`);
    } else if (targetFormat === 'deb') {
      const pkgName = baseName.toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/^-+/, 'app-');
      const stagingDir = path.join(jobDir, 'deb_root');
      const debianDir = path.join(stagingDir, 'DEBIAN');
      const optAppDir = path.join(stagingDir, 'opt', pkgName);
      const usrBinDir = path.join(stagingDir, 'usr', 'local', 'bin');

      fs.mkdirSync(debianDir, { recursive: true });
      fs.mkdirSync(optAppDir, { recursive: true });
      fs.mkdirSync(usrBinDir, { recursive: true });

      fs.cpSync(projectRoot, optAppDir, { recursive: true });

      const controlContent = [
        `Package: ${pkgName}`,
        `Version: 1.0.0`,
        `Section: utils`,
        `Priority: optional`,
        `Architecture: all`,
        `Maintainer: RazifApps <noreply@nasadef.local>`,
        `Description: ${baseName} (dijana oleh RepoToExe Builder)`,
        ``,
      ].join('\n');
      fs.writeFileSync(path.join(debianDir, 'control'), controlContent, {
        encoding: 'utf8',
        mode: 0o644,
      });

      const launcher = `#!/usr/bin/env bash\ncd /opt/${pkgName}\nif [ -f "${detected.recommendedEntryPoint || 'main.py'}" ]; then\n  exec python3 "${detected.recommendedEntryPoint || 'main.py'}" "$@"\nelse\n  ls -la\nfi\n`;
      fs.writeFileSync(path.join(usrBinDir, pkgName), launcher, {
        encoding: 'utf8',
        mode: 0o755,
      });

      outputFilename = `${pkgName}_1.0.0_all.deb`;
      const outPath = resolveConfinedPath(jobDir, outputFilename);
      const res = await runBinary('dpkg-deb', ['--build', stagingDir, outPath]);
      if (res.code !== 0) {
        throw new Error(`dpkg-deb gagal: ${res.stderr.trim() || 'ralat tidak diketahui'}`);
      }
      status = 'completed';
      summary = `Pakej Debian .deb sebenar berjaya dibina dengan dpkg-deb.`;
      log('OK', `Pakej Debian siap: ${outputFilename}`);
    } else if (targetFormat === 'html5') {
      outputFilename = `${baseName}_html5.zip`;
      const outZip = new AdmZip();
      outZip.addLocalFolder(projectRoot);
      const hasRootIndex = extractedFiles.some((f) => /(^|\/)index\.html?$/i.test(f));
      if (!hasRootIndex) {
        outZip.addFile(
          'index.html',
          Buffer.from(buildHtml5IndexHtml(baseName, extractedFiles), 'utf8')
        );
        log('INFO', 'Fail index.html HTML5 responsif dijana secara automatik.');
      } else {
        log('INFO', 'Fail index.html sedia ada dikekalkan dalam pakej HTML5.');
      }
      outZip.addFile(
        'html5_manifest.json',
        Buffer.from(
          JSON.stringify(
            {
              app: baseName,
              trademark: 'RazifApps™@Nasadef®',
              totalFiles: extractedFiles.length,
              generatedAt: new Date().toISOString(),
            },
            null,
            2
          ),
          'utf8'
        )
      );
      outZip.writeZip(resolveConfinedPath(jobDir, outputFilename));
      status = 'completed';
      summary = `Pakej HTML5 sedia dijalankan di pelayar web (${extractedFiles.length} fail).`;
      log('OK', `Pakej HTML5 siap: ${outputFilename}`);
    } else if (targetFormat === 'exe') {
      const cmdInput = {
        projectKind: detected.projectKind === 'unknown' ? ('python' as const) : detected.projectKind,
        entryPoint: detected.recommendedEntryPoint || 'main.py',
        outputName: baseName,
        bundleMode: 'onefile' as const,
        consoleMode: 'windowed' as const,
        outputDir: './dist_output',
      };
      const cmdArgs = buildCommandArgs(cmdInput);
      const scripts = generateBuildScripts(cmdInput);
      const outZip = new AdmZip();
      outZip.addLocalFolder(projectRoot, 'project_source');
      if (cmdInput.projectKind === 'python') {
        outZip.addFile(`${baseName}.spec`, Buffer.from(generatePyInstallerSpec(cmdInput), 'utf8'));
      }
      outZip.addFile('build_exe.bat', Buffer.from(scripts.bat, 'utf8'));
      outZip.addFile('build_exe.sh', Buffer.from(scripts.sh, 'utf8'));
      outZip.addFile(
        'README_EXE.txt',
        Buffer.from(
          `Pakej bina .exe untuk ${baseName}\nArahan: ${cmdArgs.displayCommand}\n\n© RazifApps™@Nasadef®\n`,
          'utf8'
        )
      );
      outputFilename = `${baseName}_exe_build_package.zip`;
      outZip.writeZip(resolveConfinedPath(jobDir, outputFilename));
      status = 'package_ready';
      summary = `Projek ${detected.projectKind} dikesan; pakej .exe (.spec + build_exe.bat + kod sumber) sedia dikompil di Windows.`;
      log('WARN', 'Kompiler Windows/PyInstaller tiada di pelayan Linux ini — pakej binaan lengkap dijana.');
      log('OK', `Output siap: ${outputFilename}`);
    } else if (targetFormat === 'apk') {
      const outZip = new AdmZip();
      outZip.addLocalFolder(projectRoot, 'app/src/main/assets/www');
      if (!extractedFiles.some((f) => /(^|\/)index\.html?$/i.test(f))) {
        outZip.addFile(
          'app/src/main/assets/www/index.html',
          Buffer.from(buildHtml5IndexHtml(baseName, extractedFiles), 'utf8')
        );
      }
      generateAndroidProjectIntoZip(
        outZip,
        baseName,
        baseName,
        `Projek Android WebView/Gradle dijana daripada ${originalFilename}.\nBuka folder ini dalam Android Studio atau jalankan ./build_apk.sh untuk menghasilkan APK.`,
        { source: originalFilename, totalFiles: extractedFiles.length, projectKind: detected.projectKind }
      );
      outputFilename = `${baseName}_android_apk_project.zip`;
      outZip.writeZip(resolveConfinedPath(jobDir, outputFilename));
      status = 'package_ready';
      summary = `Projek Android APK lengkap (AndroidManifest.xml, MainActivity.java, Gradle, aset) sedia dibina.`;
      log('WARN', 'Android SDK/Gradle tidak dipasang di hos ini — projek APK lengkap siap dimuat turun.');
      log('OK', `Output siap: ${outputFilename}`);
    }
  } else if (inputFormat === 'apk' && targetFormat === 'exe') {
    const info = inspectApkBuffer(buffer);
    metadata = {
      isValidZip: info.isValidZip,
      hasAndroidManifest: info.hasAndroidManifest,
      hasClassesDex: info.hasClassesDex,
      entryCount: info.entryCount,
      resourcesCount: info.resourcesCount,
      nativeLibs: info.nativeLibs.join(', ') || 'tiada',
    };
    log(
      info.isValidZip ? 'OK' : 'WARN',
      info.isValidZip
        ? `APK dianalisis: ${info.entryCount} entri · Manifest: ${info.hasAndroidManifest ? 'Ada' : 'Tiada'} · DEX: ${info.hasClassesDex ? 'Ada' : 'Tiada'}`
        : 'Fail APK bukan arkib ZIP yang sah; laporan asas disertakan.'
    );

    const outZip = new AdmZip();
    outZip.addFile('original_app.apk', buffer);
    outZip.addFile(
      'apk_inspection_report.json',
      Buffer.from(JSON.stringify({ filename: originalFilename, ...info }, null, 2), 'utf8')
    );

    const pyWrapper = `import tkinter as tk
import subprocess, shutil, os

root = tk.Tk()
root.title("${baseName}")
root.geometry("460x220")
tk.Label(root, text="${baseName} (APK Wrapper)", font=("Segoe UI", 14, "bold")).pack(pady=14)
tk.Label(root, text="Fail asal: original_app.apk (${info.entryCount} entri)").pack()

def launch_adb():
    adb = shutil.which("adb")
    if not adb:
        lbl.config(text="Sila pasang Android Emulator / WSA / ADB.")
        return
    subprocess.Popen([adb, "install", "-r", "original_app.apk"])
    lbl.config(text="Memasang original_app.apk melalui ADB...")

tk.Button(root, text="Pasang / Lancar pada Emulator Android", command=launch_adb).pack(pady=16)
lbl = tk.Label(root, text="RazifApps™@Nasadef®", fg="#64748b")
lbl.pack()
root.mainloop()
`;
    outZip.addFile('launcher.py', Buffer.from(pyWrapper, 'utf8'));
    const scripts = generateBuildScripts({
      projectKind: 'python',
      entryPoint: 'launcher.py',
      outputName: baseName,
      bundleMode: 'onefile',
      consoleMode: 'windowed',
      outputDir: './dist_output',
    });
    outZip.addFile('build_exe.bat', Buffer.from(scripts.bat, 'utf8'));
    outZip.addFile('build_exe.sh', Buffer.from(scripts.sh, 'utf8'));

    outputFilename = `${baseName}_apk_to_exe_package.zip`;
    outZip.writeZip(resolveConfinedPath(jobDir, outputFilename));
    status = 'package_ready';
    summary = `APK dianalisis (${info.entryCount} entri). Pakej pelancar desktop .exe + laporan APK sedia dibina.`;
    log('OK', `Pakej siap: ${outputFilename}`);
  } else if (inputFormat === 'exe' && targetFormat === 'apk') {
    const pe = parsePeHeader(buffer);
    metadata = {
      isValidPe: pe.isValidPe,
      architecture: pe.architecture,
      subsystem: pe.subsystem,
      sections: pe.sections,
      entryPointRva: pe.entryPointRva,
      compiledAt: pe.compiledAt,
    };
    log(
      pe.isValidPe ? 'OK' : 'WARN',
      pe.isValidPe
        ? `Header PE dianalisis: ${pe.architecture} · ${pe.subsystem} · ${pe.sections} seksyen`
        : `Fail .exe tidak mempunyai tandatangan PE lengkap (${pe.architecture}).`
    );

    const outZip = new AdmZip();
    outZip.addFile('app/src/main/assets/payload/original.exe', buffer);
    const infoHtml = buildHtml5IndexHtml(
      `${baseName} (Windows PE -> Android)`,
      [
        `Fail asal: ${originalFilename}`,
        `Status PE: ${pe.isValidPe ? 'Sah' : 'Tidak sah'}`,
        `Seni bina: ${pe.architecture}`,
        `Subsistem: ${pe.subsystem}`,
        `Seksyen: ${pe.sections}`,
        `Entry RVA: ${pe.entryPointRva || '-'}`,
        `Nota: Jalankan binari x86/x64 di Android menggunakan Winlator / Box64 / Wine.`,
      ]
    );
    outZip.addFile('app/src/main/assets/www/index.html', Buffer.from(infoHtml, 'utf8'));
    generateAndroidProjectIntoZip(
      outZip,
      baseName,
      baseName,
      `Pakej projek Android APK daripada fail Windows .exe.\nSeni bina dikesan: ${pe.architecture} (${pe.subsystem}).\nBinari Windows natif tidak boleh dijalankan terus oleh Dalvik/ART — pakej ini menyertakan laporan PE, pelancar WebView, dan skrip binaan Android Studio.`,
      { filename: originalFilename, ...pe }
    );
    outputFilename = `${baseName}_exe_to_apk_project.zip`;
    outZip.writeZip(resolveConfinedPath(jobDir, outputFilename));
    status = 'package_ready';
    summary = `Header PE ${pe.architecture} (${pe.subsystem}) dianalisis. Projek APK Android + pelancar sedia dibina.`;
    log('OK', `Pakej projek APK siap: ${outputFilename}`);
  }

  const outPath = resolveConfinedPath(jobDir, outputFilename);
  const stat = fs.statSync(outPath);

  const record: ConversionRecord = {
    id,
    category: 'app',
    inputFilename: originalFilename,
    inputFormat,
    outputFilename,
    outputFormat: targetFormat,
    outputSizeBytes: stat.size,
    status,
    summary,
    logs,
    metadata,
    createdAt: new Date().toISOString(),
  };

  saveConversionRecord(record);
  return record;
}

// --- Image Converter (.jpg, .bmp, .webm, .avif -> .sch, .svg, .gerber) ---

async function decodeImageToRgba(
  buffer: Buffer,
  inputExt: string,
  jobDir: string,
  maxDimension: number
): Promise<{ data: Uint8Array; width: number; height: number; decoder: string }> {
  const trySharp = async (src: Buffer) => {
    const img = sharp(src).rotate().resize({
      width: maxDimension,
      height: maxDimension,
      fit: 'inside',
      withoutEnlargement: true,
    });
    const { data, info } = await img
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    return {
      data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
      width: info.width,
      height: info.height,
    };
  };

  // For jpg/jpeg try sharp directly first
  if (inputExt === 'jpg' || inputExt === 'jpeg' || inputExt === 'png' || inputExt === 'webp') {
    try {
      const res = await trySharp(buffer);
      return { ...res, decoder: 'sharp' };
    } catch {
      // fall through to ffmpeg
    }
  }

  // Use ffmpeg for webm, avif, bmp (or fallback)
  const tmpIn = resolveConfinedPath(jobDir, `input.${inputExt || 'bin'}`);
  const tmpPng = resolveConfinedPath(jobDir, 'decoded_frame.png');
  fs.writeFileSync(tmpIn, buffer);

  const args = ['-y', '-i', tmpIn, '-frames:v', '1', tmpPng];
  const proc = await runBinary('ffmpeg', args, 25_000);
  if (proc.code !== 0 || !fs.existsSync(tmpPng)) {
    throw new Error(
      `Gagal menyahkod fail .${inputExt}. Pastikan fail imej/video tidak rosak.`
    );
  }

  const pngBuf = fs.readFileSync(tmpPng);
  fs.rmSync(tmpIn, { force: true });
  fs.rmSync(tmpPng, { force: true });
  const res = await trySharp(pngBuf);
  return { ...res, decoder: 'ffmpeg + sharp' };
}

export async function convertImageFile(
  buffer: Buffer,
  originalFilename: string,
  targetFormat: ImageTargetFormat,
  opts: {
    threshold?: number;
    invert?: boolean;
    colorMode?: 'mono' | 'color';
    maxWidthMm?: number;
  } = {}
): Promise<ConversionRecord> {
  const inputExt = detectExtLower(originalFilename);
  if (!['jpg', 'jpeg', 'bmp', 'webm', 'avif'].includes(inputExt)) {
    throw new Error('Format imej sumber tidak disokong. Gunakan .jpg, .bmp, .webm atau .avif.');
  }
  if (!['sch', 'svg', 'gerber'].includes(targetFormat)) {
    throw new Error('Format output imej tidak disokong.');
  }

  const baseName = sanitizeBaseName(originalFilename, 'vector_output');
  const { id, jobDir } = createJobDir();
  const logs: string[] = [];
  const log = (lvl: string, msg: string) => logs.push(`[${lvl}] ${msg}`);

  const maxDim = targetFormat === 'svg' ? 220 : 140;
  log('INFO', `Menyahkod ${originalFilename} (.${inputExt})...`);

  const decoded = await decodeImageToRgba(buffer, inputExt, jobDir, maxDim);
  log('OK', `Imej dinyahkod (${decoded.decoder}): ${decoded.width}x${decoded.height} px`);

  let outputText = '';
  let previewSvg: string | null = null;
  let outputFilename = '';
  let summary = '';

  const vectorOpts = {
    threshold: Math.min(250, Math.max(10, Number(opts.threshold) || 140)),
    invert: Boolean(opts.invert),
    colorMode: opts.colorMode === 'color' ? ('color' as const) : ('mono' as const),
    maxWidthMm: Math.min(300, Math.max(10, Number(opts.maxWidthMm) || 100)),
    title: originalFilename,
  };

  if (targetFormat === 'svg') {
    outputText = rasterToSvg(decoded.data, decoded.width, decoded.height, vectorOpts);
    outputFilename = `${baseName}.svg`;
    previewSvg = outputText;
    summary = `Imej ditukar kepada vektor SVG (${decoded.width}×${decoded.height} px, mod ${vectorOpts.colorMode}).`;
  } else if (targetFormat === 'gerber') {
    outputText = rasterToGerber(decoded.data, decoded.width, decoded.height, vectorOpts);
    outputFilename = `${baseName}.gerber`;
    // Visual preview SVG of same thresholded scanlines
    previewSvg = rasterToSvg(decoded.data, decoded.width, decoded.height, {
      ...vectorOpts,
      colorMode: 'mono',
    });
    summary = `Fail RS-274X Gerber (${vectorOpts.maxWidthMm} mm lebar) dijana untuk PCB / GerbView.`;
  } else {
    outputText = rasterToKiCadSch(decoded.data, decoded.width, decoded.height, vectorOpts);
    outputFilename = `${baseName}.sch`;
    previewSvg = rasterToSvg(decoded.data, decoded.width, decoded.height, {
      ...vectorOpts,
      colorMode: 'mono',
    });
    summary = `Skematik KiCad EESchema v4 (.sch) dijana daripada garis vektor imej.`;
  }

  const outPath = resolveConfinedPath(jobDir, outputFilename);
  fs.writeFileSync(outPath, outputText, 'utf8');
  const stat = fs.statSync(outPath);

  log('OK', `Fail .${targetFormat} siap dijana: ${outputFilename} (${stat.size} bait)`);

  const record: ConversionRecord = {
    id,
    category: 'image',
    inputFilename: originalFilename,
    inputFormat: inputExt,
    outputFilename,
    outputFormat: targetFormat,
    outputSizeBytes: stat.size,
    status: 'completed',
    summary,
    logs,
    previewSvg,
    previewText: targetFormat === 'svg' ? null : outputText.slice(0, 1800),
    metadata: {
      widthPx: decoded.width,
      heightPx: decoded.height,
      decoder: decoded.decoder,
      threshold: vectorOpts.threshold,
    },
    createdAt: new Date().toISOString(),
  };

  saveConversionRecord(record);
  return record;
}

// --- File Converter (.txt, .docx, .html, .xls, .xlsx, .xml -> .bom, .svg) ---

function extractRowsFromDocumentBuffer(buffer: Buffer, ext: string): string[][] {
  if (ext === 'xls' || ext === 'xlsx') {
    const wb = XLSX.read(buffer, { type: 'buffer' });
    const firstSheetName = wb.SheetNames[0];
    if (!firstSheetName) return [];
    const sheet = wb.Sheets[firstSheetName];
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '' });
    return rows
      .map((r) => (Array.isArray(r) ? r.map((c) => String(c ?? '').trim()) : []))
      .filter((r) => r.some(Boolean));
  }

  if (ext === 'docx') {
    let zip: AdmZip;
    try {
      zip = new AdmZip(buffer);
    } catch {
      throw new Error('Fail .docx rosak atau bukan arkib Word yang sah.');
    }
    const docEntry = zip.getEntry('word/document.xml');
    if (!docEntry) {
      throw new Error('Struktur word/document.xml tidak dijumpai dalam fail .docx.');
    }
    const xml = docEntry.getData().toString('utf8');
    return extractTextFromDocxXml(xml);
  }

  const text = buffer.toString('utf8');
  if (ext === 'html' || ext === 'htm') {
    return parseHtmlToRows(text);
  }
  if (ext === 'xml') {
    return parseXmlToRows(text);
  }
  return parseTextToRows(text);
}

export async function convertDocumentFile(
  buffer: Buffer,
  originalFilename: string,
  targetFormat: FileTargetFormat
): Promise<ConversionRecord> {
  const inputExt = detectExtLower(originalFilename);
  if (!['txt', 'docx', 'html', 'htm', 'xls', 'xlsx', 'xml'].includes(inputExt)) {
    throw new Error(
      'Format fail sumber tidak disokong. Gunakan .txt, .docx, .html, .xls, .xlsx atau .xml.'
    );
  }
  if ((UNIVERSAL_OUTPUT_FORMATS as readonly string[]).includes(targetFormat)) {
    return convertUniversalFile(
      buffer,
      originalFilename,
      targetFormat as UniversalTargetFormat,
      { categoryOverride: 'file' }
    );
  }
  if (!['bom', 'svg'].includes(targetFormat)) {
    throw new Error(
      'Format output fail tidak disokong. Pilih .bom, .svg, .bin, .msi, .luac, .bat, .cmd atau .ps1.'
    );
  }

  const baseName = sanitizeBaseName(originalFilename, 'document_output');
  const { id, jobDir } = createJobDir();
  const logs: string[] = [];
  const log = (lvl: string, msg: string) => logs.push(`[${lvl}] ${msg}`);

  log('INFO', `Mengekstrak data daripada ${originalFilename} (.${inputExt})...`);
  const rawRows = extractRowsFromDocumentBuffer(buffer, inputExt);
  log('OK', `${rawRows.length} baris data berjaya diekstrak.`);

  let outputText = '';
  let previewSvg: string | null = null;
  let outputFilename = '';
  let summary = '';

  if (targetFormat === 'bom') {
    const bomRows = normalizeRowsToBom(rawRows);
    outputText = bomRowsToFileContent(bomRows, originalFilename);
    outputFilename = `${baseName}.bom`;
    summary = `Fail BOM (Bill of Materials) berstruktur dijana dengan ${bomRows.length} item komponen.`;
    log('OK', `Fail .bom berformat UTF-8 BOM CSV dijana: ${outputFilename}`);
  } else {
    outputText = rowsToSvgDocument(rawRows, `${baseName} (${inputExt.toUpperCase()})`, true);
    outputFilename = `${baseName}.svg`;
    previewSvg = outputText;
    summary = `Dokumen vektor SVG dijana (${Math.min(60, rawRows.length)} baris dipaparkan).`;
    log('OK', `Fail .svg dijana: ${outputFilename}`);
  }

  const outPath = resolveConfinedPath(jobDir, outputFilename);
  fs.writeFileSync(outPath, outputText, 'utf8');
  const stat = fs.statSync(outPath);

  const record: ConversionRecord = {
    id,
    category: 'file',
    inputFilename: originalFilename,
    inputFormat: inputExt,
    outputFilename,
    outputFormat: targetFormat,
    outputSizeBytes: stat.size,
    status: 'completed',
    summary,
    logs,
    previewSvg,
    previewText: targetFormat === 'bom' ? outputText.replace(/^\uFEFF/, '').slice(0, 3000) : null,
    metadata: {
      extractedRows: rawRows.length,
    },
    createdAt: new Date().toISOString(),
  };

  saveConversionRecord(record);
  return record;
}

// --- Disk Image Converter (.iso, .img, .nrg -> .vhdx) ---

export async function convertDiskImageToVhdx(
  buffer: Buffer,
  originalFilename: string
): Promise<ConversionRecord> {
  const inputExt = detectExtLower(originalFilename) as DiskSourceFormat;
  if (!['iso', 'img', 'nrg'].includes(inputExt)) {
    throw new Error('Format imej cakera tidak disokong. Gunakan fail .iso, .img atau .nrg.');
  }
  if (buffer.length === 0) {
    throw new Error('Fail imej cakera kosong.');
  }
  if (buffer.length > 48 * 1024 * 1024) {
    throw new Error('Saiz maksimum imej cakera dalam pelayan web ini ialah 48 MB.');
  }

  const baseName = sanitizeBaseName(originalFilename, 'disk_image');
  const { id, jobDir } = createJobDir();
  const logs: string[] = [];
  const log = (lvl: string, msg: string) => logs.push(`[${lvl}] ${msg}`);

  log('INFO', `Menganalisis imej cakera ${originalFilename} (${buffer.length} bait)...`);
  const info = inspectDiskImage(buffer, inputExt);

  if (info.isNeroFooterDetected) {
    log(
      'OK',
      `Header/footer Nero ${info.neroVersion} dikesan — menanggalkan metadata Nero untuk data cakera tulen.`
    );
  }
  if (info.isIso9660) {
    log(
      'OK',
      `ISO9660 sah: Label="${info.volumeLabel || '-'}", Sektor=${info.volumeSectors} (${info.sectorSize} B/sektor)`
    );
  } else {
    log('INFO', `Imej mentah (.${inputExt}) dikesan; menukar terus ke blok cakera VHDX.`);
  }

  const rawSlice = buffer.subarray(info.payloadOffset, info.payloadOffset + info.payloadLength);
  const vhdx = buildVhdxFromRawImage(rawSlice);

  const outputFilename = `${baseName}.vhdx`;
  const outPath = resolveConfinedPath(jobDir, outputFilename);
  fs.writeFileSync(outPath, vhdx.buffer);
  const stat = fs.statSync(outPath);

  log(
    'OK',
    `VHDX v1.0 Dynamic siap: ${vhdx.allocatedBlocks}/${vhdx.totalBlocks} blok 1 MB diperuntukkan (sparse).`
  );
  log('OK', `CRC32C Header1=${vhdx.header1Crc32c} · RegionTable=${vhdx.regionTableCrc32c}`);

  const previewLines = [
    `Format Output    : Microsoft VHDX v1.0 (Dynamic Virtual Disk)`,
    `Fail Asal        : ${originalFilename} (.${inputExt})`,
    `ISO9660          : ${info.isIso9660 ? `Ya (Label: ${info.volumeLabel || '-'})` : 'Tidak / Mentah'}`,
    `Footer Nero NRG  : ${info.isNeroFooterDetected ? `${info.neroVersion} (ditanggalkan)` : 'Tiada'}`,
    `Saiz Cakera Maya : ${(vhdx.virtualDiskSizeBytes / (1024 * 1024)).toFixed(2)} MB`,
    `Saiz Fail VHDX   : ${(stat.size / (1024 * 1024)).toFixed(2)} MB`,
    `Saiz Blok        : 1 MB (${vhdx.allocatedBlocks} aktif / ${vhdx.totalBlocks} jumlah)`,
    `Sektor Logik/Fiz : 512 B / 4096 B`,
    `CRC32C Header 1  : ${vhdx.header1Crc32c}`,
    `CRC32C RegionTbl : ${vhdx.regionTableCrc32c}`,
  ];

  const record: ConversionRecord = {
    id,
    category: 'disk',
    inputFilename: originalFilename,
    inputFormat: inputExt,
    outputFilename,
    outputFormat: 'vhdx',
    outputSizeBytes: stat.size,
    status: 'completed',
    summary: `Fail cakera maya .vhdx tulen (MS-VHDX v1.0 Dynamic, ${vhdx.allocatedBlocks}/${vhdx.totalBlocks} blok aktif, CRC32C disahkan) siap dimuat turun.`,
    logs,
    previewText: previewLines.join('\n'),
    metadata: {
      isIso9660: info.isIso9660,
      volumeLabel: info.volumeLabel || null,
      isNeroFooterDetected: info.isNeroFooterDetected,
      neroVersion: info.neroVersion,
      virtualDiskSizeMb: Number((vhdx.virtualDiskSizeBytes / (1024 * 1024)).toFixed(2)),
      allocatedBlocks: vhdx.allocatedBlocks,
      header1Crc32c: vhdx.header1Crc32c,
      regionTableCrc32c: vhdx.regionTableCrc32c,
    },
    createdAt: new Date().toISOString(),
  };

  saveConversionRecord(record);
  return record;
}

// --- Universal Any-File Converter (.bin, .msi, .luac, .bat, .cmd, .ps1) ---

export async function convertUniversalFile(
  buffer: Buffer,
  originalFilename: string,
  targetFormat: UniversalTargetFormat,
  opts: {
    binMode?: 'raw' | 'container';
    customName?: string;
    categoryOverride?: ConverterCategory;
  } = {}
): Promise<ConversionRecord> {
  if (!(UNIVERSAL_OUTPUT_FORMATS as readonly string[]).includes(targetFormat)) {
    throw new Error(
      'Format output tidak disokong. Pilih .bin, .msi, .luac, .bat, .cmd atau .ps1.'
    );
  }
  if (buffer.length === 0) {
    throw new Error('Fail sumber kosong.');
  }
  if (
    ['bat', 'cmd', 'ps1'].includes(targetFormat) &&
    buffer.length > 4 * 1024 * 1024
  ) {
    throw new Error(
      `Fail untuk skrip pengekstrak sendiri .${targetFormat} dihadkan kepada 4 MB bagi keserasian Windows.`
    );
  }

  const inputExt = detectExtLower(originalFilename) || 'bin';
  const baseName = sanitizeBaseName(opts.customName || originalFilename, 'converted_file');
  const { id, jobDir } = createJobDir();
  const logs: string[] = [];
  const log = (lvl: string, msg: string) => logs.push(`[${lvl}] ${msg}`);

  log('INFO', `Memulakan penukaran universal: ${originalFilename} -> .${targetFormat}`);

  let outputFilename = '';
  let status: ConversionRecord['status'] = 'completed';
  let summary = '';
  let previewText: string | null = null;
  let metadata: ConversionRecord['metadata'] = {};

  if (targetFormat === 'bin') {
    const mode = opts.binMode === 'container' ? 'container' : 'raw';
    const res = buildBinOutput(buffer, originalFilename, mode);
    outputFilename = `${baseName}.bin`;
    fs.writeFileSync(resolveConfinedPath(jobDir, outputFilename), res.buffer);
    const hexSample = Array.from(res.buffer.subarray(0, 96))
      .map((b) => b.toString(16).toUpperCase().padStart(2, '0'))
      .join(' ');
    previewText = [
      `Mod Binari : ${mode === 'container' ? 'Kontena Ber-header R2EB' : 'Mentah (Raw Bit-for-Bit)'}`,
      `Saiz Output: ${res.buffer.length} bait`,
      `SHA-256    : ${res.sha256}`,
      ``,
      `Pratonton Hex (96 bait pertama):`,
      hexSample,
    ].join('\n');
    summary = `Fail binari .bin siap (${mode === 'container' ? 'kontena R2EB' : 'raw'}, ${res.buffer.length} bait).`;
    metadata = { binMode: mode, sha256: res.sha256 };
    log('OK', `Fail .bin dijana dengan SHA-256: ${res.sha256.slice(0, 16)}...`);
  } else if (targetFormat === 'luac') {
    const res = buildLua53BytecodeChunk(buffer, originalFilename);
    outputFilename = `${baseName}.luac`;
    fs.writeFileSync(resolveConfinedPath(jobDir, outputFilename), res.buffer);
    const sigHex = Array.from(res.buffer.subarray(0, 16))
      .map((b) => b.toString(16).toUpperCase().padStart(2, '0'))
      .join(' ');
    previewText = [
      `Format     : Lua 5.3 Compiled Binary Chunk (\\x1bLua v5.3)`,
      `Fail Sumber: ${originalFilename} (${buffer.length} bait)`,
      `SHA-256    : ${res.sha256}`,
      `Header Hex : ${sigHex}`,
      ``,
      `Cara muat dalam Lua 5.3:`,
      `  local data = loadfile("${outputFilename}")()`,
    ].join('\n');
    summary = `Fail bytecode Lua 5.3 (.luac) tulen siap dijana (mengembalikan data asal apabila dimuatkan).`;
    metadata = { luaVersion: '5.3', sha256: res.sha256 };
    log('OK', `Chunk Lua 5.3 (.luac) siap: ${outputFilename}`);
  } else if (targetFormat === 'bat' || targetFormat === 'cmd') {
    const res = buildWindowsBatchScript(buffer, originalFilename, targetFormat);
    outputFilename = `${baseName}.${targetFormat}`;
    fs.writeFileSync(resolveConfinedPath(jobDir, outputFilename), res.content, 'utf8');
    previewText = res.content.slice(0, 1800);
    summary = `Skrip Windows .${targetFormat} pengekstrak sendiri (CRLF + certutil + SHA-256) siap digunakan.`;
    metadata = { sha256: res.sha256, lineEnding: 'CRLF' };
    log('OK', `Skrip .${targetFormat} dijana (${res.content.length} aksara).`);
  } else if (targetFormat === 'ps1') {
    const res = buildPowerShellScript(buffer, originalFilename);
    outputFilename = `${baseName}.ps1`;
    fs.writeFileSync(resolveConfinedPath(jobDir, outputFilename), res.content, 'utf8');
    previewText = res.content.replace(/^\uFEFF/, '').slice(0, 1800);
    summary = `Skrip PowerShell .ps1 (UTF-8 BOM + Base64 + semakan Get-FileHash SHA-256) siap digunakan.`;
    metadata = { sha256: res.sha256, encoding: 'UTF-8 BOM' };
    log('OK', `Skrip .ps1 dijana (${res.content.length} aksara).`);
  } else if (targetFormat === 'msi') {
    const sha256 = crypto.createHash('sha256').update(buffer).digest('hex').toUpperCase();
    const manifest = buildWixMsiManifest(baseName, originalFilename, sha256);
    const outZip = new AdmZip();
    outZip.addFile(`payload/${path.basename(originalFilename)}`, buffer);
    outZip.addFile('product.wxs', Buffer.from(manifest.wxs, 'utf8'));
    outZip.addFile('build_msi.bat', Buffer.from(manifest.buildBat, 'utf8'));
    outZip.addFile('build_msi.sh', Buffer.from(manifest.buildSh, 'utf8'));
    outZip.addFile('README_MSI.txt', Buffer.from(manifest.readme, 'utf8'));

    outputFilename = `${baseName}_msi_installer_package.zip`;
    outZip.writeZip(resolveConfinedPath(jobDir, outputFilename));
    status = 'package_ready';
    previewText = manifest.wxs;
    summary = `Pakej pembina MSI (WiX Toolset v4 product.wxs + payload + build_msi.bat) sedia dikompil.`;
    metadata = { sha256, wixVersion: 'v4' };
    log('WARN', 'Alat kompil WiX/wixl tiada di pelayan Linux ini — pakej sumber WiX v4 MSI lengkap dijana.');
    log('OK', `Pakej siap: ${outputFilename}`);
  }

  const outPath = resolveConfinedPath(jobDir, outputFilename);
  const stat = fs.statSync(outPath);

  const record: ConversionRecord = {
    id,
    category: opts.categoryOverride || 'universal',
    inputFilename: originalFilename,
    inputFormat: inputExt,
    outputFilename,
    outputFormat: targetFormat,
    outputSizeBytes: stat.size,
    status,
    summary,
    logs,
    previewText,
    metadata,
    createdAt: new Date().toISOString(),
  };

  saveConversionRecord(record);
  return record;
}

// --- Built-in Sample Generator for Quick End-to-End Testing ---

export function createSampleConverterFile(
  category: 'app' | 'image' | 'file' | 'disk' | 'universal'
): { filename: string; buffer: Buffer } {
  if (category === 'app') {
    const zip = new AdmZip();
    zip.addFile(
      'main.py',
      Buffer.from(`print("Hello dari sampel Multi App Converter!")\n`, 'utf8')
    );
    zip.addFile('index.html', Buffer.from(`<h1>Sampel Aplikasi Web</h1>`, 'utf8'));
    zip.addFile('README.md', Buffer.from(`# Sampel App\n`, 'utf8'));
    return { filename: 'sample_app.zip', buffer: zip.toBuffer() };
  }
  if (category === 'image') {
    // Generate a crisp 80x40 geometric PCB emblem BMP synchronously via sharp
    throw new Error('Gunakan helper async untuk sampel imej.');
  }
  if (category === 'disk') {
    // Minimal real ISO9660 image containing valid Primary Volume Descriptor at sector 16 (0x8000)
    const iso = Buffer.alloc(64 * 2048); // 128 KB valid ISO9660 image
    iso[0x8000] = 0x01; // Primary Volume Descriptor
    iso.write('CD001', 0x8001, 'ascii');
    iso[0x8006] = 0x01; // version
    iso.write('LINUX_REPOTOEXE'.padEnd(32, ' '), 0x8008, 'ascii');
    iso.write('REPOTOEXE_DEMO_ISO'.padEnd(32, ' '), 0x8028, 'ascii');
    iso.writeUInt32LE(64, 0x8050);
    iso.writeUInt32BE(64, 0x8054);
    iso.writeUInt16LE(1, 0x8078);
    iso.writeUInt16BE(1, 0x807a);
    iso.writeUInt16LE(1, 0x807c);
    iso.writeUInt16BE(1, 0x807e);
    iso.writeUInt16LE(2048, 0x8080);
    iso.writeUInt16BE(2048, 0x8082);
    // Terminator Volume Descriptor at sector 17 (0x8800)
    iso[0x8800] = 0xff;
    iso.write('CD001', 0x8801, 'ascii');
    iso[0x8806] = 0x01;
    // Sample file content marker at sector 20
    iso.write('RepoToExe Builder ISO9660 Sample Payload - RazifApps™@Nasadef®', 20 * 2048, 'utf8');
    return { filename: 'sample_boot_disk.iso', buffer: iso };
  }
  if (category === 'universal') {
    const content = [
      '# Sampel Konfigurasi Universal Converter',
      'app=RepoToExe Builder',
      'author=RazifApps™@Nasadef®',
      'message=Hello daripada fail sampel universal!',
      '',
    ].join('\n');
    return { filename: 'sample_payload.txt', buffer: Buffer.from(content, 'utf8') };
  }
  const csv = [
    'Ref,Part Number,Description,Qty,Footprint,Manufacturer',
    'U1,ESP32-WROOM-32,WiFi/BLE MCU Module,1,SMD-38,Espressif',
    'R1,RC0603FR-0710KL,Resistor 10k 1%,4,0603,Yageo',
    'C1,CC0603KRX7R9BB104,Ceramic Capacitor 100nF,6,0603,Yageo',
    'D1,LED-BLUE-0603,Indicator LED Blue,2,0603,Lite-On',
    'J1,USB-C-16P,USB Type-C Receptacle,1,SMD-16,Korean Hroparts',
  ].join('\n');
  return { filename: 'senarai_komponen_pcb.txt', buffer: Buffer.from(csv, 'utf8') };
}

export async function createSampleImageBuffer(): Promise<{ filename: string; buffer: Buffer }> {
  const svgLogo = `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="90" viewBox="0 0 160 90">
    <rect width="160" height="90" fill="#ffffff"/>
    <rect x="10" y="10" width="140" height="70" fill="none" stroke="#000000" stroke-width="4"/>
    <circle cx="42" cy="45" r="18" fill="#000000"/>
    <circle cx="42" cy="45" r="8" fill="#ffffff"/>
    <rect x="74" y="28" width="60" height="10" fill="#000000"/>
    <rect x="74" y="46" width="42" height="10" fill="#000000"/>
    <line x1="74" y1="66" x2="134" y2="66" stroke="#000000" stroke-width="3"/>
  </svg>`;
  const buffer = await sharp(Buffer.from(svgLogo)).jpeg({ quality: 92 }).toBuffer();
  return { filename: 'logo_pcb_sample.jpg', buffer };
}

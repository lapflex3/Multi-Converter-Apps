import type { BundleMode, ConsoleMode, ProjectKind } from '../types/builder';

export interface ValidationResult {
  valid: boolean;
  error?: string;
  normalized?: string;
}

export interface DetectionResult {
  rootRelativePath: string;
  projectKind: ProjectKind;
  entryPoints: string[];
  recommendedEntryPoint: string;
  recommendedOutputName: string;
  hasRequirementsTxt: boolean;
  hasPyprojectToml: boolean;
  hasPackageJson: boolean;
  warnings: string[];
  sampleFiles: string[];
}

export interface CommandBuildInput {
  projectKind: ProjectKind;
  entryPoint: string;
  outputName: string;
  bundleMode: BundleMode;
  consoleMode: ConsoleMode;
  outputDir: string;
  iconPath?: string | null;
}

export interface CommandBuildOutput {
  tool: 'pyinstaller' | 'pkg' | 'none';
  executable: string;
  args: string[];
  displayCommand: string;
}

const PYTHON_PRIORITY_ENTRIES = [
  'main.py',
  'app.py',
  'gui.py',
  'run.py',
  'cli.py',
  '__main__.py',
  'start.py',
  'server.py',
  'launcher.py',
];

const NODE_PRIORITY_ENTRIES = [
  'index.js',
  'main.js',
  'app.js',
  'cli.js',
  'src/index.js',
  'dist/index.js',
  'server.js',
];

const IGNORED_PATH_SEGMENTS = new Set([
  '.git',
  'node_modules',
  '__pycache__',
  '.venv',
  'venv',
  'dist',
  'build',
  '.idea',
  '.vscode',
  '.pytest_cache',
  '__MACOSX',
]);

export function validateGithubUrl(raw: string): ValidationResult {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { valid: false, error: 'Sila masukkan pautan repositori GitHub.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      valid: false,
      error: 'Format URL tidak sah. Contoh sah: https://github.com/pengguna/nama-repo',
    };
  }

  if (parsed.protocol !== 'https:') {
    return {
      valid: false,
      error: 'Hanya pautan HTTPS GitHub dibenarkan (contoh: https://github.com/pengguna/repo).',
    };
  }

  const hostname = parsed.hostname.toLowerCase();
  if (hostname !== 'github.com' && hostname !== 'www.github.com') {
    return {
      valid: false,
      error: 'URL mesti menghala ke github.com sahaja untuk keselamatan.',
    };
  }

  if (parsed.username || parsed.password) {
    return {
      valid: false,
      error: 'URL tidak boleh mengandungi kelayakan log masuk terbenam.',
    };
  }

  const parts = parsed.pathname
    .split('/')
    .map((p) => p.trim())
    .filter(Boolean);

  if (parts.length < 2) {
    return {
      valid: false,
      error: 'Sertakan nama pemilik dan repositori. Contoh: https://github.com/owner/repo',
    };
  }

  const owner = parts[0];
  const repoRaw = parts[1].replace(/\.git$/i, '');
  const validSegment = /^[a-zA-Z0-9._-]+$/;

  if (!validSegment.test(owner) || !validSegment.test(repoRaw) || repoRaw === '.' || repoRaw === '..') {
    return {
      valid: false,
      error: 'Nama pemilik atau repositori mengandungi aksara tidak sah.',
    };
  }

  const normalized = `https://github.com/${owner}/${repoRaw}.git`;
  return { valid: true, normalized };
}

export function extractRepoNameFromGithubUrl(raw: string): string {
  const result = validateGithubUrl(raw);
  if (!result.valid || !result.normalized) return 'RepoApp';
  const parts = new URL(result.normalized).pathname.split('/').filter(Boolean);
  const repo = (parts[1] || 'RepoApp').replace(/\.git$/i, '');
  return normalizeOutputName(repo).stem;
}

export function normalizeOutputName(raw: string): {
  stem: string;
  exeFilename: string;
  valid: boolean;
  error?: string;
} {
  const withoutExe = raw.trim().replace(/\.exe$/i, '');
  if (!withoutExe) {
    return {
      stem: 'MyApp',
      exeFilename: 'MyApp.exe',
      valid: false,
      error: 'Nama fail output .exe tidak boleh kosong.',
    };
  }

  if (withoutExe.includes('..') || /[/\\:*?"<>|\0]/.test(withoutExe)) {
    return {
      stem: 'MyApp',
      exeFilename: 'MyApp.exe',
      valid: false,
      error: 'Nama output mengandungi aksara yang tidak dibenarkan dalam nama fail Windows.',
    };
  }

  const cleaned = withoutExe
    .replace(/[^a-zA-Z0-9._ -]/g, '')
    .trim()
    .replace(/\s+/g, '_')
    .slice(0, 64);

  if (!cleaned) {
    return {
      stem: 'MyApp',
      exeFilename: 'MyApp.exe',
      valid: false,
      error: 'Gunakan huruf atau nombor untuk nama output .exe.',
    };
  }

  return {
    stem: cleaned,
    exeFilename: `${cleaned}.exe`,
    valid: true,
  };
}

export function validateOutputDir(raw: string): ValidationResult {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { valid: true, normalized: './dist_output' };
  }

  if (trimmed.includes('\0')) {
    return { valid: false, error: 'Laluan folder output tidak sah.' };
  }

  const segments = trimmed.replace(/\\/g, '/').split('/');
  if (segments.some((seg) => seg === '..')) {
    return {
      valid: false,
      error: 'Folder output tidak boleh menggunakan segmen navigasi induk (..).',
    };
  }

  return { valid: true, normalized: trimmed };
}

export function validateIconFilename(filename: string): ValidationResult {
  const trimmed = filename.trim();
  if (!trimmed) {
    return { valid: true, normalized: '' };
  }
  if (!/\.ico$/i.test(trimmed)) {
    return {
      valid: false,
      error: 'Fail ikon mestilah berformat .ico (contoh: app_icon.ico).',
    };
  }
  return { valid: true, normalized: trimmed };
}

export function validateEntryPoint(entryPoint: string, projectKind: ProjectKind): ValidationResult {
  const trimmed = entryPoint.trim().replace(/\\/g, '/');
  if (!trimmed) {
    return {
      valid: false,
      error: 'Tiada entry point dipilih. Sila pilih fail utama projek (contoh: main.py atau app.py).',
    };
  }

  if (trimmed.includes('\0') || trimmed.startsWith('/') || trimmed.split('/').includes('..')) {
    return {
      valid: false,
      error: 'Laluan entry point tidak sah.',
    };
  }

  if (projectKind === 'python' && !/\.(py|pyw)$/i.test(trimmed)) {
    return {
      valid: false,
      error: 'Entry point projek Python biasanya berakhir dengan .py atau .pyw.',
    };
  }

  return { valid: true, normalized: trimmed };
}

function normalizePosix(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\.?\//, '').replace(/\/+$/, '');
}

function shouldIgnorePath(p: string): boolean {
  const segments = normalizePosix(p).split('/');
  return segments.some((seg) => IGNORED_PATH_SEGMENTS.has(seg));
}

export function detectProjectRoot(rawFiles: string[]): string {
  const cleaned = rawFiles
    .map(normalizePosix)
    .filter((f) => f && !f.startsWith('__MACOSX/') && !f.endsWith('/.DS_Store') && f !== '.DS_Store');

  if (cleaned.length === 0) return '';

  const topSegments = new Set<string>();
  let hasTopLevelFile = false;

  for (const file of cleaned) {
    const parts = file.split('/');
    if (parts.length === 1) {
      hasTopLevelFile = true;
      break;
    }
    topSegments.add(parts[0]);
  }

  if (!hasTopLevelFile && topSegments.size === 1) {
    const rootCandidate = [...topSegments][0];
    // Handle doubly nested archive folders cleanly (e.g. repo-main/app/)
    const stripped = cleaned.map((f) => f.slice(rootCandidate.length + 1));
    const deeper = detectProjectRoot(stripped);
    return deeper ? `${rootCandidate}/${deeper}` : rootCandidate;
  }

  return '';
}

export function detectProjectFromFiles(
  rawFiles: string[],
  packageJsonContent?: string | null,
  fallbackName = 'RepoApp'
): DetectionResult {
  const normalizedAll = rawFiles
    .map(normalizePosix)
    .filter((f) => f && !shouldIgnorePath(f));

  const rootRelativePath = detectProjectRoot(normalizedAll);
  const relativeFiles = normalizedAll.map((f) =>
    rootRelativePath && f.startsWith(`${rootRelativePath}/`)
      ? f.slice(rootRelativePath.length + 1)
      : f
  );

  const lowerSet = new Map<string, string>();
  for (const f of relativeFiles) {
    lowerSet.set(f.toLowerCase(), f);
  }

  const hasRequirementsTxt = lowerSet.has('requirements.txt');
  const hasPyprojectToml = lowerSet.has('pyproject.toml');
  const hasPackageJson = lowerSet.has('package.json');

  const pyFiles = relativeFiles
    .filter((f) => /\.(py|pyw)$/i.test(f))
    .sort((a, b) => {
      const aDepth = a.split('/').length;
      const bDepth = b.split('/').length;
      if (aDepth !== bDepth) return aDepth - bDepth;
      return a.localeCompare(b);
    });

  const jsFiles = relativeFiles
    .filter((f) => /\.(js|mjs|cjs)$/i.test(f) && !/\.config\./i.test(f))
    .sort((a, b) => {
      const aDepth = a.split('/').length;
      const bDepth = b.split('/').length;
      if (aDepth !== bDepth) return aDepth - bDepth;
      return a.localeCompare(b);
    });

  let parsedPkg: Record<string, unknown> | null = null;
  if (packageJsonContent) {
    try {
      const obj = JSON.parse(packageJsonContent);
      if (obj && typeof obj === 'object') {
        parsedPkg = obj as Record<string, unknown>;
      }
    } catch {
      parsedPkg = null;
    }
  }

  const warnings: string[] = [];
  let projectKind: ProjectKind = 'unknown';
  let entryPoints: string[] = [];
  let recommendedEntryPoint = '';

  const deps = {
    ...(typeof parsedPkg?.dependencies === 'object' && parsedPkg?.dependencies
      ? (parsedPkg.dependencies as Record<string, unknown>)
      : {}),
    ...(typeof parsedPkg?.devDependencies === 'object' && parsedPkg?.devDependencies
      ? (parsedPkg.devDependencies as Record<string, unknown>)
      : {}),
  };
  const isElectronApp = 'electron' in deps;

  if (pyFiles.length > 0 || hasRequirementsTxt || hasPyprojectToml) {
    projectKind = 'python';
    entryPoints = [...pyFiles];

    for (const candidate of PYTHON_PRIORITY_ENTRIES) {
      const exact = pyFiles.find((f) => f.toLowerCase() === candidate);
      if (exact) {
        recommendedEntryPoint = exact;
        break;
      }
    }
    if (!recommendedEntryPoint) {
      recommendedEntryPoint =
        pyFiles.find((f) => f.split('/').length === 1) || pyFiles[0] || '';
    }
    if (!recommendedEntryPoint) {
      warnings.push(
        'Fail konfigurasi Python ditemui, tetapi tiada fail .py utama dapat dikesan secara automatik.'
      );
    }
  } else if (hasPackageJson) {
    projectKind = isElectronApp ? 'electron' : 'nodejs';
    const pkgEntries: string[] = [];

    if (typeof parsedPkg?.main === 'string') {
      const cleanedMain = normalizePosix(parsedPkg.main);
      if (cleanedMain) pkgEntries.push(cleanedMain);
    }
    if (typeof parsedPkg?.bin === 'string') {
      const cleanedBin = normalizePosix(parsedPkg.bin);
      if (cleanedBin && !pkgEntries.includes(cleanedBin)) pkgEntries.push(cleanedBin);
    } else if (parsedPkg?.bin && typeof parsedPkg.bin === 'object') {
      for (const val of Object.values(parsedPkg.bin as Record<string, unknown>)) {
        if (typeof val === 'string') {
          const cleanedBin = normalizePosix(val);
          if (cleanedBin && !pkgEntries.includes(cleanedBin)) pkgEntries.push(cleanedBin);
        }
      }
    }

    for (const f of jsFiles) {
      if (!pkgEntries.includes(f)) pkgEntries.push(f);
    }

    entryPoints = pkgEntries;

    for (const candidate of NODE_PRIORITY_ENTRIES) {
      const match = entryPoints.find((f) => f.toLowerCase() === candidate);
      if (match) {
        recommendedEntryPoint = match;
        break;
      }
    }
    if (!recommendedEntryPoint) {
      recommendedEntryPoint = entryPoints[0] || 'index.js';
    }

    if (isElectronApp) {
      warnings.push(
        'Amaran: Projek ini bukan projek Python, tetapi aplikasi Electron. Gunakan electron-builder untuk membina pemasang desktop .exe yang lengkap.'
      );
    } else {
      warnings.push(
        'Amaran: Projek ini bukan projek Python (package.json dikesan). Pembinaan asas menggunakan Node.js pkg akan digunakan; pastikan dependensi natif serasi.'
      );
    }
  } else {
    projectKind = 'unknown';
    entryPoints = [...relativeFiles].slice(0, 30);
    recommendedEntryPoint = '';
    warnings.push(
      'Jenis projek tidak dapat dikenal pasti. Pastikan repositori mengandungi fail Python (.py) atau package.json.'
    );
  }

  let outputBase = fallbackName;
  if (rootRelativePath) {
    const parts = rootRelativePath.split('/');
    outputBase = parts[0].replace(/-(main|master|dev)$/i, '') || fallbackName;
  } else if (typeof parsedPkg?.name === 'string' && parsedPkg.name.trim()) {
    outputBase = parsedPkg.name.replace(/^@[^/]+\//, '');
  }

  const recommendedOutputName = normalizeOutputName(outputBase).stem;

  return {
    rootRelativePath,
    projectKind,
    entryPoints,
    recommendedEntryPoint,
    recommendedOutputName,
    hasRequirementsTxt,
    hasPyprojectToml,
    hasPackageJson,
    warnings,
    sampleFiles: relativeFiles.slice(0, 20),
  };
}

function quoteDisplayArg(arg: string): string {
  if (/[\s"'()&|<>]/.test(arg)) {
    return `"${arg.replace(/"/g, '\\"')}"`;
  }
  return arg;
}

export function buildCommandArgs(input: CommandBuildInput): CommandBuildOutput {
  const { stem, exeFilename } = normalizeOutputName(input.outputName);
  const outDir = input.outputDir.trim() || './dist_output';
  const entry = input.entryPoint.trim();

  if (input.projectKind === 'python') {
    const args: string[] = [
      input.bundleMode === 'onefile' ? '--onefile' : '--onedir',
      input.consoleMode === 'windowed' ? '--noconsole' : '--console',
      '--noconfirm',
      '--clean',
      '--name',
      stem,
      '--distpath',
      outDir,
    ];

    if (input.iconPath && input.iconPath.trim()) {
      args.push('--icon', input.iconPath.trim());
    }

    args.push(entry);

    return {
      tool: 'pyinstaller',
      executable: 'pyinstaller',
      args,
      displayCommand: ['pyinstaller', ...args.map(quoteDisplayArg)].join(' '),
    };
  }

  if (input.projectKind === 'nodejs' || input.projectKind === 'electron') {
    const outPath = `${outDir.replace(/\/+$/, '')}/${exeFilename}`;
    const args = [entry, '--targets', 'node18-win-x64', '--output', outPath];
    return {
      tool: 'pkg',
      executable: 'pkg',
      args,
      displayCommand: ['npx pkg', ...args.map(quoteDisplayArg)].join(' '),
    };
  }

  return {
    tool: 'none',
    executable: '',
    args: [],
    displayCommand: '# Jenis projek tidak disokong untuk binaan automatik.',
  };
}

export function generatePyInstallerSpec(input: CommandBuildInput): string {
  const { stem } = normalizeOutputName(input.outputName);
  const entryEscaped = input.entryPoint.replace(/\\/g, '/').replace(/'/g, "\\'");
  const iconValue =
    input.iconPath && input.iconPath.trim()
      ? `'${input.iconPath.replace(/\\/g, '/').replace(/'/g, "\\'")}'`
      : 'None';
  const isConsole = input.consoleMode === 'console' ? 'True' : 'False';
  const isOneFile = input.bundleMode === 'onefile';

  if (isOneFile) {
    return `# -*- mode: python ; coding: utf-8 -*-
# Dijana oleh RepoToExe Builder (RazifApps™@Nasadef®)

a = Analysis(
    ['${entryEscaped}'],
    pathex=[],
    binaries=[],
    datas=[],
    hiddenimports=[],
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=[],
    noarchive=False,
    optimize=0,
)
pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    a.binaries,
    a.datas,
    [],
    name='${stem}',
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=True,
    upx_exclude=[],
    runtime_tmpdir=None,
    console=${isConsole},
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
    icon=${iconValue},
)
`;
  }

  return `# -*- mode: python ; coding: utf-8 -*-
# Dijana oleh RepoToExe Builder (RazifApps™@Nasadef®)

a = Analysis(
    ['${entryEscaped}'],
    pathex=[],
    binaries=[],
    datas=[],
    hiddenimports=[],
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=[],
    noarchive=False,
    optimize=0,
)
pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name='${stem}',
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=True,
    console=${isConsole},
    icon=${iconValue},
)
coll = COLLECT(
    exe,
    a.binaries,
    a.datas,
    strip=False,
    upx=True,
    upx_exclude=[],
    name='${stem}',
)
`;
}

export function generateBuildScripts(input: CommandBuildInput): {
  bat: string;
  sh: string;
} {
  const cmd = buildCommandArgs(input);
  const { exeFilename } = normalizeOutputName(input.outputName);

  if (cmd.tool === 'pkg') {
    const bat = `@echo off
setlocal
echo [RepoToExe Builder] Membina ${exeFilename} menggunakan Node.js pkg...
call npm install --no-audit --no-fund
call ${cmd.displayCommand}
if errorlevel 1 (
  echo [RALAT] Pembinaan gagal. Pastikan pakej 'pkg' tersedia.
  exit /b 1
)
echo [SELESAI] Fail output tersedia di ${input.outputDir || './dist_output'}
pause
`;
    const sh = `#!/usr/bin/env bash
set -euo pipefail
echo "[RepoToExe Builder] Membina ${exeFilename} menggunakan Node.js pkg..."
npm install --no-audit --no-fund
${cmd.displayCommand}
echo "[SELESAI] Fail output tersedia di ${input.outputDir || './dist_output'}"
`;
    return { bat, sh };
  }

  const bat = `@echo off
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
echo [INFO] Menjalankan: ${cmd.displayCommand}
${cmd.displayCommand}
if errorlevel 1 (
  echo [RALAT] Pembinaan .exe gagal.
  exit /b 1
)
echo [SELESAI] Fail output tersedia di ${input.outputDir || './dist_output'}
pause
`;

  const sh = `#!/usr/bin/env bash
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
echo "[INFO] Menjalankan: ${cmd.displayCommand}"
${cmd.displayCommand}
echo "[SELESAI] Fail output tersedia di ${input.outputDir || './dist_output'}"
`;

  return { bat, sh };
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(2)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

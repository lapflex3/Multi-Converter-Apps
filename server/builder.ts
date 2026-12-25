import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { spawn, type ChildProcess } from 'child_process';
import AdmZip from 'adm-zip';
import type {
  BuildArtifactFile,
  BuildConfig,
  BuildRecord,
  BuildStatus,
} from '../src/types/builder.js';
import {
  buildCommandArgs,
  generateBuildScripts,
  generatePyInstallerSpec,
  normalizeOutputName,
  validateEntryPoint,
  validateOutputDir,
} from '../src/utils/builderLogic.js';
import { detectEnvironment } from './env.js';
import {
  appendAuditLog,
  DEFAULT_OUTPUT_DIR,
  ICONS_DIR,
  loadStore,
  saveStore,
} from './store.js';
import {
  analyzeWorkspaceDirectory,
  getWorkspacePath,
  resolveConfinedPath,
} from './workspace.js';

type StreamListener = (event: {
  type: 'log' | 'status' | 'artifacts' | 'done';
  line?: string;
  status?: BuildStatus;
  artifacts?: BuildArtifactFile[];
  record?: BuildRecord;
}) => void;

const activeProcesses = new Map<string, ChildProcess>();
const listeners = new Map<string, Set<StreamListener>>();

function timestampPrefix(): string {
  return new Date().toISOString().slice(11, 19);
}

function formatLine(level: 'INFO' | 'WARN' | 'ERR' | 'OUT' | 'OK', text: string): string {
  return `[${timestampPrefix()}] [${level}] ${text}`;
}

export function getBuildOutputDir(buildId: string): string {
  if (!/^[a-f0-9-]{8,64}$/i.test(buildId)) {
    throw new Error('ID binaan tidak sah.');
  }
  return resolveConfinedPath(DEFAULT_OUTPUT_DIR, buildId);
}

export function subscribeToBuild(buildId: string, listener: StreamListener): () => void {
  let set = listeners.get(buildId);
  if (!set) {
    set = new Set();
    listeners.set(buildId, set);
  }
  set.add(listener);
  return () => {
    set?.delete(listener);
    if (set && set.size === 0) {
      listeners.delete(buildId);
    }
  };
}

function emit(
  buildId: string,
  payload: Parameters<StreamListener>[0]
): void {
  const set = listeners.get(buildId);
  if (!set) return;
  for (const fn of set) {
    try {
      fn(payload);
    } catch {
      // ignore closed listeners
    }
  }
}

function collectArtifacts(outputDir: string): BuildArtifactFile[] {
  if (!fs.existsSync(outputDir)) return [];
  const files: BuildArtifactFile[] = [];
  const entries = fs.readdirSync(outputDir, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const full = path.join(outputDir, entry.name);
    const stat = fs.statSync(full);
    let kind: BuildArtifactFile['kind'] = 'manifest';
    if (/\.exe$/i.test(entry.name)) kind = 'executable';
    else if (/\.spec$/i.test(entry.name)) kind = 'spec';
    else if (/\.(bat|sh)$/i.test(entry.name)) kind = 'script';
    else if (/\.zip$/i.test(entry.name)) kind = 'archive';
    files.push({ name: entry.name, sizeBytes: stat.size, kind });
  }
  return files;
}

function persistBuildUpdate(record: BuildRecord): void {
  const store = loadStore();
  const idx = store.builds.findIndex((b) => b.id === record.id);
  if (idx >= 0) {
    store.builds[idx] = record;
  } else {
    store.builds.unshift(record);
  }
  if (store.builds.length > 100) {
    store.builds = store.builds.slice(0, 100);
  }
  saveStore(store);
}

function pushLog(record: BuildRecord, level: 'INFO' | 'WARN' | 'ERR' | 'OUT' | 'OK', text: string) {
  const lines = text.replace(/\r/g, '').split('\n');
  for (const l of lines) {
    if (!l.trim()) continue;
    const formatted = formatLine(level, l);
    record.logs.push(formatted);
    emit(record.id, { type: 'log', line: formatted });
  }
}

function createArtifactBundleZip(
  sourceRoot: string,
  buildOutDir: string,
  bundleFilename: string
): void {
  const zip = new AdmZip();

  // Add generated scripts, specs, manifests, and executables from buildOutDir
  if (fs.existsSync(buildOutDir)) {
    for (const entry of fs.readdirSync(buildOutDir, { withFileTypes: true })) {
      if (entry.isFile() && entry.name !== bundleFilename) {
        zip.addLocalFile(path.join(buildOutDir, entry.name));
      }
    }
  }

  // Add compact source snapshot under project_source/
  if (fs.existsSync(sourceRoot)) {
    const addDir = (absDir: string, zipPrefix: string) => {
      for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
        if (
          entry.name === '.git' ||
          entry.name === 'node_modules' ||
          entry.name === '__pycache__' ||
          entry.name === 'dist' ||
          entry.name === 'build'
        ) {
          continue;
        }
        const abs = path.join(absDir, entry.name);
        const target = zipPrefix ? `${zipPrefix}/${entry.name}` : entry.name;
        if (entry.isDirectory()) {
          addDir(abs, target);
        } else if (entry.isFile()) {
          const stat = fs.statSync(abs);
          if (stat.size <= 10 * 1024 * 1024) {
            zip.addLocalFile(abs, path.dirname(target) === '.' ? '' : path.dirname(target));
          }
        }
      }
    };
    addDir(sourceRoot, 'project_source');
  }

  zip.writeZip(path.join(buildOutDir, bundleFilename));
}

export async function startBuildJob(config: BuildConfig): Promise<BuildRecord> {
  const nameCheck = normalizeOutputName(config.outputName);
  if (!nameCheck.valid) {
    throw new Error(nameCheck.error || 'Nama output .exe tidak sah.');
  }

  const outDirCheck = validateOutputDir(config.outputDir);
  if (!outDirCheck.valid) {
    throw new Error(outDirCheck.error || 'Folder output tidak sah.');
  }

  const entryCheck = validateEntryPoint(config.entryPoint, config.projectKind);
  if (!entryCheck.valid) {
    throw new Error(entryCheck.error || 'Entry point tidak sah.');
  }

  const workspacePath = getWorkspacePath(config.workspaceId);
  if (!fs.existsSync(workspacePath)) {
    throw new Error('Ruang kerja projek telah luput atau dipadam. Sila analisis semula projek.');
  }

  const analyzed = analyzeWorkspaceDirectory(
    config.workspaceId,
    workspacePath,
    config.sourceType,
    config.sourceLabel,
    config.projectName
  );
  const projectRoot = analyzed.rootRelativePath
    ? resolveConfinedPath(workspacePath, analyzed.rootRelativePath)
    : workspacePath;

  const entryAbs = resolveConfinedPath(projectRoot, entryCheck.normalized!);
  if (!fs.existsSync(entryAbs) || !fs.statSync(entryAbs).isFile()) {
    throw new Error(`Fail entry point tidak dijumpai dalam projek: ${entryCheck.normalized}`);
  }

  let verifiedIconPath: string | null = null;
  if (config.iconStoredPath) {
    const candidate = resolveConfinedPath(ICONS_DIR, path.basename(config.iconStoredPath));
    if (fs.existsSync(candidate) && /\.ico$/i.test(candidate)) {
      verifiedIconPath = candidate;
    }
  }

  const buildId = crypto.randomUUID();
  const buildOutDir = getBuildOutputDir(buildId);
  fs.mkdirSync(buildOutDir, { recursive: true });

  const commandPlan = buildCommandArgs({
    projectKind: config.projectKind,
    entryPoint: entryCheck.normalized!,
    outputName: nameCheck.stem,
    bundleMode: config.bundleMode,
    consoleMode: config.consoleMode,
    outputDir: outDirCheck.normalized || './dist_output',
    iconPath: verifiedIconPath ? config.iconFilename || 'icon.ico' : null,
  });

  const record: BuildRecord = {
    id: buildId,
    projectName: config.projectName || analyzed.projectName,
    sourceType: config.sourceType,
    sourceLabel: config.sourceLabel,
    projectKind: config.projectKind,
    entryPoint: entryCheck.normalized!,
    outputName: nameCheck.stem,
    exeFilename: nameCheck.exeFilename,
    bundleMode: config.bundleMode,
    consoleMode: config.consoleMode,
    outputDir: outDirCheck.normalized || './dist_output',
    status: 'running',
    command: commandPlan.displayCommand,
    logs: [],
    artifacts: [],
    startedAt: new Date().toISOString(),
    finishedAt: null,
    durationMs: null,
    exitCode: null,
    errorMessage: null,
    iconFilename: config.iconFilename || null,
  };

  persistBuildUpdate(record);

  const store = loadStore();
  appendAuditLog(
    store,
    'pengguna',
    'MULA_BINA',
    `Membina ${record.exeFilename} (${record.projectKind} · ${record.entryPoint})`
  );
  saveStore(store);

  // Run build asynchronously on next tick so API responds immediately
  setImmediate(() => {
    void runBuildProcess(record, projectRoot, buildOutDir, verifiedIconPath);
  });

  return record;
}

async function runBuildProcess(
  record: BuildRecord,
  projectRoot: string,
  buildOutDir: string,
  verifiedIconPath: string | null
): Promise<void> {
  const startedMs = Date.now();
  try {
    pushLog(record, 'INFO', `Memulakan RepoToExe Builder untuk ${record.exeFilename}...`);
    pushLog(record, 'INFO', `Sumber projek: ${record.sourceLabel}`);
    pushLog(record, 'INFO', `Jenis projek dikesan: ${record.projectKind.toUpperCase()}`);
    pushLog(record, 'INFO', `Entry point: ${record.entryPoint}`);
    pushLog(
      record,
      'INFO',
      `Mod: ${record.bundleMode === 'onefile' ? 'One-File (--onefile)' : 'One-Folder (--onedir)'} · ${
        record.consoleMode === 'windowed' ? 'Windowed (--noconsole)' : 'Console'
      }`
    );

    if (record.projectKind === 'nodejs' || record.projectKind === 'electron') {
      pushLog(
        record,
        'WARN',
        'Amaran: Projek ini bukan projek Python (package.json dikesan). Pembinaan .exe akan cuba menggunakan Node.js pkg / skrip pembinaan.'
      );
    }

    // Generate real build configuration files (.spec + .bat + .sh + manifest.json)
    const cmdInput = {
      projectKind: record.projectKind,
      entryPoint: record.entryPoint,
      outputName: record.outputName,
      bundleMode: record.bundleMode,
      consoleMode: record.consoleMode,
      outputDir: record.outputDir,
      iconPath: verifiedIconPath ? record.iconFilename || 'icon.ico' : null,
    };

    if (record.projectKind === 'python') {
      const specContent = generatePyInstallerSpec(cmdInput);
      const specFilename = `${record.outputName}.spec`;
      fs.writeFileSync(path.join(buildOutDir, specFilename), specContent, 'utf8');
      pushLog(record, 'OK', `Fail spesifikasi PyInstaller dijana: ${specFilename}`);
    }

    const scripts = generateBuildScripts(cmdInput);
    fs.writeFileSync(path.join(buildOutDir, 'build_exe.bat'), scripts.bat, 'utf8');
    fs.writeFileSync(path.join(buildOutDir, 'build_exe.sh'), scripts.sh, { encoding: 'utf8', mode: 0o755 });
    pushLog(record, 'OK', 'Skrip pembinaan automatik dijana: build_exe.bat & build_exe.sh');

    if (verifiedIconPath && fs.existsSync(verifiedIconPath)) {
      fs.copyFileSync(
        verifiedIconPath,
        path.join(buildOutDir, path.basename(record.iconFilename || 'icon.ico'))
      );
      pushLog(record, 'INFO', `Fail ikon disalin: ${record.iconFilename || 'icon.ico'}`);
    }

    const manifest = {
      generator: 'RepoToExe Builder',
      trademark: 'RazifApps™@Nasadef®',
      buildId: record.id,
      projectName: record.projectName,
      projectKind: record.projectKind,
      entryPoint: record.entryPoint,
      outputName: record.outputName,
      exeFilename: record.exeFilename,
      bundleMode: record.bundleMode,
      consoleMode: record.consoleMode,
      targetOutputDir: record.outputDir,
      command: record.command,
      createdAt: record.startedAt,
    };
    fs.writeFileSync(
      path.join(buildOutDir, 'build_manifest.json'),
      JSON.stringify(manifest, null, 2),
      'utf8'
    );

    const env = await detectEnvironment(false);
    pushLog(
      record,
      'INFO',
      `Persekitaran pelayan: ${env.platform} (${env.arch}) · Python: ${
        env.pythonVersion || 'tidak dijumpai'
      } · PyInstaller: ${env.pyinstallerVersion || 'belum dipasang'}`
    );

    const needsPyInstaller = record.projectKind === 'python';
    const needsPkg = record.projectKind === 'nodejs' || record.projectKind === 'electron';

    if (needsPyInstaller && !env.pyinstallerAvailable) {
      pushLog(
        record,
        'WARN',
        'PyInstaller belum dipasang pada hos pelayan ini, jadi fail binari .exe tidak boleh dikompil terus di sini.'
      );
      pushLog(
        record,
        'INFO',
        'Sila pasang PyInstaller menggunakan: pip install pyinstaller — atau muat turun pakej binaan (.spec + build_exe.bat + kod sumber) di bawah dan jalankan di Windows/PC tempatan anda.'
      );
      pushLog(record, 'INFO', `Arahan sebenar: ${record.command}`);

      const bundleName = `${record.outputName}_build_bundle.zip`;
      createArtifactBundleZip(projectRoot, buildOutDir, bundleName);
      pushLog(record, 'OK', `Pakej binaan lengkap siap dimuat turun: ${bundleName}`);

      record.status = 'artifact_ready';
      record.exitCode = 0;
      record.errorMessage = null;
      record.artifacts = collectArtifacts(buildOutDir);
      record.finishedAt = new Date().toISOString();
      record.durationMs = Date.now() - startedMs;
      persistBuildUpdate(record);
      emit(record.id, { type: 'artifacts', artifacts: record.artifacts });
      emit(record.id, { type: 'status', status: record.status });
      emit(record.id, { type: 'done', record });
      return;
    }

    if (needsPkg && !env.pkgAvailable) {
      pushLog(
        record,
        'WARN',
        'Alat Node.js pkg belum dipasang pada hos pelayan ini.'
      );
      pushLog(
        record,
        'INFO',
        'Untuk membina fail .exe dari projek Node.js, pasang dengan: npm install -g pkg — atau muat turun pakej skrip binaan di bawah.'
      );
      pushLog(record, 'INFO', `Arahan sebenar: ${record.command}`);

      const bundleName = `${record.outputName}_build_bundle.zip`;
      createArtifactBundleZip(projectRoot, buildOutDir, bundleName);
      pushLog(record, 'OK', `Pakej binaan Node.js siap dimuat turun: ${bundleName}`);

      record.status = 'artifact_ready';
      record.exitCode = 0;
      record.artifacts = collectArtifacts(buildOutDir);
      record.finishedAt = new Date().toISOString();
      record.durationMs = Date.now() - startedMs;
      persistBuildUpdate(record);
      emit(record.id, { type: 'artifacts', artifacts: record.artifacts });
      emit(record.id, { type: 'status', status: record.status });
      emit(record.id, { type: 'done', record });
      return;
    }

    if (record.projectKind === 'unknown') {
      throw new Error(
        'Jenis projek tidak disokong untuk binaan automatik. Pastikan fail .py atau package.json wujud.'
      );
    }

    // Real execution using spawn(..., { shell: false })
    const cmdSpec = buildCommandArgs({
      projectKind: record.projectKind,
      entryPoint: record.entryPoint,
      outputName: record.outputName,
      bundleMode: record.bundleMode,
      consoleMode: record.consoleMode,
      outputDir: buildOutDir,
      iconPath: verifiedIconPath,
    });

    const spawnArgs =
      cmdSpec.tool === 'pyinstaller'
        ? [
            ...cmdSpec.args.slice(0, -1),
            '--workpath',
            path.join(buildOutDir, '.work'),
            '--specpath',
            buildOutDir,
            cmdSpec.args[cmdSpec.args.length - 1],
          ]
        : cmdSpec.args;

    pushLog(record, 'INFO', `Menjalankan arahan: ${cmdSpec.executable} ${spawnArgs.join(' ')}`);

    await new Promise<void>((resolve, reject) => {
      const child = spawn(cmdSpec.executable, spawnArgs, {
        cwd: projectRoot,
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
      });

      activeProcesses.set(record.id, child);

      child.stdout.on('data', (chunk) => {
        pushLog(record, 'OUT', String(chunk));
        persistBuildUpdate(record);
      });
      child.stderr.on('data', (chunk) => {
        pushLog(record, 'OUT', String(chunk));
        persistBuildUpdate(record);
      });
      child.on('error', (err) => {
        activeProcesses.delete(record.id);
        reject(err);
      });
      child.on('close', (code) => {
        activeProcesses.delete(record.id);
        record.exitCode = code;
        if (record.status === 'cancelled') {
          resolve();
        } else if (code === 0) {
          resolve();
        } else {
          reject(new Error(`Proses pembinaan berakhir dengan kod ralat ${code}.`));
        }
      });
    });

    if (record.status === 'cancelled') {
      pushLog(record, 'WARN', 'Pembinaan telah dihentikan oleh pengguna.');
    } else {
      const bundleName = `${record.outputName}_build_bundle.zip`;
      createArtifactBundleZip(projectRoot, buildOutDir, bundleName);
      pushLog(record, 'OK', `Pembinaan berjaya! Artifak disimpan di ${buildOutDir}`);
      record.status = 'completed';
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Ralat tidak diketahui semasa pembinaan.';
    if (record.status !== 'cancelled') {
      record.status = 'failed';
      record.errorMessage = msg;
      pushLog(record, 'ERR', msg);
    }
  } finally {
    record.artifacts = collectArtifacts(buildOutDir);
    record.finishedAt = new Date().toISOString();
    record.durationMs = Date.now() - startedMs;
    persistBuildUpdate(record);
    emit(record.id, { type: 'artifacts', artifacts: record.artifacts });
    emit(record.id, { type: 'status', status: record.status });
    emit(record.id, { type: 'done', record });
  }
}

export function cancelBuildJob(buildId: string): boolean {
  const proc = activeProcesses.get(buildId);
  const store = loadStore();
  const record = store.builds.find((b) => b.id === buildId);
  if (!record) return false;

  if (proc) {
    record.status = 'cancelled';
    pushLog(record, 'WARN', 'Isyarat pembatalan dihantar kepada proses pembinaan...');
    persistBuildUpdate(record);
    emit(buildId, { type: 'status', status: 'cancelled' });
    try {
      proc.kill('SIGTERM');
    } catch {
      // ignore
    }
    return true;
  }
  return false;
}

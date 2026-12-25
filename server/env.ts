import { spawn } from 'child_process';
import type { EnvironmentInfo } from '../src/types/builder.js';
import { DEFAULT_OUTPUT_DIR, WORKSPACES_DIR } from './store.js';

let cachedEnv: { data: EnvironmentInfo; fetchedAt: number } | null = null;
const CACHE_TTL_MS = 30_000;

function probeCommand(cmd: string, args: string[], timeoutMs = 4000): Promise<string | null> {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let done = false;

    const finish = (value: string | null) => {
      if (done) return;
      done = true;
      resolve(value);
    };

    let child;
    try {
      child = spawn(cmd, args, {
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch {
      finish(null);
      return;
    }

    const timer = setTimeout(() => {
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore
      }
      finish(null);
    }, timeoutMs);

    child.stdout.on('data', (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on('data', (chunk) => {
      stderr += String(chunk);
    });
    child.on('error', () => {
      clearTimeout(timer);
      finish(null);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) {
        const text = (stdout || stderr).trim().split('\n')[0] || '';
        finish(text || 'tersedia');
      } else {
        finish(null);
      }
    });
  });
}

export async function detectEnvironment(forceRefresh = false): Promise<EnvironmentInfo> {
  if (!forceRefresh && cachedEnv && Date.now() - cachedEnv.fetchedAt < CACHE_TTL_MS) {
    return cachedEnv.data;
  }

  const [
    pythonVerA,
    pythonVerB,
    pyinstallerVer,
    gitVer,
    pkgVer,
    ffmpegVer,
    dpkgDebVer,
    dotnetVer,
    wixVer,
    qemuImgVer,
    luacVer,
  ] = await Promise.all([
    probeCommand('python3', ['--version']),
    probeCommand('python', ['--version']),
    probeCommand('pyinstaller', ['--version']),
    probeCommand('git', ['--version']),
    probeCommand('pkg', ['--version']),
    probeCommand('ffmpeg', ['-version']),
    probeCommand('dpkg-deb', ['--version']),
    probeCommand('dotnet', ['--version']),
    probeCommand('wix', ['--version']),
    probeCommand('qemu-img', ['--version']),
    probeCommand('luac', ['-v']),
  ]);

  const pythonVersion = pythonVerA || pythonVerB;

  const data: EnvironmentInfo = {
    platform: process.platform,
    arch: process.arch,
    nodeVersion: process.version,
    pythonAvailable: Boolean(pythonVersion),
    pythonVersion,
    pyinstallerAvailable: Boolean(pyinstallerVer),
    pyinstallerVersion: pyinstallerVer,
    gitAvailable: Boolean(gitVer),
    gitVersion: gitVer,
    pkgAvailable: Boolean(pkgVer),
    pkgVersion: pkgVer,
    ffmpegAvailable: Boolean(ffmpegVer),
    ffmpegVersion: ffmpegVer,
    dpkgDebAvailable: Boolean(dpkgDebVer),
    dotnetAvailable: Boolean(dotnetVer),
    dotnetVersion: dotnetVer,
    wixAvailable: Boolean(wixVer),
    qemuImgAvailable: Boolean(qemuImgVer),
    luacAvailable: Boolean(luacVer),
    isElectronDesktop: false,
    defaultOutputDir: DEFAULT_OUTPUT_DIR,
    tempWorkspaceRoot: WORKSPACES_DIR,
  };

  cachedEnv = { data, fetchedAt: Date.now() };
  return data;
}

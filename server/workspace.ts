import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { spawn } from 'child_process';
import AdmZip from 'adm-zip';
import type { AnalyzedProject, ProjectSourceType } from '../src/types/builder.js';
import {
  detectProjectFromFiles,
  extractRepoNameFromGithubUrl,
  validateGithubUrl,
} from '../src/utils/builderLogic.js';
import { WORKSPACES_DIR } from './store.js';

const MAX_ZIP_ENTRIES = 5000;
const MAX_UNCOMPRESSED_BYTES = 150 * 1024 * 1024; // 150 MB

export function resolveConfinedPath(baseDir: string, targetRelative: string): string {
  const normalizedBase = path.resolve(baseDir);
  const resolved = path.resolve(normalizedBase, targetRelative);
  if (resolved !== normalizedBase && !resolved.startsWith(normalizedBase + path.sep)) {
    throw new Error('Laluan fail berada di luar direktori kerja yang dibenarkan.');
  }
  return resolved;
}

export function getWorkspacePath(workspaceId: string): string {
  if (!/^[a-f0-9-]{8,64}$/i.test(workspaceId)) {
    throw new Error('ID ruang kerja tidak sah.');
  }
  return resolveConfinedPath(WORKSPACES_DIR, workspaceId);
}

export function createWorkspaceDir(): { workspaceId: string; workspacePath: string } {
  if (!fs.existsSync(WORKSPACES_DIR)) {
    fs.mkdirSync(WORKSPACES_DIR, { recursive: true });
  }
  const workspaceId = crypto.randomUUID();
  const workspacePath = resolveConfinedPath(WORKSPACES_DIR, workspaceId);
  fs.mkdirSync(workspacePath, { recursive: true });
  return { workspaceId, workspacePath };
}

export function listRelativeFiles(dirPath: string, currentBase = ''): string[] {
  const results: string[] = [];
  if (!fs.existsSync(dirPath)) return results;

  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name === '.git' || entry.name === 'node_modules' || entry.name === '__pycache__') {
      continue;
    }
    const rel = currentBase ? `${currentBase}/${entry.name}` : entry.name;
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      results.push(...listRelativeFiles(full, rel));
    } else if (entry.isFile()) {
      results.push(rel);
    }
    if (results.length >= 2000) break;
  }
  return results;
}

export function analyzeWorkspaceDirectory(
  workspaceId: string,
  workspacePath: string,
  sourceType: ProjectSourceType,
  sourceLabel: string,
  fallbackName: string
): AnalyzedProject {
  const allFiles = listRelativeFiles(workspacePath);
  if (allFiles.length === 0) {
    throw new Error('Folder projek kosong atau tiada fail sumber ditemui.');
  }

  // First pass to locate root path for package.json lookup
  const initialDetect = detectProjectFromFiles(allFiles, null, fallbackName);
  const rootDir = initialDetect.rootRelativePath
    ? resolveConfinedPath(workspacePath, initialDetect.rootRelativePath)
    : workspacePath;

  let pkgContent: string | null = null;
  const pkgPath = path.join(rootDir, 'package.json');
  if (fs.existsSync(pkgPath) && fs.statSync(pkgPath).isFile()) {
    try {
      pkgContent = fs.readFileSync(pkgPath, 'utf8');
    } catch {
      pkgContent = null;
    }
  }

  const detected = detectProjectFromFiles(allFiles, pkgContent, fallbackName);

  return {
    workspaceId,
    projectName: detected.recommendedOutputName,
    sourceType,
    sourceLabel,
    rootRelativePath: detected.rootRelativePath,
    projectKind: detected.projectKind,
    entryPoints: detected.entryPoints,
    recommendedEntryPoint: detected.recommendedEntryPoint,
    recommendedOutputName: detected.recommendedOutputName,
    fileCount: allFiles.length,
    hasRequirementsTxt: detected.hasRequirementsTxt,
    hasPyprojectToml: detected.hasPyprojectToml,
    hasPackageJson: detected.hasPackageJson,
    sampleFiles: detected.sampleFiles,
    warnings: detected.warnings,
    analyzedAt: new Date().toISOString(),
  };
}

export async function cloneGithubToWorkspace(rawUrl: string): Promise<AnalyzedProject> {
  const check = validateGithubUrl(rawUrl);
  if (!check.valid || !check.normalized) {
    throw new Error(check.error || 'URL GitHub tidak sah.');
  }

  const { workspaceId, workspacePath } = createWorkspaceDir();
  const repoName = extractRepoNameFromGithubUrl(check.normalized);
  const targetDir = resolveConfinedPath(workspacePath, repoName);

  await new Promise<void>((resolve, reject) => {
    const child = spawn(
      'git',
      ['clone', '--depth', '1', '--no-local', '--', check.normalized!, targetDir],
      {
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
      }
    );

    let stderr = '';
    const timer = setTimeout(() => {
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore
      }
      reject(new Error('Proses klon GitHub melebihi had masa (45 saat).'));
    }, 45_000);

    child.stderr.on('data', (chunk) => {
      stderr += String(chunk);
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(new Error(`Gagal menjalankan git: ${err.message}`));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) {
        resolve();
      } else {
        fs.rmSync(workspacePath, { recursive: true, force: true });
        reject(
          new Error(
            stderr.trim()
              ? `Gagal mengklon repositori GitHub: ${stderr.trim().slice(0, 260)}`
              : 'Repositori GitHub tidak dapat diakses atau tidak wujud.'
          )
        );
      }
    });
  });

  try {
    return analyzeWorkspaceDirectory(
      workspaceId,
      workspacePath,
      'github',
      rawUrl.trim(),
      repoName
    );
  } catch (err) {
    fs.rmSync(workspacePath, { recursive: true, force: true });
    throw err;
  }
}

export function extractZipBufferToWorkspace(
  zipBuffer: Buffer,
  originalFilename: string
): AnalyzedProject {
  if (!zipBuffer || zipBuffer.length < 4) {
    throw new Error('Fail ZIP kosong atau rosak.');
  }

  let zip: AdmZip;
  try {
    zip = new AdmZip(zipBuffer);
  } catch {
    throw new Error('Fail ZIP rosak atau bukan arkib ZIP yang sah.');
  }

  const entries = zip.getEntries();
  if (entries.length === 0) {
    throw new Error('Fail ZIP tidak mengandungi sebarang fail.');
  }
  if (entries.length > MAX_ZIP_ENTRIES) {
    throw new Error(`Fail ZIP melebihi had bilangan fail (${MAX_ZIP_ENTRIES}).`);
  }

  let totalBytes = 0;
  const { workspaceId, workspacePath } = createWorkspaceDir();

  try {
    for (const entry of entries) {
      const entryName = entry.entryName.replace(/\\/g, '/');
      if (!entryName || entryName.startsWith('__MACOSX/')) continue;

      if (
        entryName.startsWith('/') ||
        entryName.includes('\0') ||
        entryName.split('/').includes('..')
      ) {
        throw new Error('Arkib ZIP mengandungi laluan fail tidak selamat dan telah ditolak.');
      }

      const targetPath = resolveConfinedPath(workspacePath, entryName);
      if (entry.isDirectory) {
        fs.mkdirSync(targetPath, { recursive: true });
        continue;
      }

      const data = entry.getData();
      totalBytes += data.length;
      if (totalBytes > MAX_UNCOMPRESSED_BYTES) {
        throw new Error('Saiz fail selepas diekstrak melebihi had keselamatan (150 MB).');
      }

      fs.mkdirSync(path.dirname(targetPath), { recursive: true });
      fs.writeFileSync(targetPath, data);
    }

    const stem = path.basename(originalFilename, path.extname(originalFilename)) || 'ZipProject';
    return analyzeWorkspaceDirectory(workspaceId, workspacePath, 'zip', originalFilename, stem);
  } catch (err) {
    fs.rmSync(workspacePath, { recursive: true, force: true });
    throw err;
  }
}

export function saveUploadedFolderToWorkspace(
  files: Array<{ buffer: Buffer; originalname: string }>,
  relativePaths: string[],
  folderLabel: string
): AnalyzedProject {
  if (!files || files.length === 0) {
    throw new Error('Tiada fail dipilih daripada folder tempatan.');
  }

  const { workspaceId, workspacePath } = createWorkspaceDir();
  try {
    for (let i = 0; i < files.length; i += 1) {
      const file = files[i];
      const rawRel = (relativePaths[i] || file.originalname || `file_${i}`).replace(/\\/g, '/');
      if (rawRel.includes('\0') || rawRel.startsWith('/') || rawRel.split('/').includes('..')) {
        throw new Error('Laluan fail tempatan tidak selamat.');
      }
      const target = resolveConfinedPath(workspacePath, rawRel);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, file.buffer);
    }

    return analyzeWorkspaceDirectory(
      workspaceId,
      workspacePath,
      'local',
      folderLabel || 'Folder Tempatan',
      folderLabel || 'LocalProject'
    );
  } catch (err) {
    fs.rmSync(workspacePath, { recursive: true, force: true });
    throw err;
  }
}

export function createSampleProject(kind: 'python' | 'nodejs'): AnalyzedProject {
  const { workspaceId, workspacePath } = createWorkspaceDir();

  if (kind === 'nodejs') {
    const projectDir = path.join(workspacePath, 'sample-node-cli');
    fs.mkdirSync(projectDir, { recursive: true });
    fs.writeFileSync(
      path.join(projectDir, 'package.json'),
      JSON.stringify(
        {
          name: 'sample-node-cli',
          version: '1.0.0',
          description: 'Contoh aplikasi CLI Node.js untuk ujian pengesanan bukan Python.',
          main: 'index.js',
          scripts: {
            start: 'node index.js',
          },
        },
        null,
        2
      ),
      'utf8'
    );
    fs.writeFileSync(
      path.join(projectDir, 'index.js'),
      `console.log("Salam dari RepoToExe Builder (Contoh Node.js CLI)!");\nconsole.log("Masa semasa:", new Date().toISOString());\n`,
      'utf8'
    );
    return analyzeWorkspaceDirectory(
      workspaceId,
      workspacePath,
      'sample',
      'Contoh Projek Node.js (package.json)',
      'sample-node-cli'
    );
  }

  const projectDir = path.join(workspacePath, 'kalkulator-tkinter');
  fs.mkdirSync(projectDir, { recursive: true });
  fs.writeFileSync(
    path.join(projectDir, 'main.py'),
    `import tkinter as tk
from tkinter import messagebox

def kira(op):
    try:
        a = float(entry_a.get())
        b = float(entry_b.get())
        if op == "+":
            hasil = a + b
        elif op == "-":
            hasil = a - b
        elif op == "*":
            hasil = a * b
        else:
            hasil = a / b if b != 0 else 0
        lbl_hasil.config(text=f"Keputusan: {hasil:.2f}")
    except ValueError:
        messagebox.showerror("Ralat", "Sila masukkan nombor yang sah.")

root = tk.Tk()
root.title("Kalkulator Desktop")
root.geometry("320x220")

entry_a = tk.Entry(root)
entry_a.pack(pady=6)
entry_b = tk.Entry(root)
entry_b.pack(pady=6)

frame = tk.Frame(root)
frame.pack(pady=6)
for sim in ("+", "-", "*", "/"):
    tk.Button(frame, text=sim, width=4, command=lambda s=sim: kira(s)).pack(side="left", padx=4)

lbl_hasil = tk.Label(root, text="Keputusan: -")
lbl_hasil.pack(pady=10)
root.mainloop()
`,
    'utf8'
  );
  fs.writeFileSync(
    path.join(projectDir, 'requirements.txt'),
    `# Tiada dependensi luaran diperlukan untuk Tkinter asas.\n`,
    'utf8'
  );
  fs.writeFileSync(
    path.join(projectDir, 'README.md'),
    `# Kalkulator Desktop\nContoh aplikasi Python Tkinter untuk RepoToExe Builder.\n`,
    'utf8'
  );

  return analyzeWorkspaceDirectory(
    workspaceId,
    workspacePath,
    'sample',
    'Contoh Projek Python (Kalkulator Tkinter)',
    'kalkulator-tkinter'
  );
}

export function cleanAllWorkspaces(): { removedCount: number } {
  if (!fs.existsSync(WORKSPACES_DIR)) return { removedCount: 0 };
  const entries = fs.readdirSync(WORKSPACES_DIR, { withFileTypes: true });
  let removed = 0;
  for (const entry of entries) {
    const full = path.join(WORKSPACES_DIR, entry.name);
    fs.rmSync(full, { recursive: true, force: true });
    removed += 1;
  }
  return { removedCount: removed };
}

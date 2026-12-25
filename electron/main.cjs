const { app, BrowserWindow, dialog, ipcMain, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');

let mainWindow = null;
const activeBuildProcesses = new Map();

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 1024,
    minHeight: 700,
    title: 'RepoToExe Builder',
    backgroundColor: '#F6F7F9',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  const devUrl = process.env.ELECTRON_START_URL;
  if (devUrl) {
    mainWindow.loadURL(devUrl);
  } else {
    const distIndex = path.join(__dirname, '..', 'dist', 'index.html');
    if (fs.existsSync(distIndex)) {
      mainWindow.loadFile(distIndex);
    } else {
      mainWindow.loadURL('http://localhost:3000');
    }
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  for (const [, proc] of activeBuildProcesses.entries()) {
    try {
      proc.kill('SIGTERM');
    } catch {
      // ignore
    }
  }
  activeBuildProcesses.clear();
  if (process.platform !== 'darwin') app.quit();
});

// Native desktop dialogs & shell integration
ipcMain.handle('dialog:selectFolder', async () => {
  if (!mainWindow) return null;
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Pilih Folder Projek',
    properties: ['openDirectory'],
  });
  if (result.canceled || result.filePaths.length === 0) return null;
  return result.filePaths[0];
});

ipcMain.handle('dialog:selectIcon', async () => {
  if (!mainWindow) return null;
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Pilih Fail Ikon (.ico)',
    properties: ['openFile'],
    filters: [{ name: 'Ikon Windows', extensions: ['ico'] }],
  });
  if (result.canceled || result.filePaths.length === 0) return null;
  return result.filePaths[0];
});

ipcMain.handle('dialog:selectZip', async () => {
  if (!mainWindow) return null;
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Pilih Fail ZIP Repositori',
    properties: ['openFile'],
    filters: [{ name: 'Arkib ZIP', extensions: ['zip'] }],
  });
  if (result.canceled || result.filePaths.length === 0) return null;
  return result.filePaths[0];
});

ipcMain.handle('shell:openOutputFolder', async (_event, targetPath) => {
  const safePath = path.resolve(String(targetPath || './dist_output'));
  if (!fs.existsSync(safePath)) {
    fs.mkdirSync(safePath, { recursive: true });
  }
  const errorMessage = await shell.openPath(safePath);
  return { ok: !errorMessage, path: safePath, error: errorMessage || null };
});

ipcMain.handle('app:getInfo', () => {
  return {
    isElectron: true,
    platform: process.platform,
    arch: process.arch,
    electronVersion: process.versions.electron,
    nodeVersion: process.versions.node,
  };
});

ipcMain.handle('build:cancelLocal', (_event, buildId) => {
  const proc = activeBuildProcesses.get(String(buildId));
  if (!proc) return false;
  try {
    proc.kill('SIGTERM');
    return true;
  } catch {
    return false;
  }
});

ipcMain.handle('build:runLocalCommand', async (event, payload) => {
  const { buildId, executable, args, cwd } = payload || {};
  if (!buildId || !executable || !Array.isArray(args)) {
    return { ok: false, error: 'Parameter binaan tidak sah.' };
  }
  const allowedTools = new Set(['pyinstaller', 'pkg', 'python', 'python3']);
  if (!allowedTools.has(String(executable))) {
    return { ok: false, error: 'Alat pembinaan tidak dibenarkan.' };
  }

  return new Promise((resolve) => {
    const child = spawn(String(executable), args.map(String), {
      cwd: cwd && fs.existsSync(cwd) ? cwd : process.cwd(),
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    activeBuildProcesses.set(String(buildId), child);

    child.stdout.on('data', (chunk) => {
      event.sender.send('build:log', { buildId, stream: 'stdout', text: String(chunk) });
    });
    child.stderr.on('data', (chunk) => {
      event.sender.send('build:log', { buildId, stream: 'stderr', text: String(chunk) });
    });
    child.on('error', (err) => {
      activeBuildProcesses.delete(String(buildId));
      resolve({ ok: false, error: err.message });
    });
    child.on('close', (code) => {
      activeBuildProcesses.delete(String(buildId));
      resolve({ ok: code === 0, exitCode: code });
    });
  });
});

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import express, { type Request, type Response } from 'express';
import multer from 'multer';
import dotenv from 'dotenv';
import { createServer as createViteServer } from 'vite';
import {
  claimInitialAdmin,
  getAdminAuthStatus,
  requireAdmin,
  revokeSession,
  verifyAdminLogin,
} from './server/auth.js';
import {
  cancelBuildJob,
  getBuildOutputDir,
  startBuildJob,
  subscribeToBuild,
} from './server/builder.js';
import { detectEnvironment } from './server/env.js';
import {
  appendAuditLog,
  countImmediateSubdirs,
  DEFAULT_OUTPUT_DIR,
  getDirectorySizeBytes,
  ICONS_DIR,
  loadStore,
  saveStore,
  WORKSPACES_DIR,
} from './server/store.js';
import {
  cleanAllWorkspaces,
  cloneGithubToWorkspace,
  createSampleProject,
  extractZipBufferToWorkspace,
  resolveConfinedPath,
  saveUploadedFolderToWorkspace,
} from './server/workspace.js';
import {
  convertAppArchive,
  convertDiskImageToVhdx,
  convertDocumentFile,
  convertImageFile,
  convertUniversalFile,
  createSampleConverterFile,
  createSampleImageBuffer,
  deleteConversionRecord,
  getConversionOutputFile,
  loadConversionHistory,
} from './server/converter.js';
import type {
  AppTargetFormat,
  FileTargetFormat,
  ImageTargetFormat,
  UniversalTargetFormat,
} from './src/types/converter.js';
import { validateIconFilename, validateOutputDir } from './src/utils/builderLogic.js';

dotenv.config();

const PORT = Number(process.env.PORT || 3000);
const app = express();

app.set('trust proxy', true);
app.use(express.json({ limit: '5mb' }));

// Reject unexpected origin mismatches? API is same-origin with Bearer tokens.
const uploadMemory = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 80 * 1024 * 1024, // 80 MB per file
    files: 500,
  },
});

function formatError(err: unknown): string {
  return err instanceof Error ? err.message : 'Berlaku ralat pada pelayan.';
}

// --- Environment & Public Settings ---
app.get('/api/env', async (_req: Request, res: Response) => {
  try {
    const env = await detectEnvironment(false);
    res.json(env);
  } catch (err) {
    res.status(500).json({ error: formatError(err) });
  }
});

app.get('/api/settings/public', (_req: Request, res: Response) => {
  const store = loadStore();
  res.json({
    defaultOutputDir: store.settings.defaultOutputDir,
    defaultBundleMode: store.settings.defaultBundleMode,
    defaultConsoleMode: store.settings.defaultConsoleMode,
    maxUploadSizeMb: store.settings.maxUploadSizeMb,
    allowNodePkgFallback: store.settings.allowNodePkgFallback,
  });
});

// --- Project Source Analysis ---
app.post('/api/projects/analyze-github', async (req: Request, res: Response) => {
  try {
    const url = typeof req.body?.url === 'string' ? req.body.url : '';
    const analyzed = await cloneGithubToWorkspace(url);
    res.json(analyzed);
  } catch (err) {
    res.status(400).json({ error: formatError(err) });
  }
});

app.post('/api/projects/analyze-zip', uploadMemory.single('file'), (req: Request, res: Response) => {
  try {
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: 'Sila pilih fail .zip terlebih dahulu.' });
      return;
    }
    if (!/\.zip$/i.test(file.originalname)) {
      res.status(400).json({ error: 'Hanya fail arkib berformat .zip disokong.' });
      return;
    }
    const analyzed = extractZipBufferToWorkspace(file.buffer, file.originalname);
    res.json(analyzed);
  } catch (err) {
    res.status(400).json({ error: formatError(err) });
  }
});

app.post(
  '/api/projects/analyze-folder',
  uploadMemory.array('files', 500),
  (req: Request, res: Response) => {
    try {
      const files = (req.files as Express.Multer.File[]) || [];
      const rawPaths = req.body?.relativePaths;
      const relativePaths: string[] = Array.isArray(rawPaths)
        ? rawPaths.map(String)
        : typeof rawPaths === 'string'
        ? [rawPaths]
        : [];
      const folderName =
        typeof req.body?.folderName === 'string' && req.body.folderName.trim()
          ? req.body.folderName.trim()
          : 'Folder Tempatan';
      const analyzed = saveUploadedFolderToWorkspace(files, relativePaths, folderName);
      res.json(analyzed);
    } catch (err) {
      res.status(400).json({ error: formatError(err) });
    }
  }
);

app.post('/api/projects/sample', (req: Request, res: Response) => {
  try {
    const kind = req.body?.kind === 'nodejs' ? 'nodejs' : 'python';
    const analyzed = createSampleProject(kind);
    res.json(analyzed);
  } catch (err) {
    res.status(400).json({ error: formatError(err) });
  }
});

app.post('/api/icons/upload', uploadMemory.single('icon'), (req: Request, res: Response) => {
  try {
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: 'Sila pilih fail ikon .ico.' });
      return;
    }
    const check = validateIconFilename(file.originalname);
    if (!check.valid) {
      res.status(400).json({ error: check.error || 'Fail ikon mestilah .ico.' });
      return;
    }
    if (!fs.existsSync(ICONS_DIR)) {
      fs.mkdirSync(ICONS_DIR, { recursive: true });
    }
    const storedName = `${crypto.randomUUID()}.ico`;
    const target = resolveConfinedPath(ICONS_DIR, storedName);
    fs.writeFileSync(target, file.buffer);
    res.json({
      iconFilename: path.basename(file.originalname),
      iconStoredPath: storedName,
      sizeBytes: file.size,
    });
  } catch (err) {
    res.status(400).json({ error: formatError(err) });
  }
});

// --- Build Execution & Streaming ---
app.post('/api/builds/start', async (req: Request, res: Response) => {
  try {
    const body = req.body ?? {};
    const record = await startBuildJob({
      workspaceId: String(body.workspaceId || ''),
      projectName: String(body.projectName || 'RepoApp'),
      sourceType: body.sourceType || 'sample',
      sourceLabel: String(body.sourceLabel || ''),
      projectKind: body.projectKind || 'unknown',
      entryPoint: String(body.entryPoint || ''),
      outputName: String(body.outputName || ''),
      bundleMode: body.bundleMode === 'onedir' ? 'onedir' : 'onefile',
      consoleMode: body.consoleMode === 'console' ? 'console' : 'windowed',
      outputDir: String(body.outputDir || './dist_output'),
      iconFilename: body.iconFilename ? String(body.iconFilename) : null,
      iconStoredPath: body.iconStoredPath ? String(body.iconStoredPath) : null,
    });
    res.status(201).json(record);
  } catch (err) {
    res.status(400).json({ error: formatError(err) });
  }
});

app.post('/api/builds/:id/cancel', (req: Request, res: Response) => {
  const buildId = String(req.params.id || '');
  const cancelled = cancelBuildJob(buildId);
  if (!cancelled) {
    res.status(404).json({ error: 'Tiada proses binaan aktif untuk dihentikan.' });
    return;
  }
  res.json({ ok: true });
});

app.get('/api/builds/:id/stream', (req: Request, res: Response) => {
  const buildId = String(req.params.id || '');
  const store = loadStore();
  const existing = store.builds.find((b) => b.id === buildId);
  if (!existing) {
    res.status(404).json({ error: 'Rekod binaan tidak dijumpai.' });
    return;
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const sendEvent = (data: unknown) => {
    res.write(`data: ${JSON.stringify(data)}\n\n`);
  };

  // Send existing buffered logs immediately
  sendEvent({ type: 'snapshot', record: existing });

  if (existing.status !== 'running') {
    sendEvent({ type: 'done', record: existing });
    res.end();
    return;
  }

  const unsubscribe = subscribeToBuild(buildId, (event) => {
    sendEvent(event);
    if (event.type === 'done') {
      unsubscribe();
      res.end();
    }
  });

  req.on('close', () => {
    unsubscribe();
  });
});

app.get('/api/builds', (_req: Request, res: Response) => {
  const store = loadStore();
  res.json(store.builds);
});

app.get('/api/builds/:id', (req: Request, res: Response) => {
  const store = loadStore();
  const record = store.builds.find((b) => b.id === req.params.id);
  if (!record) {
    res.status(404).json({ error: 'Rekod binaan tidak dijumpai.' });
    return;
  }
  res.json(record);
});

app.get('/api/builds/:id/download/:filename', (req: Request, res: Response) => {
  try {
    const buildId = String(req.params.id || '');
    const filename = path.basename(String(req.params.filename || ''));
    if (!filename) {
      res.status(400).json({ error: 'Nama fail tidak sah.' });
      return;
    }
    const outDir = getBuildOutputDir(buildId);
    const target = resolveConfinedPath(outDir, filename);
    if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
      res.status(404).json({ error: 'Fail artifak tidak dijumpai.' });
      return;
    }
    res.download(target, filename);
  } catch (err) {
    res.status(400).json({ error: formatError(err) });
  }
});

app.delete('/api/builds/:id', (req: Request, res: Response) => {
  try {
    const buildId = String(req.params.id || '');
    const store = loadStore();
    const idx = store.builds.findIndex((b) => b.id === buildId);
    if (idx === -1) {
      res.status(404).json({ error: 'Rekod binaan tidak dijumpai.' });
      return;
    }
    const removed = store.builds.splice(idx, 1)[0];
    appendAuditLog(store, 'pengguna', 'PADAM_REKOD', `Memadam rekod ${removed.exeFilename}.`);
    saveStore(store);

    const outDir = getBuildOutputDir(buildId);
    if (fs.existsSync(outDir)) {
      fs.rmSync(outDir, { recursive: true, force: true });
    }
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: formatError(err) });
  }
});

// --- Multi App, Image & File Converters ---
app.get('/api/converters/history', (_req: Request, res: Response) => {
  res.json(loadConversionHistory());
});

app.post(
  '/api/converters/app',
  uploadMemory.single('file'),
  async (req: Request, res: Response) => {
    try {
      const targetFormat = String(req.body?.targetFormat || '').toLowerCase() as AppTargetFormat;
      const customAppName =
        typeof req.body?.appName === 'string' && req.body.appName.trim()
          ? req.body.appName.trim()
          : undefined;
      const useSample = req.body?.useSample === 'true';

      let buffer: Buffer;
      let filename: string;
      if (useSample) {
        const sample = createSampleConverterFile('app');
        buffer = sample.buffer;
        filename = sample.filename;
      } else {
        if (!req.file) {
          res.status(400).json({ error: 'Sila pilih fail .zip, .apk atau .exe.' });
          return;
        }
        buffer = req.file.buffer;
        filename = req.file.originalname;
      }

      const record = await convertAppArchive(buffer, filename, targetFormat, customAppName);
      res.status(201).json(record);
    } catch (err) {
      res.status(400).json({ error: formatError(err) });
    }
  }
);

app.post(
  '/api/converters/image',
  uploadMemory.single('file'),
  async (req: Request, res: Response) => {
    try {
      const targetFormat = String(req.body?.targetFormat || '').toLowerCase() as ImageTargetFormat;
      const useSample = req.body?.useSample === 'true';

      let buffer: Buffer;
      let filename: string;
      if (useSample) {
        const sample = await createSampleImageBuffer();
        buffer = sample.buffer;
        filename = sample.filename;
      } else {
        if (!req.file) {
          res.status(400).json({ error: 'Sila pilih fail .jpg, .bmp, .webm atau .avif.' });
          return;
        }
        buffer = req.file.buffer;
        filename = req.file.originalname;
      }

      const record = await convertImageFile(buffer, filename, targetFormat, {
        threshold: Number(req.body?.threshold) || 140,
        invert: req.body?.invert === 'true',
        colorMode: req.body?.colorMode === 'color' ? 'color' : 'mono',
        maxWidthMm: Number(req.body?.maxWidthMm) || 100,
      });
      res.status(201).json(record);
    } catch (err) {
      res.status(400).json({ error: formatError(err) });
    }
  }
);

app.post(
  '/api/converters/file',
  uploadMemory.single('file'),
  async (req: Request, res: Response) => {
    try {
      const targetFormat = String(req.body?.targetFormat || '').toLowerCase() as FileTargetFormat;
      const useSample = req.body?.useSample === 'true';

      let buffer: Buffer;
      let filename: string;
      if (useSample) {
        const sample = createSampleConverterFile('file');
        buffer = sample.buffer;
        filename = sample.filename;
      } else {
        if (!req.file) {
          res
            .status(400)
            .json({ error: 'Sila pilih fail .txt, .docx, .html, .xls, .xlsx atau .xml.' });
          return;
        }
        buffer = req.file.buffer;
        filename = req.file.originalname;
      }

      const record = await convertDocumentFile(buffer, filename, targetFormat);
      res.status(201).json(record);
    } catch (err) {
      res.status(400).json({ error: formatError(err) });
    }
  }
);

app.post(
  '/api/converters/disk',
  uploadMemory.single('file'),
  async (req: Request, res: Response) => {
    try {
      const useSample = req.body?.useSample === 'true';
      let buffer: Buffer;
      let filename: string;
      if (useSample) {
        const sample = createSampleConverterFile('disk');
        buffer = sample.buffer;
        filename = sample.filename;
      } else {
        if (!req.file) {
          res.status(400).json({ error: 'Sila pilih fail imej cakera .iso, .img atau .nrg.' });
          return;
        }
        buffer = req.file.buffer;
        filename = req.file.originalname;
      }
      const record = await convertDiskImageToVhdx(buffer, filename);
      res.status(201).json(record);
    } catch (err) {
      res.status(400).json({ error: formatError(err) });
    }
  }
);

app.post(
  '/api/converters/universal',
  uploadMemory.single('file'),
  async (req: Request, res: Response) => {
    try {
      const targetFormat = String(
        req.body?.targetFormat || ''
      ).toLowerCase() as UniversalTargetFormat;
      const binMode = req.body?.binMode === 'container' ? 'container' : 'raw';
      const customName =
        typeof req.body?.customName === 'string' && req.body.customName.trim()
          ? req.body.customName.trim()
          : undefined;
      const useSample = req.body?.useSample === 'true';

      let buffer: Buffer;
      let filename: string;
      if (useSample) {
        const sample = createSampleConverterFile('universal');
        buffer = sample.buffer;
        filename = sample.filename;
      } else {
        if (!req.file) {
          res.status(400).json({ error: 'Sila pilih sebarang fail sumber terlebih dahulu.' });
          return;
        }
        buffer = req.file.buffer;
        filename = req.file.originalname;
      }

      const record = await convertUniversalFile(buffer, filename, targetFormat, {
        binMode,
        customName,
      });
      res.status(201).json(record);
    } catch (err) {
      res.status(400).json({ error: formatError(err) });
    }
  }
);

app.get('/api/converters/download/:id/:filename', (req: Request, res: Response) => {
  try {
    const filePath = getConversionOutputFile(
      String(req.params.id || ''),
      String(req.params.filename || '')
    );
    res.download(filePath, path.basename(filePath));
  } catch (err) {
    res.status(404).json({ error: formatError(err) });
  }
});

app.delete('/api/converters/:id', (req: Request, res: Response) => {
  const ok = deleteConversionRecord(String(req.params.id || ''));
  if (!ok) {
    res.status(404).json({ error: 'Rekod penukaran tidak dijumpai.' });
    return;
  }
  res.json({ ok: true });
});

// --- Electron & Documentation Preview ---
app.get('/api/electron/files', (_req: Request, res: Response) => {
  const candidates = [
    'AUTO_SETUP_BUILD_EXE.bat',
    'README.md',
    'electron/main.cjs',
    'electron/preload.cjs',
    'electron-builder.yml',
  ];
  const result: Record<string, string> = {};
  for (const rel of candidates) {
    const full = resolveConfinedPath(process.cwd(), rel);
    if (fs.existsSync(full) && fs.statSync(full).isFile()) {
      result[rel] = fs.readFileSync(full, 'utf8');
    }
  }
  res.json(result);
});

app.get('/api/electron/download-bat', (_req: Request, res: Response) => {
  const full = resolveConfinedPath(process.cwd(), 'AUTO_SETUP_BUILD_EXE.bat');
  if (!fs.existsSync(full) || !fs.statSync(full).isFile()) {
    res.status(404).json({ error: 'Fail AUTO_SETUP_BUILD_EXE.bat tidak dijumpai.' });
    return;
  }
  const content = fs.readFileSync(full, 'utf8').replace(/\r?\n/g, '\r\n');
  res.setHeader('Content-Type', 'application/x-bat; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="AUTO_SETUP_BUILD_EXE.bat"');
  res.send(content);
});

// --- Admin Authentication & Panel Routes ---
app.get('/api/admin/status', (req: Request, res: Response) => {
  res.json(getAdminAuthStatus(req));
});

app.post('/api/admin/setup', (req: Request, res: Response) => {
  const username = typeof req.body?.username === 'string' ? req.body.username : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const result = claimInitialAdmin(username, password);
  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  res.status(201).json({ token: result.token, username: result.username });
});

app.post('/api/admin/login', (req: Request, res: Response) => {
  const username = typeof req.body?.username === 'string' ? req.body.username : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const clientKey = req.ip || 'local';
  const result = verifyAdminLogin(username, password, clientKey);
  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  res.json({ token: result.token, username: result.username });
});

app.post('/api/admin/logout', (req: Request, res: Response) => {
  revokeSession(req);
  res.json({ ok: true });
});

app.get('/api/admin/dashboard', requireAdmin, async (_req: Request, res: Response) => {
  const store = loadStore();
  const environment = await detectEnvironment(false);
  res.json({
    settings: store.settings,
    environment,
    stats: {
      totalBuilds: store.builds.length,
      completedBuilds: store.builds.filter((b) => b.status === 'completed').length,
      artifactReadyBuilds: store.builds.filter((b) => b.status === 'artifact_ready').length,
      failedBuilds: store.builds.filter((b) => b.status === 'failed').length,
      activeWorkspaces: countImmediateSubdirs(WORKSPACES_DIR),
      workspaceSizeBytes: getDirectorySizeBytes(WORKSPACES_DIR),
      outputSizeBytes: getDirectorySizeBytes(DEFAULT_OUTPUT_DIR),
    },
    auditLogs: store.auditLogs.slice(0, 60),
  });
});

app.put('/api/admin/settings', requireAdmin, (req: Request, res: Response) => {
  const actor = (req as Request & { adminUser?: string }).adminUser || 'admin';
  const body = req.body ?? {};
  const outCheck = validateOutputDir(String(body.defaultOutputDir ?? './dist_output'));
  if (!outCheck.valid) {
    res.status(400).json({ error: outCheck.error });
    return;
  }

  const maxUpload = Math.min(Math.max(Number(body.maxUploadSizeMb) || 80, 5), 250);
  const cleanupHours = Math.min(Math.max(Number(body.autoCleanupHours) || 24, 1), 720);

  const store = loadStore();
  store.settings = {
    defaultOutputDir: outCheck.normalized || './dist_output',
    defaultBundleMode: body.defaultBundleMode === 'onedir' ? 'onedir' : 'onefile',
    defaultConsoleMode: body.defaultConsoleMode === 'console' ? 'console' : 'windowed',
    maxUploadSizeMb: maxUpload,
    autoCleanupHours: cleanupHours,
    allowNodePkgFallback: Boolean(body.allowNodePkgFallback),
  };
  appendAuditLog(
    store,
    actor,
    'KEMASKINI_TETAPAN',
    `Tetapan lalai dikemaskini (output: ${store.settings.defaultOutputDir}, mod: ${store.settings.defaultBundleMode}).`
  );
  saveStore(store);
  res.json(store.settings);
});

app.post('/api/admin/env/refresh', requireAdmin, async (req: Request, res: Response) => {
  const actor = (req as Request & { adminUser?: string }).adminUser || 'admin';
  const env = await detectEnvironment(true);
  const store = loadStore();
  appendAuditLog(store, actor, 'SEMAK_PERSEKITARAN', 'Semakan alat pembinaan dijalankan semula.');
  saveStore(store);
  res.json(env);
});

app.post('/api/admin/workspaces/cleanup', requireAdmin, (req: Request, res: Response) => {
  const actor = (req as Request & { adminUser?: string }).adminUser || 'admin';
  const { removedCount } = cleanAllWorkspaces();
  const store = loadStore();
  appendAuditLog(
    store,
    actor,
    'BERSIH_RUANG_KERJA',
    `Memadam ${removedCount} folder ruang kerja sementara.`
  );
  saveStore(store);
  res.json({ removedCount });
});

app.delete('/api/admin/builds', requireAdmin, (req: Request, res: Response) => {
  const actor = (req as Request & { adminUser?: string }).adminUser || 'admin';
  const store = loadStore();
  const count = store.builds.length;
  store.builds = [];
  appendAuditLog(
    store,
    actor,
    'PADAM_SEMUA_SEJARAH',
    `Mengosongkan ${count} rekod sejarah binaan.`
  );
  saveStore(store);

  if (fs.existsSync(DEFAULT_OUTPUT_DIR)) {
    for (const entry of fs.readdirSync(DEFAULT_OUTPUT_DIR, { withFileTypes: true })) {
      fs.rmSync(path.join(DEFAULT_OUTPUT_DIR, entry.name), { recursive: true, force: true });
    }
  }
  res.json({ ok: true, cleared: count });
});

app.get('/api/admin/export', requireAdmin, (_req: Request, res: Response) => {
  const store = loadStore();
  const safePayload = {
    exportedAt: new Date().toISOString(),
    app: 'RepoToExe Builder',
    trademark: 'RazifApps™@Nasadef®',
    settings: store.settings,
    builds: store.builds,
    auditLogs: store.auditLogs,
  };
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Content-Disposition', 'attachment; filename="repotoexe-backup.json"');
  res.send(JSON.stringify(safePayload, null, 2));
});

// Express JSON error handler for Multer / payload issues
app.use((err: Error, _req: Request, res: Response, _next: express.NextFunction) => {
  res.status(400).json({ error: err.message || 'Ralat permintaan.' });
});

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`RepoToExe Builder berjalan di http://localhost:${PORT}`);
  });
}

void startServer();

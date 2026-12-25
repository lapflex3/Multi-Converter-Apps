import type {
  AdminAuthState,
  AdminDashboardData,
  AnalyzedProject,
  AppSettings,
  BuildConfig,
  BuildRecord,
  EnvironmentInfo,
} from '../types/builder';
import type {
  AppTargetFormat,
  ConversionRecord,
  FileTargetFormat,
  ImageTargetFormat,
  UniversalTargetFormat,
} from '../types/converter';

export interface TransferProgress {
  loaded: number;
  total: number;
  percent: number | null;
  phase: 'uploading' | 'processing' | 'downloading';
}

function postFormWithProgress<T>(
  url: string,
  form: FormData,
  onProgress?: (progress: TransferProgress) => void
): Promise<T> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url, true);

    xhr.upload.onprogress = (event) => {
      if (!onProgress) return;
      if (event.lengthComputable && event.total > 0) {
        onProgress({
          loaded: event.loaded,
          total: event.total,
          percent: Math.min(100, Math.round((event.loaded / event.total) * 100)),
          phase: 'uploading',
        });
      } else {
        onProgress({
          loaded: event.loaded,
          total: 0,
          percent: null,
          phase: 'uploading',
        });
      }
    };

    xhr.upload.onload = () => {
      onProgress?.({
        loaded: 0,
        total: 0,
        percent: null,
        phase: 'processing',
      });
    };

    xhr.onload = () => {
      let parsed: Record<string, unknown> = {};
      try {
        parsed = JSON.parse(xhr.responseText || '{}') as Record<string, unknown>;
      } catch {
        parsed = {};
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(parsed as T);
      } else {
        const msg =
          typeof parsed.error === 'string'
            ? parsed.error
            : `Permintaan gagal (${xhr.status}).`;
        reject(new Error(msg));
      }
    };

    xhr.onerror = () => reject(new Error('Ralat rangkaian semasa memuat naik fail.'));
    xhr.onabort = () => reject(new Error('Muat naik fail dibatalkan.'));
    xhr.send(form);
  });
}

export async function downloadFileWithProgress(
  url: string,
  filename: string,
  onProgress?: (progress: TransferProgress) => void
): Promise<{ sizeBytes: number }> {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Muat turun gagal (${res.status}).`);
  }
  const totalHeader = Number(res.headers.get('content-length') || 0);
  const total = Number.isFinite(totalHeader) && totalHeader > 0 ? totalHeader : 0;

  let blob: Blob;
  if (res.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let loaded = 0;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        loaded += value.byteLength;
        onProgress?.({
          loaded,
          total,
          percent: total > 0 ? Math.min(100, Math.round((loaded / total) * 100)) : null,
          phase: 'downloading',
        });
      }
    }
    const merged = new Uint8Array(loaded);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    blob = new Blob([merged], {
      type: res.headers.get('content-type') || 'application/octet-stream',
    });
  } else {
    blob = await res.blob();
    onProgress?.({
      loaded: blob.size,
      total: blob.size,
      percent: 100,
      phase: 'downloading',
    });
  }

  const objectUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objectUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(objectUrl);

  return { sizeBytes: blob.size };
}

async function readJsonOrThrow<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message =
      data && typeof data === 'object' && 'error' in data && typeof data.error === 'string'
        ? data.error
        : `Permintaan gagal (${res.status}).`;
    throw new Error(message);
  }
  return data as T;
}

export async function fetchEnvironment(): Promise<EnvironmentInfo> {
  const res = await fetch('/api/env');
  const data = await readJsonOrThrow<EnvironmentInfo>(res);
  return {
    ...data,
    isElectronDesktop: Boolean(window.repoToExeDesktop?.isElectron),
  };
}

export async function fetchPublicSettings(): Promise<Partial<AppSettings>> {
  const res = await fetch('/api/settings/public');
  return readJsonOrThrow<Partial<AppSettings>>(res);
}

export async function analyzeGithubRepo(url: string): Promise<AnalyzedProject> {
  const res = await fetch('/api/projects/analyze-github', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url }),
  });
  return readJsonOrThrow<AnalyzedProject>(res);
}

export async function analyzeZipFile(
  file: File,
  onProgress?: (progress: TransferProgress) => void
): Promise<AnalyzedProject> {
  const form = new FormData();
  form.append('file', file);
  return postFormWithProgress<AnalyzedProject>('/api/projects/analyze-zip', form, onProgress);
}

export async function analyzeLocalFolderFiles(
  files: FileList | File[],
  onProgress?: (progress: TransferProgress) => void
): Promise<AnalyzedProject> {
  const list = Array.from(files);
  const form = new FormData();
  let folderName = 'Folder Tempatan';
  for (const file of list) {
    const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
    if (folderName === 'Folder Tempatan' && rel.includes('/')) {
      folderName = rel.split('/')[0];
    }
    form.append('files', file);
    form.append('relativePaths', rel);
  }
  form.append('folderName', folderName);

  return postFormWithProgress<AnalyzedProject>('/api/projects/analyze-folder', form, onProgress);
}

export async function loadSampleProject(kind: 'python' | 'nodejs'): Promise<AnalyzedProject> {
  const res = await fetch('/api/projects/sample', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kind }),
  });
  return readJsonOrThrow<AnalyzedProject>(res);
}

export async function uploadIconFile(file: File): Promise<{
  iconFilename: string;
  iconStoredPath: string;
  sizeBytes: number;
}> {
  const form = new FormData();
  form.append('icon', file);
  const res = await fetch('/api/icons/upload', {
    method: 'POST',
    body: form,
  });
  return readJsonOrThrow(res);
}

export async function startBuild(config: BuildConfig): Promise<BuildRecord> {
  const res = await fetch('/api/builds/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(config),
  });
  return readJsonOrThrow<BuildRecord>(res);
}

export async function cancelBuild(buildId: string): Promise<void> {
  const res = await fetch(`/api/builds/${encodeURIComponent(buildId)}/cancel`, {
    method: 'POST',
  });
  await readJsonOrThrow(res);
}

export async function fetchBuilds(): Promise<BuildRecord[]> {
  const res = await fetch('/api/builds');
  return readJsonOrThrow<BuildRecord[]>(res);
}

export async function deleteBuild(buildId: string): Promise<void> {
  const res = await fetch(`/api/builds/${encodeURIComponent(buildId)}`, {
    method: 'DELETE',
  });
  await readJsonOrThrow(res);
}

export async function fetchElectronFiles(): Promise<Record<string, string>> {
  const res = await fetch('/api/electron/files');
  return readJsonOrThrow<Record<string, string>>(res);
}

// --- Admin API (Bearer token strictly in React memory) ---
function authHeaders(token: string | null): HeadersInit {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

export async function fetchAdminStatus(token: string | null): Promise<AdminAuthState> {
  const res = await fetch('/api/admin/status', { headers: authHeaders(token) });
  return readJsonOrThrow<AdminAuthState>(res);
}

export async function setupInitialAdmin(
  username: string,
  password: string
): Promise<{ token: string; username: string }> {
  const res = await fetch('/api/admin/setup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  return readJsonOrThrow(res);
}

export async function loginAdmin(
  username: string,
  password: string
): Promise<{ token: string; username: string }> {
  const res = await fetch('/api/admin/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  return readJsonOrThrow(res);
}

export async function logoutAdmin(token: string | null): Promise<void> {
  await fetch('/api/admin/logout', {
    method: 'POST',
    headers: authHeaders(token),
  });
}

export async function fetchAdminDashboard(token: string): Promise<AdminDashboardData> {
  const res = await fetch('/api/admin/dashboard', { headers: authHeaders(token) });
  return readJsonOrThrow<AdminDashboardData>(res);
}

export async function updateAdminSettings(
  token: string,
  settings: AppSettings
): Promise<AppSettings> {
  const res = await fetch('/api/admin/settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', ...authHeaders(token) },
    body: JSON.stringify(settings),
  });
  return readJsonOrThrow<AppSettings>(res);
}

export async function refreshAdminEnvironment(token: string): Promise<EnvironmentInfo> {
  const res = await fetch('/api/admin/env/refresh', {
    method: 'POST',
    headers: authHeaders(token),
  });
  return readJsonOrThrow<EnvironmentInfo>(res);
}

export async function cleanupAdminWorkspaces(token: string): Promise<{ removedCount: number }> {
  const res = await fetch('/api/admin/workspaces/cleanup', {
    method: 'POST',
    headers: authHeaders(token),
  });
  return readJsonOrThrow<{ removedCount: number }>(res);
}

export async function clearAllAdminBuilds(token: string): Promise<{ cleared: number }> {
  const res = await fetch('/api/admin/builds', {
    method: 'DELETE',
    headers: authHeaders(token),
  });
  return readJsonOrThrow<{ cleared: number }>(res);
}

export async function downloadAdminBackup(token: string): Promise<void> {
  const res = await fetch('/api/admin/export', { headers: authHeaders(token) });
  if (!res.ok) throw new Error('Gagal mengeksport sandaran JSON.');
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'repotoexe-backup.json';
  a.click();
  URL.revokeObjectURL(url);
}

// --- Multi App, Image & File Converters ---
export async function fetchConversionHistory(): Promise<ConversionRecord[]> {
  const res = await fetch('/api/converters/history');
  return readJsonOrThrow<ConversionRecord[]>(res);
}

export async function runAppConversion(
  params: {
    file?: File | null;
    targetFormat: AppTargetFormat;
    appName?: string;
    useSample?: boolean;
  },
  onProgress?: (progress: TransferProgress) => void
): Promise<ConversionRecord> {
  const form = new FormData();
  form.append('targetFormat', params.targetFormat);
  if (params.appName) form.append('appName', params.appName);
  if (params.useSample) form.append('useSample', 'true');
  else if (params.file) form.append('file', params.file);
  return postFormWithProgress<ConversionRecord>('/api/converters/app', form, onProgress);
}

export async function runImageConversion(
  params: {
    file?: File | null;
    targetFormat: ImageTargetFormat;
    threshold: number;
    invert: boolean;
    colorMode: 'mono' | 'color';
    maxWidthMm: number;
    useSample?: boolean;
  },
  onProgress?: (progress: TransferProgress) => void
): Promise<ConversionRecord> {
  const form = new FormData();
  form.append('targetFormat', params.targetFormat);
  form.append('threshold', String(params.threshold));
  form.append('invert', String(params.invert));
  form.append('colorMode', params.colorMode);
  form.append('maxWidthMm', String(params.maxWidthMm));
  if (params.useSample) form.append('useSample', 'true');
  else if (params.file) form.append('file', params.file);
  return postFormWithProgress<ConversionRecord>('/api/converters/image', form, onProgress);
}

export async function runFileConversion(
  params: {
    file?: File | null;
    targetFormat: FileTargetFormat;
    useSample?: boolean;
  },
  onProgress?: (progress: TransferProgress) => void
): Promise<ConversionRecord> {
  const form = new FormData();
  form.append('targetFormat', params.targetFormat);
  if (params.useSample) form.append('useSample', 'true');
  else if (params.file) form.append('file', params.file);
  return postFormWithProgress<ConversionRecord>('/api/converters/file', form, onProgress);
}

export async function runDiskConversion(
  params: {
    file?: File | null;
    useSample?: boolean;
  },
  onProgress?: (progress: TransferProgress) => void
): Promise<ConversionRecord> {
  const form = new FormData();
  if (params.useSample) form.append('useSample', 'true');
  else if (params.file) form.append('file', params.file);
  return postFormWithProgress<ConversionRecord>('/api/converters/disk', form, onProgress);
}

export async function runUniversalConversion(
  params: {
    file?: File | null;
    targetFormat: UniversalTargetFormat;
    binMode?: 'raw' | 'container';
    customName?: string;
    useSample?: boolean;
  },
  onProgress?: (progress: TransferProgress) => void
): Promise<ConversionRecord> {
  const form = new FormData();
  form.append('targetFormat', params.targetFormat);
  if (params.binMode) form.append('binMode', params.binMode);
  if (params.customName) form.append('customName', params.customName);
  if (params.useSample) form.append('useSample', 'true');
  else if (params.file) form.append('file', params.file);
  return postFormWithProgress<ConversionRecord>('/api/converters/universal', form, onProgress);
}

export async function deleteConversion(id: string): Promise<void> {
  const res = await fetch(`/api/converters/${encodeURIComponent(id)}`, { method: 'DELETE' });
  await readJsonOrThrow(res);
}


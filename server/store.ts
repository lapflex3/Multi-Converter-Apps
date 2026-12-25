import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import type { AppSettings, AuditLogEntry, BuildRecord } from '../src/types/builder.js';

export interface AdminCredentialRecord {
  username: string;
  passwordHash: string; // format: salt:scryptHex
  createdAt: string;
}

export interface PersistedStore {
  settings: AppSettings;
  builds: BuildRecord[];
  auditLogs: AuditLogEntry[];
  adminCredential: AdminCredentialRecord | null;
}

export const DATA_DIR = path.resolve(process.cwd(), 'data');
export const STORE_PATH = path.resolve(DATA_DIR, 'store.json');
export const WORKSPACES_DIR = path.resolve(DATA_DIR, 'workspaces');
export const ICONS_DIR = path.resolve(DATA_DIR, 'icons');
export const DEFAULT_OUTPUT_DIR = path.resolve(process.cwd(), 'dist_output');

const DEFAULT_SETTINGS: AppSettings = {
  defaultOutputDir: './dist_output',
  defaultBundleMode: 'onefile',
  defaultConsoleMode: 'windowed',
  maxUploadSizeMb: 80,
  autoCleanupHours: 24,
  allowNodePkgFallback: true,
};

function ensureDirectories(): void {
  for (const dir of [DATA_DIR, WORKSPACES_DIR, ICONS_DIR, DEFAULT_OUTPUT_DIR]) {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }
}

function createInitialStore(): PersistedStore {
  return {
    settings: { ...DEFAULT_SETTINGS },
    builds: [],
    auditLogs: [
      {
        id: crypto.randomUUID(),
        timestamp: new Date().toISOString(),
        actor: 'sistem',
        action: 'INISIALISASI',
        details: 'RepoToExe Builder sedia digunakan.',
      },
    ],
    adminCredential: null,
  };
}

export function loadStore(): PersistedStore {
  ensureDirectories();
  if (!fs.existsSync(STORE_PATH)) {
    const initial = createInitialStore();
    saveStore(initial);
    return initial;
  }

  try {
    const raw = fs.readFileSync(STORE_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Partial<PersistedStore>;
    return {
      settings: {
        ...DEFAULT_SETTINGS,
        ...(parsed.settings ?? {}),
      },
      builds: Array.isArray(parsed.builds) ? parsed.builds : [],
      auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : [],
      adminCredential: parsed.adminCredential ?? null,
    };
  } catch {
    const recovered = createInitialStore();
    saveStore(recovered);
    return recovered;
  }
}

export function saveStore(store: PersistedStore): void {
  ensureDirectories();
  const tmpPath = `${STORE_PATH}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(store, null, 2), 'utf8');
  fs.renameSync(tmpPath, STORE_PATH);
}

export function appendAuditLog(
  store: PersistedStore,
  actor: string,
  action: string,
  details: string
): void {
  store.auditLogs.unshift({
    id: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    actor,
    action,
    details,
  });
  if (store.auditLogs.length > 200) {
    store.auditLogs = store.auditLogs.slice(0, 200);
  }
}

export function getDirectorySizeBytes(dirPath: string): number {
  if (!fs.existsSync(dirPath)) return 0;
  let total = 0;
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dirPath, entry.name);
    try {
      if (entry.isDirectory()) {
        total += getDirectorySizeBytes(full);
      } else if (entry.isFile()) {
        total += fs.statSync(full).size;
      }
    } catch {
      // skip inaccessible entries
    }
  }
  return total;
}

export function countImmediateSubdirs(dirPath: string): number {
  if (!fs.existsSync(dirPath)) return 0;
  try {
    return fs
      .readdirSync(dirPath, { withFileTypes: true })
      .filter((e) => e.isDirectory()).length;
  } catch {
    return 0;
  }
}

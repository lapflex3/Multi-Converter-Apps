import crypto from 'crypto';
import type { Request, Response, NextFunction } from 'express';
import { appendAuditLog, loadStore, saveStore } from './store.js';

interface SessionInfo {
  token: string;
  username: string;
  createdAt: number;
  expiresAt: number;
}

interface LoginAttemptRecord {
  count: number;
  resetAt: number;
}

const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const sessions = new Map<string, SessionInfo>();
const loginAttempts = new Map<string, LoginAttemptRecord>();

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPasswordHash(password: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function safeStringEqual(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a).digest();
  const hashB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function getEnvCredentials(): { username: string; password: string } | null {
  const envUser = (process.env.ADMIN_USERNAME || '').trim();
  const envPass = process.env.ADMIN_PASSWORD || '';
  if (envUser && envPass) {
    return { username: envUser, password: envPass };
  }
  return null;
}

export function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice('Bearer '.length).trim();
  return token || null;
}

export function getActiveSession(req: Request): SessionInfo | null {
  const token = extractBearerToken(req);
  if (!token) return null;
  const session = sessions.get(token);
  if (!session) return null;
  if (Date.now() > session.expiresAt) {
    sessions.delete(token);
    return null;
  }
  return session;
}

export function getAdminAuthStatus(req: Request) {
  const envCreds = getEnvCredentials();
  const store = loadStore();
  const session = getActiveSession(req);
  return {
    configured: Boolean(envCreds || store.adminCredential),
    envOverride: Boolean(envCreds),
    authenticated: Boolean(session),
    username: session ? session.username : null,
  };
}

export function createSession(username: string): string {
  const token = crypto.randomBytes(32).toString('hex');
  const now = Date.now();
  sessions.set(token, {
    token,
    username,
    createdAt: now,
    expiresAt: now + SESSION_TTL_MS,
  });
  return token;
}

export function revokeSession(req: Request): void {
  const token = extractBearerToken(req);
  if (token) {
    sessions.delete(token);
  }
}

export function checkLoginRateLimit(key: string): boolean {
  const now = Date.now();
  const record = loginAttempts.get(key);
  if (!record || now > record.resetAt) {
    loginAttempts.set(key, { count: 1, resetAt: now + 5 * 60 * 1000 });
    return true;
  }
  if (record.count >= 10) {
    return false;
  }
  record.count += 1;
  return true;
}

export function claimInitialAdmin(
  usernameRaw: string,
  passwordRaw: string
): { ok: true; token: string; username: string } | { ok: false; status: number; error: string } {
  if (getEnvCredentials()) {
    return {
      ok: false,
      status: 403,
      error: 'Akaun admin telah dikonfigurasi melalui pembolehubah persekitaran pelayan.',
    };
  }

  const store = loadStore();
  if (store.adminCredential) {
    return {
      ok: false,
      status: 409,
      error: 'Akaun admin telah pun didaftarkan. Sila log masuk.',
    };
  }

  const username = usernameRaw.trim();
  if (username.length < 3 || username.length > 40) {
    return {
      ok: false,
      status: 400,
      error: 'ID Administrator mestilah antara 3 hingga 40 aksara.',
    };
  }

  if (passwordRaw.length < 3 || passwordRaw.length > 128) {
    return {
      ok: false,
      status: 400,
      error: 'Kata laluan mestilah sekurang-kurangnya 3 aksara.',
    };
  }

  store.adminCredential = {
    username,
    passwordHash: hashPassword(passwordRaw),
    createdAt: new Date().toISOString(),
  };
  appendAuditLog(
    store,
    username,
    'SETUP_ADMIN',
    'Akaun Administrator utama telah dikonfigurasi buat kali pertama.'
  );
  saveStore(store);

  const token = createSession(username);
  return { ok: true, token, username };
}

export function verifyAdminLogin(
  usernameRaw: string,
  passwordRaw: string,
  clientKey: string
): { ok: true; token: string; username: string } | { ok: false; status: number; error: string } {
  if (!checkLoginRateLimit(clientKey)) {
    return {
      ok: false,
      status: 429,
      error: 'Terlalu banyak percubaan log masuk. Sila cuba semula selepas beberapa minit.',
    };
  }

  const username = usernameRaw.trim();
  if (!username || !passwordRaw) {
    return {
      ok: false,
      status: 400,
      error: 'Sila masukkan ID Administrator dan kata laluan.',
    };
  }

  const envCreds = getEnvCredentials();
  if (envCreds) {
    const userMatch = safeStringEqual(username, envCreds.username);
    const passMatch = safeStringEqual(passwordRaw, envCreds.password);
    if (userMatch && passMatch) {
      const store = loadStore();
      appendAuditLog(store, envCreds.username, 'LOGIN_ADMIN', 'Log masuk pentadbir berjaya.');
      saveStore(store);
      return { ok: true, token: createSession(envCreds.username), username: envCreds.username };
    }
    return {
      ok: false,
      status: 401,
      error: 'ID Administrator atau kata laluan tidak sah.',
    };
  }

  const store = loadStore();
  if (!store.adminCredential) {
    return {
      ok: false,
      status: 403,
      error: 'Akaun Administrator belum disediakan. Sila lengkapkan tetapan pertama.',
    };
  }

  const userMatch = safeStringEqual(username, store.adminCredential.username);
  const passMatch = verifyPasswordHash(passwordRaw, store.adminCredential.passwordHash);
  if (userMatch && passMatch) {
    appendAuditLog(
      store,
      store.adminCredential.username,
      'LOGIN_ADMIN',
      'Log masuk pentadbir berjaya.'
    );
    saveStore(store);
    return {
      ok: true,
      token: createSession(store.adminCredential.username),
      username: store.adminCredential.username,
    };
  }

  return {
    ok: false,
    status: 401,
    error: 'ID Administrator atau kata laluan tidak sah.',
  };
}

export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  const session = getActiveSession(req);
  if (!session) {
    res.status(401).json({
      error: 'Akses ditolak. Sila log masuk sebagai Administrator terlebih dahulu.',
    });
    return;
  }
  (req as Request & { adminUser?: string }).adminUser = session.username;
  next();
}

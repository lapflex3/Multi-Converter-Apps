import { useCallback, useEffect, useState } from 'react';
import {
  Download,
  LogOut,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type {
  AdminAuthState,
  AdminDashboardData,
  AppSettings,
} from '../types/builder';
import { formatBytes } from '../utils/builderLogic';
import {
  cleanupAdminWorkspaces,
  clearAllAdminBuilds,
  downloadAdminBackup,
  fetchAdminDashboard,
  fetchAdminStatus,
  loginAdmin,
  logoutAdmin,
  refreshAdminEnvironment,
  setupInitialAdmin,
  updateAdminSettings,
} from '../services/api';

interface AdminPanelProps {
  token: string | null;
  onTokenChange: (token: string | null, username: string | null) => void;
  onDataChanged: () => Promise<void>;
}

export function AdminPanel({ token, onTokenChange, onDataChanged }: AdminPanelProps) {
  const [authState, setAuthState] = useState<AdminAuthState | null>(null);
  const [loadingAuth, setLoadingAuth] = useState(true);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [submittingAuth, setSubmittingAuth] = useState(false);

  const [dashboard, setDashboard] = useState<AdminDashboardData | null>(null);
  const [settingsDraft, setSettingsDraft] = useState<AppSettings | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const loadDashboard = useCallback(async (activeToken: string) => {
    const data = await fetchAdminDashboard(activeToken);
    setDashboard(data);
    setSettingsDraft(data.settings);
  }, []);

  useEffect(() => {
    let mounted = true;
    async function init() {
      setLoadingAuth(true);
      try {
        const status = await fetchAdminStatus(token);
        if (!mounted) return;
        setAuthState(status);
        if (status.authenticated && token) {
          await loadDashboard(token);
        }
      } catch (err) {
        if (!mounted) return;
        setAuthError(err instanceof Error ? err.message : 'Gagal menyemak status admin.');
      } finally {
        if (mounted) setLoadingAuth(false);
      }
    }
    void init();
    return () => {
      mounted = false;
    };
  }, [loadDashboard, token]);

  async function handleSetup(e: React.FormEvent) {
    e.preventDefault();
    setAuthError(null);
    if (password !== confirmPassword) {
      setAuthError('Pengesahan kata laluan tidak sepadan.');
      return;
    }
    setSubmittingAuth(true);
    try {
      const res = await setupInitialAdmin(username, password);
      setPassword('');
      setConfirmPassword('');
      onTokenChange(res.token, res.username);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Gagal menyediakan akaun admin.');
    } finally {
      setSubmittingAuth(false);
    }
  }

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setAuthError(null);
    setSubmittingAuth(true);
    try {
      const res = await loginAdmin(username, password);
      setPassword('');
      onTokenChange(res.token, res.username);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'ID atau kata laluan tidak sah.');
    } finally {
      setSubmittingAuth(false);
    }
  }

  async function handleLogout() {
    await logoutAdmin(token);
    setDashboard(null);
    onTokenChange(null, null);
  }

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    if (!token || !settingsDraft) return;
    setBusyAction('settings');
    setStatusMessage(null);
    setActionError(null);
    try {
      const saved = await updateAdminSettings(token, settingsDraft);
      setSettingsDraft(saved);
      await loadDashboard(token);
      await onDataChanged();
      setStatusMessage('Tetapan lalai sistem berjaya dikemaskini.');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Gagal menyimpan tetapan.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleRefreshEnv() {
    if (!token) return;
    setBusyAction('env');
    setStatusMessage(null);
    setActionError(null);
    try {
      await refreshAdminEnvironment(token);
      await loadDashboard(token);
      await onDataChanged();
      setStatusMessage('Semakan alat pembinaan telah dikemaskini.');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Gagal menyemak persekitaran.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleCleanupWorkspaces() {
    if (!token) return;
    setBusyAction('cleanup');
    setStatusMessage(null);
    setActionError(null);
    try {
      const res = await cleanupAdminWorkspaces(token);
      await loadDashboard(token);
      setStatusMessage(`${res.removedCount} folder ruang kerja sementara telah dibersihkan.`);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Gagal membersihkan ruang kerja.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleClearBuilds() {
    if (!token) return;
    setBusyAction('clearBuilds');
    setStatusMessage(null);
    setActionError(null);
    try {
      const res = await clearAllAdminBuilds(token);
      await loadDashboard(token);
      await onDataChanged();
      setStatusMessage(`${res.cleared} rekod sejarah binaan telah dipadam.`);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Gagal memadam sejarah binaan.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleExport() {
    if (!token) return;
    setBusyAction('export');
    setActionError(null);
    try {
      await downloadAdminBackup(token);
      setStatusMessage('Sandaran JSON berjaya dimuat turun.');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Gagal mengeksport sandaran.');
    } finally {
      setBusyAction(null);
    }
  }

  if (loadingAuth) {
    return (
      <div className="bg-[#111827] border border-slate-800 rounded-lg p-12 text-center text-sm text-slate-400">
        Menyemak status akses Administrator...
      </div>
    );
  }

  if (authState && !authState.configured && !authState.authenticated) {
    return (
      <div className="max-w-md mx-auto bg-[#111827] border border-slate-800 rounded-lg p-7 space-y-5">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-2 text-blue-400">
            <ShieldCheck className="w-5 h-5" aria-hidden="true" />
            <span className="text-xs font-semibold">Tetapan Pertama</span>
          </div>
          <h2 className="text-lg font-semibold text-slate-100">Daftar Akaun Administrator</h2>
          <p className="text-xs text-slate-400 leading-relaxed">
            Tetapkan ID dan kata laluan superuser untuk mengawal tetapan binaan, pembersihan ruang
            kerja, sejarah, dan log audit. Kata laluan disulitkan dengan hash{' '}
            <span className="font-mono text-slate-200">scrypt</span> di pelayan.
          </p>
        </div>

        <form onSubmit={handleSetup} className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="admin-setup-user" className="block text-xs font-medium text-slate-300">
              ID Administrator
            </label>
            <input
              id="admin-setup-user"
              type="text"
              required
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="Contoh: admin"
              className="w-full px-3 py-2 text-sm bg-[#0F172A] text-slate-100 placeholder:text-slate-500 border border-slate-700 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="admin-setup-pass" className="block text-xs font-medium text-slate-300">
              Kata Laluan
            </label>
            <input
              id="admin-setup-pass"
              type="password"
              required
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-[#0F172A] text-slate-100 border border-slate-700 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <div className="space-y-1.5">
            <label
              htmlFor="admin-setup-confirm"
              className="block text-xs font-medium text-slate-300"
            >
              Sahkan Kata Laluan
            </label>
            <input
              id="admin-setup-confirm"
              type="password"
              required
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-[#0F172A] text-slate-100 border border-slate-700 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          {authError && (
            <div
              role="alert"
              className="p-3 bg-red-950/50 border border-red-800/70 rounded-md text-xs text-red-200"
            >
              {authError}
            </div>
          )}

          <button
            type="submit"
            disabled={submittingAuth}
            className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-blue-600 rounded-md hover:bg-blue-500 transition-colors disabled:opacity-50"
          >
            {submittingAuth ? 'Menyimpan...' : 'Aktifkan Panel Admin'}
          </button>
        </form>
      </div>
    );
  }

  if (!authState?.authenticated || !token) {
    return (
      <div className="max-w-md mx-auto bg-[#111827] border border-slate-800 rounded-lg p-7 space-y-5">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-2 text-slate-300">
            <ShieldCheck className="w-5 h-5 text-blue-400" aria-hidden="true" />
            <span className="text-xs font-semibold">Akses Terhad</span>
          </div>
          <h2 className="text-lg font-semibold text-slate-100">Log Masuk Administrator</h2>
          <p className="text-xs text-slate-400">
            Masukkan kelayakan superuser anda untuk mengakses tetapan penuh dan pengurusan sistem.
          </p>
        </div>

        <form onSubmit={handleLogin} className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="admin-login-user" className="block text-xs font-medium text-slate-300">
              ID Administrator
            </label>
            <input
              id="admin-login-user"
              type="text"
              required
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-[#0F172A] text-slate-100 border border-slate-700 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="admin-login-pass" className="block text-xs font-medium text-slate-300">
              Kata Laluan
            </label>
            <input
              id="admin-login-pass"
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-[#0F172A] text-slate-100 border border-slate-700 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          {authError && (
            <div
              role="alert"
              className="p-3 bg-red-950/50 border border-red-800/70 rounded-md text-xs text-red-200"
            >
              {authError}
            </div>
          )}

          <button
            type="submit"
            disabled={submittingAuth}
            className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-blue-600 rounded-md hover:bg-blue-500 transition-colors disabled:opacity-50"
          >
            {submittingAuth ? 'Mengesahkan...' : 'Log Masuk'}
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 bg-[#111827] border border-slate-800 rounded-lg px-5 py-4">
        <div className="text-sm text-slate-300">
          Log masuk sebagai{' '}
          <span className="font-semibold text-slate-100 font-mono">{authState.username}</span>
          <span aria-hidden="true" className="text-slate-600">
            {' '}
            ·{' '}
          </span>
          <span className="text-xs text-slate-400">
            {authState.envOverride ? 'Sumber kelayakan: .env' : 'Sumber kelayakan: hash pelayan'}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busyAction === 'env'}
            onClick={handleRefreshEnv}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-200 bg-slate-800 border border-slate-700 rounded-md hover:bg-slate-700 transition-colors whitespace-nowrap disabled:opacity-50"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            Semak Alat
          </button>
          <button
            type="button"
            disabled={busyAction === 'export'}
            onClick={handleExport}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-200 bg-slate-800 border border-slate-700 rounded-md hover:bg-slate-700 transition-colors whitespace-nowrap disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            Eksport JSON
          </button>
          <button
            type="button"
            onClick={handleLogout}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-300 bg-red-950/60 border border-red-900 rounded-md hover:bg-red-900/60 transition-colors whitespace-nowrap"
          >
            <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
            Log Keluar
          </button>
        </div>
      </div>

      {statusMessage && (
        <div className="p-3 bg-emerald-950/50 border border-emerald-800/70 rounded-md text-xs text-emerald-200">
          {statusMessage}
        </div>
      )}
      {actionError && (
        <div
          role="alert"
          className="p-3 bg-red-950/50 border border-red-800/70 rounded-md text-xs text-red-200"
        >
          {actionError}
        </div>
      )}

      {dashboard && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-[#111827] border border-slate-800 rounded-lg p-4">
            <div className="text-xs text-slate-400">Jumlah Binaan</div>
            <div className="text-2xl font-semibold text-slate-100 mt-1 tabular-nums">
              {dashboard.stats.totalBuilds}
            </div>
          </div>
          <div className="bg-[#111827] border border-slate-800 rounded-lg p-4">
            <div className="text-xs text-slate-400">Pakej / .exe Sedia</div>
            <div className="text-2xl font-semibold text-slate-100 mt-1 tabular-nums">
              {dashboard.stats.completedBuilds + dashboard.stats.artifactReadyBuilds}
            </div>
          </div>
          <div className="bg-[#111827] border border-slate-800 rounded-lg p-4">
            <div className="text-xs text-slate-400">Ruang Kerja Sementara</div>
            <div className="text-2xl font-semibold text-slate-100 mt-1 tabular-nums">
              {dashboard.stats.activeWorkspaces}
            </div>
            <div className="text-xs text-slate-400 mt-0.5 tabular-nums">
              {formatBytes(dashboard.stats.workspaceSizeBytes)}
            </div>
          </div>
          <div className="bg-[#111827] border border-slate-800 rounded-lg p-4">
            <div className="text-xs text-slate-400">Saiz Artifak Output</div>
            <div className="text-2xl font-semibold text-slate-100 mt-1 tabular-nums">
              {formatBytes(dashboard.stats.outputSizeBytes)}
            </div>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {settingsDraft && (
          <form
            onSubmit={handleSaveSettings}
            className="lg:col-span-6 bg-[#111827] border border-slate-800 rounded-lg p-6 space-y-4"
          >
            <div>
              <h3 className="text-base font-semibold text-slate-100">Tetapan Lalai Sistem</h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Nilai lalai yang digunakan dalam antara muka Pembina.
              </p>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="admin-out-dir" className="block text-xs font-medium text-slate-300">
                Folder Output Lalai
              </label>
              <input
                id="admin-out-dir"
                type="text"
                value={settingsDraft.defaultOutputDir}
                onChange={(e) =>
                  setSettingsDraft({ ...settingsDraft, defaultOutputDir: e.target.value })
                }
                className="w-full px-3 py-2 text-sm bg-[#0F172A] text-slate-100 border border-slate-700 rounded-md font-mono focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="admin-bundle-mode"
                  className="block text-xs font-medium text-slate-300"
                >
                  Mod Pembungkusan
                </label>
                <select
                  id="admin-bundle-mode"
                  value={settingsDraft.defaultBundleMode}
                  onChange={(e) =>
                    setSettingsDraft({
                      ...settingsDraft,
                      defaultBundleMode: e.target.value === 'onedir' ? 'onedir' : 'onefile',
                    })
                  }
                  className="w-full px-3 py-2 text-sm bg-[#0F172A] text-slate-100 border border-slate-700 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                >
                  <option value="onefile">One-File (--onefile)</option>
                  <option value="onedir">One-Folder (--onedir)</option>
                </select>
              </div>
              <div className="space-y-1.5">
                <label
                  htmlFor="admin-console-mode"
                  className="block text-xs font-medium text-slate-300"
                >
                  Mod Konsol
                </label>
                <select
                  id="admin-console-mode"
                  value={settingsDraft.defaultConsoleMode}
                  onChange={(e) =>
                    setSettingsDraft({
                      ...settingsDraft,
                      defaultConsoleMode: e.target.value === 'console' ? 'console' : 'windowed',
                    })
                  }
                  className="w-full px-3 py-2 text-sm bg-[#0F172A] text-slate-100 border border-slate-700 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                >
                  <option value="windowed">Windowed (--noconsole)</option>
                  <option value="console">Console</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="admin-max-upload"
                  className="block text-xs font-medium text-slate-300"
                >
                  Had Muat Naik (MB)
                </label>
                <input
                  id="admin-max-upload"
                  type="number"
                  min={5}
                  max={250}
                  value={settingsDraft.maxUploadSizeMb}
                  onChange={(e) =>
                    setSettingsDraft({
                      ...settingsDraft,
                      maxUploadSizeMb: Number(e.target.value),
                    })
                  }
                  className="w-full px-3 py-2 text-sm bg-[#0F172A] text-slate-100 border border-slate-700 rounded-md tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
              <div className="space-y-1.5">
                <label
                  htmlFor="admin-cleanup-h"
                  className="block text-xs font-medium text-slate-300"
                >
                  Pembersihan Automatik (jam)
                </label>
                <input
                  id="admin-cleanup-h"
                  type="number"
                  min={1}
                  max={720}
                  value={settingsDraft.autoCleanupHours}
                  onChange={(e) =>
                    setSettingsDraft({
                      ...settingsDraft,
                      autoCleanupHours: Number(e.target.value),
                    })
                  }
                  className="w-full px-3 py-2 text-sm bg-[#0F172A] text-slate-100 border border-slate-700 rounded-md tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </div>

            <label className="flex items-center gap-2.5 text-xs text-slate-300 pt-1">
              <input
                type="checkbox"
                checked={settingsDraft.allowNodePkgFallback}
                onChange={(e) =>
                  setSettingsDraft({
                    ...settingsDraft,
                    allowNodePkgFallback: e.target.checked,
                  })
                }
                className="rounded border-slate-600 bg-[#0F172A] text-blue-600 focus:ring-blue-500"
              />
              Benarkan sokongan asas Node.js (<span className="font-mono">pkg</span>) jika{' '}
              <span className="font-mono">package.json</span> dikesan
            </label>

            <div className="pt-2">
              <button
                type="submit"
                disabled={busyAction === 'settings'}
                className="px-4 py-2 text-sm font-semibold text-white bg-blue-600 rounded-md hover:bg-blue-500 transition-colors disabled:opacity-50"
              >
                {busyAction === 'settings' ? 'Menyimpan...' : 'Simpan Tetapan'}
              </button>
            </div>
          </form>
        )}

        <div className="lg:col-span-6 space-y-6">
          <div className="bg-[#111827] border border-slate-800 rounded-lg p-6 space-y-4">
            <h3 className="text-base font-semibold text-slate-100">Penyelenggaraan Storan</h3>
            <div className="flex items-center justify-between gap-4 py-3 border-b border-slate-800">
              <div>
                <div className="text-sm font-medium text-slate-100">
                  Bersihkan Ruang Kerja Sementara
                </div>
                <div className="text-xs text-slate-400">
                  Padam semua repositori klon dan fail ekstrak sementara.
                </div>
              </div>
              <button
                type="button"
                disabled={busyAction === 'cleanup'}
                onClick={handleCleanupWorkspaces}
                className="px-3.5 py-2 text-xs font-medium text-slate-200 bg-slate-800 border border-slate-700 rounded-md hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                Bersihkan
              </button>
            </div>

            <div className="flex items-center justify-between gap-4 py-2">
              <div>
                <div className="text-sm font-medium text-slate-100">
                  Kosongkan Semua Sejarah Binaan
                </div>
                <div className="text-xs text-slate-400">
                  Padam semua rekod sejarah dan fail artifak dalam folder output.
                </div>
              </div>
              <button
                type="button"
                disabled={busyAction === 'clearBuilds'}
                onClick={handleClearBuilds}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-red-300 bg-red-950/60 border border-red-900 rounded-md hover:bg-red-900/60 transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                Padam Semua
              </button>
            </div>
          </div>

          {dashboard && (
            <div className="bg-[#111827] border border-slate-800 rounded-lg overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-800">
                <h3 className="text-sm font-semibold text-slate-100">Log Audit Pentadbir</h3>
              </div>
              <div className="divide-y divide-slate-800 max-h-64 overflow-y-auto log-scrollbar">
                {dashboard.auditLogs.length === 0 ? (
                  <p className="p-4 text-xs text-slate-400 text-center">Tiada aktiviti lagi.</p>
                ) : (
                  dashboard.auditLogs.map((entry) => (
                    <div key={entry.id} className="px-5 py-2.5 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-slate-200">{entry.details}</span>
                        <span className="text-slate-500 tabular-nums whitespace-nowrap shrink-0">
                          {new Date(entry.timestamp).toLocaleTimeString('ms-MY', {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                      </div>
                      <div className="text-slate-500 mt-0.5 font-mono">
                        {entry.actor} · {entry.action}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

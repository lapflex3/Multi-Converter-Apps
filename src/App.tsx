import { useCallback, useEffect, useState } from 'react';
import {
  ArrowRightLeft,
  Box,
  History,
  Menu,
  Monitor,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { AppSettings, BuildRecord, EnvironmentInfo } from './types/builder';
import {
  fetchBuilds,
  fetchEnvironment,
  fetchPublicSettings,
} from './services/api';
import { BuilderWorkbench } from './components/BuilderWorkbench';
import { MultiConverterView } from './components/MultiConverterView';
import { HistoryView } from './components/HistoryView';
import { ElectronView } from './components/ElectronView';
import { AdminPanel } from './components/AdminPanel';
import { OutputDrawerModal } from './components/OutputDrawerModal';

type ViewId = 'builder' | 'converter' | 'history' | 'electron' | 'admin';

const NAV_ITEMS: Array<{ id: ViewId; label: string; icon: typeof Box }> = [
  { id: 'builder', label: 'Pembina', icon: Box },
  { id: 'converter', label: 'Multi Converter', icon: ArrowRightLeft },
  { id: 'history', label: 'Sejarah Bina', icon: History },
  { id: 'electron', label: 'Electron Desktop', icon: Monitor },
  { id: 'admin', label: 'Panel Admin', icon: ShieldCheck },
];

const VIEW_TITLES: Record<ViewId, { heading: string; breadcrumb: string }> = {
  builder: { heading: 'Pembina .exe', breadcrumb: 'Pembina / Projek Baharu' },
  converter: {
    heading: 'Multi Converter',
    breadcrumb: 'Aplikasi · Imej · Dokumen · Disk (VHDX) · Universal (BIN/MSI/LUAC/BAT/CMD/PS1)',
  },
  history: { heading: 'Sejarah Binaan', breadcrumb: 'Sejarah Bina / Arkib' },
  electron: { heading: 'Electron Desktop', breadcrumb: 'Electron Desktop / Dokumentasi' },
  admin: { heading: 'Panel Admin', breadcrumb: 'Panel Admin / Superuser' },
};

export default function App() {
  const [activeView, setActiveView] = useState<ViewId>('builder');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [environment, setEnvironment] = useState<EnvironmentInfo | null>(null);
  const [defaults, setDefaults] = useState<Partial<AppSettings>>({});
  const [builds, setBuilds] = useState<BuildRecord[]>([]);
  const [outputModalRecord, setOutputModalRecord] = useState<BuildRecord | null>(null);

  const [adminToken, setAdminToken] = useState<string | null>(null);
  const [adminUser, setAdminUser] = useState<string | null>(null);

  const refreshGlobalData = useCallback(async () => {
    const [envData, pubSettings, buildList] = await Promise.all([
      fetchEnvironment().catch(() => null),
      fetchPublicSettings().catch(() => ({})),
      fetchBuilds().catch(() => [] as BuildRecord[]),
    ]);
    if (envData) setEnvironment(envData);
    setDefaults(pubSettings);
    setBuilds(buildList);
  }, []);

  useEffect(() => {
    void refreshGlobalData();
  }, [refreshGlobalData]);

  function handleSelectView(view: ViewId) {
    setActiveView(view);
    setMobileNavOpen(false);
  }

  function handleBuildFinished(record: BuildRecord) {
    setBuilds((prev) => {
      const exists = prev.some((b) => b.id === record.id);
      if (exists) return prev.map((b) => (b.id === record.id ? record : b));
      return [record, ...prev];
    });
  }

  const currentMeta = VIEW_TITLES[activeView];

  return (
    <div className="min-h-screen flex bg-[#0B1120] text-slate-100">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col w-60 shrink-0 bg-[#0F172A] border-r border-slate-800 sticky top-0 h-screen">
        <div className="px-5 h-16 flex items-center gap-2.5 border-b border-slate-800">
          <div className="w-8 h-8 rounded-md bg-blue-600 text-white flex items-center justify-center shrink-0">
            <Box className="w-4 h-4" aria-hidden="true" />
          </div>
          <span className="text-sm font-bold tracking-tight text-slate-100 whitespace-nowrap">
            RepoToExe Builder
          </span>
        </div>

        <nav className="flex-1 p-3 space-y-1" aria-label="Navigasi utama">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSelectView(item.id)}
                className={`w-full flex items-center justify-between gap-2.5 px-3 py-2.5 text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-blue-500/15 text-blue-300'
                    : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/70'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.id === 'history' && builds.length > 0 && (
                  <span className="text-xs font-mono text-slate-400 tabular-nums">
                    {builds.length}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-800 text-xs text-slate-400 space-y-1">
          <div className="font-medium text-slate-200">
            {window.repoToExeDesktop?.isElectron ? 'Mod Desktop Electron' : 'Mod Web & Electron'}
          </div>
          <div>
            Python: {environment?.pythonAvailable ? 'Tersedia' : 'Menyemak'}
            <span aria-hidden="true"> · </span>
            Git: {environment?.gitAvailable ? 'Tersedia' : 'Menyemak'}
          </div>
        </div>
      </aside>

      {/* Mobile Drawer Overlay */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/70"
            aria-hidden="true"
            onClick={() => setMobileNavOpen(false)}
          />
          <aside className="relative w-64 max-w-[80vw] bg-[#0F172A] h-full border-r border-slate-800 flex flex-col">
            <div className="px-4 h-14 flex items-center justify-between border-b border-slate-800">
              <span className="text-sm font-bold text-slate-100">RepoToExe Builder</span>
              <button
                type="button"
                aria-label="Tutup menu navigasi"
                onClick={() => setMobileNavOpen(false)}
                className="p-2 text-slate-400 hover:text-slate-100 rounded-md"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <nav className="p-3 space-y-1" aria-label="Navigasi mudah alih">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = activeView === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelectView(item.id)}
                    className={`w-full flex items-center gap-2.5 px-3 py-2.5 text-sm font-medium rounded-md transition-colors ${
                      active
                        ? 'bg-blue-500/15 text-blue-300'
                        : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/70'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                    {item.label}
                  </button>
                );
              })}
            </nav>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-16 bg-[#0F172A] border-b border-slate-800 px-4 sm:px-8 flex items-center justify-between gap-4 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              aria-label="Buka menu navigasi"
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden p-2 text-slate-400 hover:text-slate-100 hover:bg-slate-800 rounded-md"
            >
              <Menu className="w-5 h-5" />
            </button>
            <h1 className="text-base sm:text-lg font-semibold text-slate-100 truncate whitespace-nowrap">
              {currentMeta.heading}
            </h1>
            <span className="hidden md:inline text-xs text-slate-400 whitespace-nowrap">
              {currentMeta.breadcrumb}
            </span>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {adminUser ? (
              <button
                type="button"
                onClick={() => handleSelectView('admin')}
                className="text-xs font-medium text-blue-400 hover:underline whitespace-nowrap"
              >
                Admin: {adminUser}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => handleSelectView('admin')}
                className="lg:hidden px-3.5 py-2 text-xs font-medium text-slate-200 bg-slate-800 border border-slate-700 rounded-md hover:bg-slate-700 transition-colors whitespace-nowrap"
              >
                Panel Admin
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 px-4 sm:px-8 py-6 max-w-[1440px] w-full mx-auto">
          {activeView === 'builder' && (
            <BuilderWorkbench
              environment={environment}
              defaults={defaults}
              onBuildFinished={handleBuildFinished}
              onOpenOutput={(rec) => setOutputModalRecord(rec)}
              onGoToElectron={() => handleSelectView('electron')}
            />
          )}

          {activeView === 'converter' && <MultiConverterView />}

          {activeView === 'history' && (
            <HistoryView
              builds={builds}
              onRefresh={refreshGlobalData}
              onOpenOutput={(rec) => setOutputModalRecord(rec)}
              onGoToBuilder={() => handleSelectView('builder')}
            />
          )}

          {activeView === 'electron' && <ElectronView environment={environment} />}

          {activeView === 'admin' && (
            <AdminPanel
              token={adminToken}
              onTokenChange={(tok, user) => {
                setAdminToken(tok);
                setAdminUser(user);
              }}
              onDataChanged={refreshGlobalData}
            />
          )}
        </main>

        <footer className="border-t border-slate-800 bg-[#0F172A] px-4 sm:px-8 py-4 mt-auto">
          <div className="max-w-[1440px] mx-auto flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-400">
            <span className="font-medium text-slate-200">RazifApps™@Nasadef®</span>
            <span>RepoToExe Builder · Python PyInstaller, Multi Converter &amp; Electron Desktop</span>
          </div>
        </footer>
      </div>

      <OutputDrawerModal
        record={outputModalRecord}
        onClose={() => setOutputModalRecord(null)}
      />
    </div>
  );
}

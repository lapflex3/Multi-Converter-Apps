import { useEffect, useMemo, useState } from 'react';
import { Check, Copy, Download, Monitor } from 'lucide-react';
import type { EnvironmentInfo } from '../types/builder';
import { formatBytes } from '../utils/builderLogic';
import {
  downloadFileWithProgress,
  fetchElectronFiles,
  type TransferProgress,
} from '../services/api';
import { ProgressBar } from './ProgressBar';

interface ElectronViewProps {
  environment: EnvironmentInfo | null;
}

const FILE_TABS = [
  { key: 'AUTO_SETUP_BUILD_EXE.bat', label: 'AUTO_SETUP_BUILD_EXE.bat' },
  { key: 'README.md', label: 'README.md' },
  { key: 'electron/main.cjs', label: 'electron/main.cjs' },
  { key: 'electron/preload.cjs', label: 'electron/preload.cjs' },
  { key: 'electron-builder.yml', label: 'electron-builder.yml' },
];

export function ElectronView({ environment }: ElectronViewProps) {
  const [files, setFiles] = useState<Record<string, string>>({});
  const [activeKey, setActiveKey] = useState('AUTO_SETUP_BUILD_EXE.bat');
  const [copied, setCopied] = useState(false);
  const [loading, setLoading] = useState(true);
  const [dlState, setDlState] = useState<{
    active: boolean;
    percent: number | null;
    statusText: string;
    detail?: string;
    tone: 'blue' | 'emerald' | 'red';
  } | null>(null);

  useEffect(() => {
    fetchElectronFiles()
      .then((data) => setFiles(data))
      .finally(() => setLoading(false));
  }, []);

  const currentContent = files[activeKey] || '';

  const readiness = useMemo(() => {
    if (!environment) return { ready: 0, total: 10, percent: 0 };
    const checks = [
      Boolean(environment.nodeVersion),
      environment.gitAvailable,
      environment.pythonAvailable,
      environment.pyinstallerAvailable,
      Boolean(environment.ffmpegAvailable),
      Boolean(environment.dpkgDebAvailable),
      Boolean(environment.dotnetAvailable),
      Boolean(environment.wixAvailable),
      Boolean(environment.qemuImgAvailable),
      Boolean(environment.luacAvailable),
    ];
    const ready = checks.filter(Boolean).length;
    return {
      ready,
      total: checks.length,
      percent: Math.round((ready / checks.length) * 100),
    };
  }, [environment]);

  async function handleCopy() {
    if (!currentContent) return;
    await navigator.clipboard.writeText(currentContent);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }

  async function handleDownloadBat() {
    setDlState({
      active: true,
      percent: 0,
      statusText: 'Memulakan muat turun...',
      detail: 'AUTO_SETUP_BUILD_EXE.bat',
      tone: 'blue',
    });
    try {
      const result = await downloadFileWithProgress(
        '/api/electron/download-bat',
        'AUTO_SETUP_BUILD_EXE.bat',
        (p: TransferProgress) => {
          setDlState({
            active: true,
            percent: p.percent,
            statusText: 'Memuat turun skrip...',
            detail:
              p.total > 0
                ? `${formatBytes(p.loaded)} / ${formatBytes(p.total)}`
                : formatBytes(p.loaded),
            tone: 'blue',
          });
        }
      );
      setDlState({
        active: false,
        percent: 100,
        statusText: 'Muat turun selesai',
        detail: `AUTO_SETUP_BUILD_EXE.bat (${formatBytes(result.sizeBytes)})`,
        tone: 'emerald',
      });
    } catch (err) {
      setDlState({
        active: false,
        percent: 100,
        statusText: 'Gagal memuat turun',
        detail: err instanceof Error ? err.message : 'Ralat rangkaian.',
        tone: 'red',
      });
    }
  }

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-[#111827] border border-slate-800 rounded-lg p-6 space-y-4">
          <div className="flex items-start gap-3">
            <div className="p-2.5 bg-slate-800 rounded-md text-blue-400 shrink-0">
              <Monitor className="w-5 h-5" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-100">
                Seni Bina Aplikasi Desktop Electron
              </h2>
              <p className="text-sm text-slate-400 mt-1 leading-relaxed">
                RepoToExe Builder sedia bersepadu dengan rangka kerja Electron menggunakan{' '}
                <span className="font-mono text-xs text-slate-200">contextIsolation</span>, dialog
                fail/folder natif melalui IPC,{' '}
                <span className="font-mono text-xs text-slate-200">shell.openPath</span>, dan
                konfigurasi{' '}
                <span className="font-mono text-xs text-slate-200">electron-builder</span> untuk
                menjana pemasang Windows <span className="font-mono text-xs text-slate-200">.exe</span>.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-3 border-t border-slate-800">
            <div className="space-y-2">
              <h3 className="text-xs font-semibold text-slate-200">
                1-Click Auto Setup, Install &amp; Build (Windows)
              </h3>
              <p className="text-xs text-slate-400 leading-relaxed">
                Muat turun dan dwi-klik fail <span className="font-mono text-slate-200">.bat</span>{' '}
                di folder akar projek untuk auto-pasang semua driver dan bahasa (VC++, Node.js, Git,
                Python, PyInstaller, FFmpeg, .NET/WiX, QEMU, Lua, pkg, Electron), auto-fix ralat,
                dan bina fail <span className="font-mono text-slate-200">.exe</span> bersama paparan
                progressbar langsung.
              </p>
              <button
                type="button"
                disabled={dlState?.active}
                onClick={() => void handleDownloadBat()}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-white bg-blue-600 rounded-md hover:bg-blue-500 transition-colors mt-1 disabled:opacity-60"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                {dlState?.active ? 'Memuat Turun...' : 'Muat Turun AUTO_SETUP_BUILD_EXE.bat'}
              </button>
            </div>
            <div className="space-y-1.5">
              <h3 className="text-xs font-semibold text-slate-200">
                Arahan Manual (Terminal)
              </h3>
              <pre className="p-2.5 bg-[#0F172A] border border-slate-800 rounded font-mono text-xs text-slate-200 overflow-x-auto">
                npm install -D electron electron-builder{'\n'}npm run electron:build
              </pre>
            </div>
          </div>

          {dlState && (
            <ProgressBar
              label="Muat Turun Skrip Setup"
              statusText={dlState.statusText}
              percent={dlState.percent}
              tone={dlState.tone}
              detail={dlState.detail}
            />
          )}
        </div>

        <div className="bg-[#111827] border border-slate-800 rounded-lg p-6 space-y-3">
          <h2 className="text-sm font-semibold text-slate-100">Status Mod Aplikasi</h2>
          <ProgressBar
            compact
            label="Kesiapan Bahasa & Driver"
            statusText={environment ? `${readiness.ready}/${readiness.total}` : 'Menyemak'}
            percent={environment ? readiness.percent : null}
            tone={readiness.percent === 100 ? 'emerald' : 'blue'}
          />
          <dl className="divide-y divide-slate-800 text-xs">
            <div className="flex items-center justify-between py-2">
              <dt className="text-slate-400">Mod Semasa</dt>
              <dd className="font-medium text-slate-100">
                {window.repoToExeDesktop?.isElectron ? 'Desktop Electron' : 'Pelayar Web'}
              </dd>
            </div>
            <div className="flex items-center justify-between py-2">
              <dt className="text-slate-400">Platform Hos</dt>
              <dd className="font-mono text-slate-200">
                {environment ? `${environment.platform} (${environment.arch})` : '-'}
              </dd>
            </div>
            <div className="flex items-center justify-between py-2">
              <dt className="text-slate-400">Node.js</dt>
              <dd className="font-mono text-slate-200 tabular-nums">
                {environment?.nodeVersion || '-'}
              </dd>
            </div>
            <div className="flex items-start justify-between gap-3 py-2">
              <dt className="text-slate-400 shrink-0">Target Binaan</dt>
              <dd className="font-mono text-slate-200 text-right leading-snug">
                <span className="block">NSIS · Portable</span>
                <span className="block">DMG · AppImage</span>
              </dd>
            </div>
            <div className="flex items-center justify-between py-2">
              <dt className="text-slate-400">FFmpeg / dpkg-deb</dt>
              <dd className="font-mono text-slate-200">
                {environment
                  ? `${environment.ffmpegAvailable ? 'OK' : 'Tiada'} / ${
                      environment.dpkgDebAvailable ? 'OK' : 'Tiada'
                    }`
                  : '-'}
              </dd>
            </div>
            <div className="flex items-center justify-between py-2">
              <dt className="text-slate-400">.NET / WiX MSI</dt>
              <dd className="font-mono text-slate-200">
                {environment
                  ? `${environment.dotnetAvailable ? 'OK' : 'Auto .bat'} / ${
                      environment.wixAvailable ? 'OK' : 'Auto .bat'
                    }`
                  : '-'}
              </dd>
            </div>
            <div className="flex items-center justify-between py-2">
              <dt className="text-slate-400">QEMU / Lua</dt>
              <dd className="font-mono text-slate-200">
                {environment
                  ? `${environment.qemuImgAvailable ? 'OK' : 'Terbina'} / ${
                      environment.luacAvailable ? 'OK' : 'Terbina'
                    }`
                  : '-'}
              </dd>
            </div>
          </dl>
        </div>
      </div>

      <div className="bg-[#111827] border border-slate-800 rounded-lg overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-slate-800 bg-[#0F172A]">
          <div className="flex flex-wrap items-center gap-1">
            {FILE_TABS.map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => setActiveKey(tab.key)}
                className={`px-3 py-1.5 text-xs font-mono rounded transition-colors whitespace-nowrap ${
                  activeKey === tab.key
                    ? 'bg-slate-800 text-slate-100 border border-slate-700'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            {activeKey === 'AUTO_SETUP_BUILD_EXE.bat' && (
              <button
                type="button"
                disabled={dlState?.active}
                onClick={() => void handleDownloadBat()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-600 rounded-md hover:bg-blue-500 transition-colors whitespace-nowrap disabled:opacity-60"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                {dlState?.active ? 'Memuat Turun...' : 'Muat Turun .bat'}
              </button>
            )}
            <button
              type="button"
              onClick={handleCopy}
              disabled={!currentContent}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-200 bg-slate-800 border border-slate-700 rounded-md hover:bg-slate-700 transition-colors whitespace-nowrap disabled:opacity-40"
            >
              {copied ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                  Disalin
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                  Salin Kandungan
                </>
              )}
            </button>
          </div>
        </div>

        <pre className="p-5 text-xs leading-relaxed font-mono bg-[#060A13] text-slate-300 overflow-auto max-h-[480px] log-scrollbar whitespace-pre">
          {loading ? 'Memuat kandungan fail...' : currentContent || 'Fail tidak ditemui.'}
        </pre>
      </div>
    </div>
  );
}

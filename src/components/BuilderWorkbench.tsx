import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  FolderOpen,
  GitBranch,
  Image as ImageIcon,
  Play,
  Square,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  AnalyzedProject,
  AppSettings,
  BuildConfig,
  BuildRecord,
  BuildStatus,
  BundleMode,
  ConsoleMode,
  EnvironmentInfo,
} from '../types/builder';
import {
  buildCommandArgs,
  formatBytes,
  normalizeOutputName,
  validateEntryPoint,
  validateGithubUrl,
  validateIconFilename,
  validateOutputDir,
} from '../utils/builderLogic';
import {
  analyzeGithubRepo,
  analyzeLocalFolderFiles,
  analyzeZipFile,
  cancelBuild,
  loadSampleProject,
  startBuild,
  uploadIconFile,
  type TransferProgress,
} from '../services/api';
import { ProgressBar } from './ProgressBar';

interface BuilderWorkbenchProps {
  environment: EnvironmentInfo | null;
  defaults: Partial<AppSettings>;
  onBuildFinished: (record: BuildRecord) => void;
  onOpenOutput: (record: BuildRecord) => void;
  onGoToElectron: () => void;
}

type SourceTab = 'github' | 'zip' | 'local';

const STATUS_TEXT: Record<BuildStatus, string> = {
  idle: 'Sedia',
  running: 'Sedang Membina',
  completed: 'Berjaya',
  artifact_ready: 'Pakej Sedia',
  failed: 'Ralat',
  cancelled: 'Dihentikan',
};

export function BuilderWorkbench({
  environment,
  defaults,
  onBuildFinished,
  onOpenOutput,
  onGoToElectron,
}: BuilderWorkbenchProps) {
  const [sourceTab, setSourceTab] = useState<SourceTab>('github');
  const [githubUrl, setGithubUrl] = useState('');
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analyzeProgress, setAnalyzeProgress] = useState<{
    label: string;
    statusText: string;
    percent: number | null;
    detail?: string;
    tone: 'blue' | 'emerald' | 'red';
  } | null>(null);
  const [sourceError, setSourceError] = useState<string | null>(null);
  const [project, setProject] = useState<AnalyzedProject | null>(null);

  const [entryPoint, setEntryPoint] = useState('');
  const [manualEntry, setManualEntry] = useState(false);
  const [outputName, setOutputName] = useState('MyApp');
  const [bundleMode, setBundleMode] = useState<BundleMode>(defaults.defaultBundleMode || 'onefile');
  const [consoleMode, setConsoleMode] = useState<ConsoleMode>(
    defaults.defaultConsoleMode || 'windowed'
  );
  const [outputDir, setOutputDir] = useState(defaults.defaultOutputDir || './dist_output');
  const [iconFilename, setIconFilename] = useState<string | null>(null);
  const [iconStoredPath, setIconStoredPath] = useState<string | null>(null);
  const [configError, setConfigError] = useState<string | null>(null);

  const [activeBuild, setActiveBuild] = useState<BuildRecord | null>(null);
  const [buildStatus, setBuildStatus] = useState<BuildStatus>('idle');
  const [logs, setLogs] = useState<string[]>([]);
  const [copiedLog, setCopiedLog] = useState(false);
  const [copiedCmd, setCopiedCmd] = useState(false);

  const eventSourceRef = useRef<EventSource | null>(null);
  const logContainerRef = useRef<HTMLDivElement | null>(null);
  const zipInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const iconInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (defaults.defaultOutputDir && !project) setOutputDir(defaults.defaultOutputDir);
    if (defaults.defaultBundleMode && !project) setBundleMode(defaults.defaultBundleMode);
    if (defaults.defaultConsoleMode && !project) setConsoleMode(defaults.defaultConsoleMode);
  }, [defaults.defaultBundleMode, defaults.defaultConsoleMode, defaults.defaultOutputDir, project]);

  useEffect(() => {
    if (logContainerRef.current) {
      logContainerRef.current.scrollTop = logContainerRef.current.scrollHeight;
    }
  }, [logs]);

  useEffect(() => {
    return () => {
      eventSourceRef.current?.close();
    };
  }, []);

  function applyAnalyzedProject(data: AnalyzedProject) {
    setProject(data);
    setEntryPoint(data.recommendedEntryPoint || data.entryPoints[0] || '');
    setManualEntry(data.entryPoints.length === 0);
    setOutputName(data.recommendedOutputName || 'MyApp');
    setSourceError(null);
    setConfigError(null);
    setLogs((prev) => [
      ...prev,
      `[INFO] Projek dianalisis: ${data.projectName} (${data.projectKind.toUpperCase()}) · ${data.fileCount} fail · entry: ${
        data.recommendedEntryPoint || 'tiada'
      }`,
    ]);
  }

  async function handleAnalyzeGithub(e?: React.FormEvent) {
    e?.preventDefault();
    const check = validateGithubUrl(githubUrl);
    if (!check.valid) {
      setSourceError(check.error || 'URL GitHub tidak sah.');
      return;
    }
    setIsAnalyzing(true);
    setSourceError(null);
    setAnalyzeProgress({
      label: 'Repositori GitHub',
      statusText: 'Memuat turun & mengklon...',
      percent: null,
      detail: githubUrl.trim(),
      tone: 'blue',
    });
    try {
      const data = await analyzeGithubRepo(githubUrl);
      applyAnalyzedProject(data);
      setAnalyzeProgress({
        label: 'Repositori GitHub',
        statusText: 'Analisis selesai',
        percent: 100,
        detail: `${data.projectName} · ${data.fileCount} fail`,
        tone: 'emerald',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal menganalisis repositori GitHub.';
      setSourceError(msg);
      setAnalyzeProgress({
        label: 'Repositori GitHub',
        statusText: 'Gagal',
        percent: 100,
        detail: msg,
        tone: 'red',
      });
    } finally {
      setIsAnalyzing(false);
    }
  }

  async function handleZipSelected(file: File | undefined) {
    if (!file) return;
    if (!/\.zip$/i.test(file.name)) {
      setSourceError('Sila pilih fail arkib berformat .zip yang sah.');
      return;
    }
    setIsAnalyzing(true);
    setSourceError(null);
    setAnalyzeProgress({
      label: 'Muat Naik Fail ZIP',
      statusText: 'Memulakan muat naik...',
      percent: 0,
      detail: `${file.name} (${formatBytes(file.size)})`,
      tone: 'blue',
    });
    try {
      const data = await analyzeZipFile(file, (p: TransferProgress) => {
        setAnalyzeProgress({
          label: 'Muat Naik Fail ZIP',
          statusText: p.phase === 'processing' ? 'Mengekstrak & mengesan projek...' : 'Memuat naik...',
          percent: p.phase === 'processing' ? null : p.percent,
          detail:
            p.phase === 'uploading' && p.total > 0
              ? `${formatBytes(p.loaded)} / ${formatBytes(p.total)}`
              : file.name,
          tone: 'blue',
        });
      });
      applyAnalyzedProject(data);
      setAnalyzeProgress({
        label: 'Fail ZIP',
        statusText: 'Selesai diekstrak',
        percent: 100,
        detail: `${data.projectName} · ${data.fileCount} fail`,
        tone: 'emerald',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Fail ZIP rosak atau gagal diekstrak.';
      setSourceError(msg);
      setAnalyzeProgress({
        label: 'Fail ZIP',
        statusText: 'Gagal',
        percent: 100,
        detail: msg,
        tone: 'red',
      });
    } finally {
      setIsAnalyzing(false);
      if (zipInputRef.current) zipInputRef.current.value = '';
    }
  }

  async function handleFolderSelected(files: FileList | null) {
    if (!files || files.length === 0) return;
    setIsAnalyzing(true);
    setSourceError(null);
    setAnalyzeProgress({
      label: 'Folder Tempatan',
      statusText: 'Memuat naik fail...',
      percent: 0,
      detail: `${files.length} fail dipilih`,
      tone: 'blue',
    });
    try {
      const data = await analyzeLocalFolderFiles(files, (p: TransferProgress) => {
        setAnalyzeProgress({
          label: 'Folder Tempatan',
          statusText: p.phase === 'processing' ? 'Mengimbas struktur projek...' : 'Memuat naik...',
          percent: p.phase === 'processing' ? null : p.percent,
          detail:
            p.phase === 'uploading' && p.total > 0
              ? `${formatBytes(p.loaded)} / ${formatBytes(p.total)}`
              : `${files.length} fail`,
          tone: 'blue',
        });
      });
      applyAnalyzedProject(data);
      setAnalyzeProgress({
        label: 'Folder Tempatan',
        statusText: 'Analisis selesai',
        percent: 100,
        detail: `${data.projectName} · ${data.fileCount} fail`,
        tone: 'emerald',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal membaca folder tempatan.';
      setSourceError(msg);
      setAnalyzeProgress({
        label: 'Folder Tempatan',
        statusText: 'Gagal',
        percent: 100,
        detail: msg,
        tone: 'red',
      });
    } finally {
      setIsAnalyzing(false);
      if (folderInputRef.current) folderInputRef.current.value = '';
    }
  }

  async function handleNativeFolderClick() {
    if (window.repoToExeDesktop?.isElectron) {
      const selected = await window.repoToExeDesktop.selectFolder();
      if (selected) {
        setLogs((prev) => [...prev, `[INFO] Folder desktop dipilih: ${selected}`]);
      }
      return;
    }
    folderInputRef.current?.click();
  }

  async function handleSample(kind: 'python' | 'nodejs') {
    setIsAnalyzing(true);
    setSourceError(null);
    setAnalyzeProgress({
      label: kind === 'python' ? 'Contoh Python' : 'Contoh Node.js',
      statusText: 'Menyediakan ruang kerja...',
      percent: null,
      tone: 'blue',
    });
    try {
      const data = await loadSampleProject(kind);
      applyAnalyzedProject(data);
      setAnalyzeProgress({
        label: kind === 'python' ? 'Contoh Python' : 'Contoh Node.js',
        statusText: 'Sedia untuk dibina',
        percent: 100,
        detail: `${data.projectName} · ${data.fileCount} fail`,
        tone: 'emerald',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal memuat projek contoh.';
      setSourceError(msg);
      setAnalyzeProgress({
        label: 'Projek Contoh',
        statusText: 'Gagal',
        percent: 100,
        detail: msg,
        tone: 'red',
      });
    } finally {
      setIsAnalyzing(false);
    }
  }

  async function handleIconUpload(file: File | undefined) {
    if (!file) return;
    const check = validateIconFilename(file.name);
    if (!check.valid) {
      setConfigError(check.error || 'Fail ikon mestilah .ico.');
      return;
    }
    setConfigError(null);
    try {
      const uploaded = await uploadIconFile(file);
      setIconFilename(uploaded.iconFilename);
      setIconStoredPath(uploaded.iconStoredPath);
    } catch (err) {
      setConfigError(err instanceof Error ? err.message : 'Gagal memuat naik fail ikon.');
    } finally {
      if (iconInputRef.current) iconInputRef.current.value = '';
    }
  }

  const commandPreview = useMemo(() => {
    const kind = project?.projectKind || 'python';
    const preview = buildCommandArgs({
      projectKind: kind,
      entryPoint: entryPoint || 'main.py',
      outputName: outputName || 'MyApp',
      bundleMode,
      consoleMode,
      outputDir: outputDir || './dist_output',
      iconPath: iconFilename,
    });
    return preview.displayCommand;
  }, [bundleMode, consoleMode, entryPoint, iconFilename, outputDir, outputName, project]);

  const normalizedExe = useMemo(() => normalizeOutputName(outputName), [outputName]);

  async function handleStartBuild() {
    setConfigError(null);
    if (!project) {
      setConfigError('Sila pilih dan analisis sumber projek terlebih dahulu.');
      return;
    }

    const entryCheck = validateEntryPoint(entryPoint, project.projectKind);
    if (!entryCheck.valid) {
      setConfigError(entryCheck.error || 'Sila pilih fail entry point yang sah.');
      return;
    }

    if (!normalizedExe.valid) {
      setConfigError(normalizedExe.error || 'Nama output .exe tidak sah.');
      return;
    }

    const outDirCheck = validateOutputDir(outputDir);
    if (!outDirCheck.valid) {
      setConfigError(outDirCheck.error || 'Folder output tidak sah.');
      return;
    }

    eventSourceRef.current?.close();
    setBuildStatus('running');
    setLogs([]);

    const config: BuildConfig = {
      workspaceId: project.workspaceId,
      projectName: project.projectName,
      sourceType: project.sourceType,
      sourceLabel: project.sourceLabel,
      projectKind: project.projectKind,
      entryPoint: entryCheck.normalized!,
      outputName: normalizedExe.stem,
      bundleMode,
      consoleMode,
      outputDir: outDirCheck.normalized || './dist_output',
      iconFilename,
      iconStoredPath,
    };

    try {
      const created = await startBuild(config);
      setActiveBuild(created);

      const es = new EventSource(`/api/builds/${encodeURIComponent(created.id)}/stream`);
      eventSourceRef.current = es;

      es.onmessage = (event) => {
        try {
          const payload = JSON.parse(event.data) as {
            type: 'snapshot' | 'log' | 'status' | 'artifacts' | 'done';
            line?: string;
            status?: BuildStatus;
            artifacts?: BuildRecord['artifacts'];
            record?: BuildRecord;
          };

          if (payload.type === 'snapshot' && payload.record) {
            setLogs(payload.record.logs);
            setBuildStatus(payload.record.status);
            setActiveBuild(payload.record);
          } else if (payload.type === 'log' && payload.line) {
            setLogs((prev) => [...prev, payload.line!]);
          } else if (payload.type === 'status' && payload.status) {
            setBuildStatus(payload.status);
          } else if (payload.type === 'artifacts' && payload.artifacts) {
            setActiveBuild((prev) => (prev ? { ...prev, artifacts: payload.artifacts! } : prev));
          } else if (payload.type === 'done' && payload.record) {
            setActiveBuild(payload.record);
            setBuildStatus(payload.record.status);
            setLogs(payload.record.logs);
            onBuildFinished(payload.record);
            es.close();
          }
        } catch {
          // ignore
        }
      };

      es.onerror = () => {
        es.close();
      };
    } catch (err) {
      setBuildStatus('failed');
      const msg = err instanceof Error ? err.message : 'Gagal memulakan proses pembinaan.';
      setConfigError(msg);
      setLogs([`[RALAT] ${msg}`]);
    }
  }

  async function handleCancelBuild() {
    if (!activeBuild) return;
    try {
      await cancelBuild(activeBuild.id);
    } catch {
      // ignore
    }
  }

  async function handleOpenOutputFolder() {
    if (!activeBuild) return;
    if (window.repoToExeDesktop?.isElectron) {
      await window.repoToExeDesktop.openOutputFolder(activeBuild.outputDir);
    }
    onOpenOutput(activeBuild);
  }

  async function handleCopyLogs() {
    if (logs.length === 0) return;
    await navigator.clipboard.writeText(logs.join('\n'));
    setCopiedLog(true);
    setTimeout(() => setCopiedLog(false), 1800);
  }

  async function handleCopyCmd() {
    await navigator.clipboard.writeText(commandPreview);
    setCopiedCmd(true);
    setTimeout(() => setCopiedCmd(false), 1800);
  }

  const bundleArtifact = activeBuild?.artifacts.find((a) => a.kind === 'archive');

  const buildProgress = useMemo(() => {
    if (buildStatus === 'idle') return null;
    if (buildStatus === 'completed') {
      return { percent: 100, statusText: 'Binaan selesai', tone: 'emerald' as const };
    }
    if (buildStatus === 'artifact_ready') {
      return { percent: 100, statusText: 'Pakej skrip & spec sedia', tone: 'amber' as const };
    }
    if (buildStatus === 'failed') {
      return { percent: 100, statusText: 'Proses gagal', tone: 'red' as const };
    }
    if (buildStatus === 'cancelled') {
      return { percent: 100, statusText: 'Dihentikan pengguna', tone: 'red' as const };
    }
    const lastLine = logs[logs.length - 1] || '';
    const pct = Math.min(92, 12 + logs.length * 8);
    return {
      percent: logs.length === 0 ? null : pct,
      statusText: lastLine ? 'Menjalankan pembinaan...' : 'Memulakan proses...',
      tone: 'blue' as const,
      detail: lastLine || undefined,
    };
  }, [buildStatus, logs]);

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
      {/* Left Configuration Column */}
      <div className="xl:col-span-7 bg-[#111827] border border-slate-800 rounded-lg divide-y divide-slate-800">
        <section className="p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-100">1. Sumber Projek</h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Pilih repositori GitHub, muat naik fail ZIP, atau buka folder tempatan.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={isAnalyzing}
                onClick={() => handleSample('python')}
                className="text-xs font-medium text-blue-400 hover:text-blue-300 hover:underline whitespace-nowrap disabled:opacity-50"
              >
                Contoh Python
              </button>
              <span aria-hidden="true" className="text-slate-600">
                ·
              </span>
              <button
                type="button"
                disabled={isAnalyzing}
                onClick={() => handleSample('nodejs')}
                className="text-xs font-medium text-slate-400 hover:text-slate-200 hover:underline whitespace-nowrap disabled:opacity-50"
              >
                Contoh Node.js
              </button>
            </div>
          </div>

          <div
            className="grid grid-cols-3 gap-1 p-1 bg-[#0F172A] border border-slate-800 rounded-md"
            role="tablist"
            aria-label="Sumber projek"
          >
            {(
              [
                { id: 'github', label: 'Pautan GitHub', short: 'GitHub' },
                { id: 'zip', label: 'Fail ZIP', short: 'Fail ZIP' },
                { id: 'local', label: 'Folder Tempatan', short: 'Tempatan' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={sourceTab === tab.id}
                onClick={() => {
                  setSourceTab(tab.id);
                  setSourceError(null);
                }}
                className={`py-2 px-2 sm:px-3 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                  sourceTab === tab.id
                    ? 'bg-slate-800 text-slate-100'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <span className="sm:hidden">{tab.short}</span>
                <span className="hidden sm:inline">{tab.label}</span>
              </button>
            ))}
          </div>

          {sourceTab === 'github' && (
            <form onSubmit={handleAnalyzeGithub} className="space-y-2.5">
              <label htmlFor="github-url" className="block text-xs font-medium text-slate-300">
                URL Repositori GitHub (HTTPS)
              </label>
              <div className="flex flex-col sm:flex-row gap-2.5">
                <div className="relative flex-1">
                  <GitBranch
                    className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    id="github-url"
                    type="text"
                    value={githubUrl}
                    onChange={(e) => setGithubUrl(e.target.value)}
                    placeholder="https://github.com/pengguna/nama-repositori"
                    className="w-full pl-9 pr-3 py-2.5 text-sm bg-[#0F172A] text-slate-100 placeholder:text-slate-500 border border-slate-700 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                  />
                </div>
                <button
                  type="submit"
                  disabled={isAnalyzing}
                  className="px-4 py-2.5 text-sm font-medium text-slate-100 bg-slate-800 border border-slate-700 rounded-md hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
                >
                  {isAnalyzing ? 'Menganalisis...' : 'Analisis Repo'}
                </button>
              </div>
              <p className="text-xs text-slate-500">
                Repositori akan diklon ke folder kerja sementara secara automatik.
              </p>
            </form>
          )}

          {sourceTab === 'zip' && (
            <div className="space-y-2">
              <label htmlFor="zip-file-input" className="block text-xs font-medium text-slate-300">
                Fail ZIP Repositori GitHub
              </label>
              <input
                ref={zipInputRef}
                id="zip-file-input"
                type="file"
                accept=".zip,application/zip"
                className="sr-only"
                onChange={(e) => void handleZipSelected(e.target.files?.[0])}
              />
              <button
                type="button"
                disabled={isAnalyzing}
                onClick={() => zipInputRef.current?.click()}
                className="w-full flex flex-col items-center justify-center gap-2 py-8 px-4 border border-dashed border-slate-700 rounded-md bg-[#0F172A] hover:bg-slate-800/70 hover:border-blue-500 transition-colors disabled:opacity-50"
              >
                <Upload className="w-5 h-5 text-slate-400" aria-hidden="true" />
                <span className="text-sm font-medium text-slate-200">
                  {isAnalyzing ? 'Mengekstrak arkib ZIP...' : 'Klik untuk pilih fail .zip'}
                </span>
                <span className="text-xs text-slate-500">
                  Folder akar projek dan entry point akan dikesan secara automatik
                </span>
              </button>
            </div>
          )}

          {sourceTab === 'local' && (
            <div className="space-y-2">
              <label
                htmlFor="folder-file-input"
                className="block text-xs font-medium text-slate-300"
              >
                Folder Projek Tempatan
              </label>
              <input
                ref={folderInputRef}
                id="folder-file-input"
                type="file"
                multiple
                webkitdirectory=""
                className="sr-only"
                onChange={(e) => void handleFolderSelected(e.target.files)}
              />
              <button
                type="button"
                disabled={isAnalyzing}
                onClick={() => void handleNativeFolderClick()}
                className="w-full flex flex-col items-center justify-center gap-2 py-8 px-4 border border-dashed border-slate-700 rounded-md bg-[#0F172A] hover:bg-slate-800/70 hover:border-blue-500 transition-colors disabled:opacity-50"
              >
                <FolderOpen className="w-5 h-5 text-slate-400" aria-hidden="true" />
                <span className="text-sm font-medium text-slate-200">
                  {isAnalyzing ? 'Membaca fail folder...' : 'Pilih Folder Tempatan'}
                </span>
                <span className="text-xs text-slate-500">
                  {window.repoToExeDesktop?.isElectron
                    ? 'Menggunakan dialog folder natif Electron'
                    : 'Buka pemilih direktori untuk memuat fail projek ke ruang kerja'}
                </span>
              </button>
            </div>
          )}

          {analyzeProgress && (
            <ProgressBar
              label={analyzeProgress.label}
              statusText={analyzeProgress.statusText}
              percent={analyzeProgress.percent}
              tone={analyzeProgress.tone}
              detail={analyzeProgress.detail}
            />
          )}

          {sourceError && (
            <div
              role="alert"
              className="flex items-start gap-2.5 p-3 bg-red-950/50 border border-red-800/70 rounded-md text-xs text-red-200"
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-400" aria-hidden="true" />
              <span>{sourceError}</span>
            </div>
          )}

          {project && (
            <div className="pt-2 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 py-2.5 px-3.5 bg-[#0F172A] border border-slate-800 rounded-md text-xs">
                <div className="flex flex-wrap items-center gap-2 text-slate-300">
                  <span className="font-semibold text-slate-100">{project.projectName}</span>
                  <span aria-hidden="true" className="text-slate-600">
                    ·
                  </span>
                  <span className="font-medium capitalize">
                    Jenis: {project.projectKind === 'nodejs' ? 'Node.js' : project.projectKind}
                  </span>
                  <span aria-hidden="true" className="text-slate-600">
                    ·
                  </span>
                  <span className="tabular-nums">{project.fileCount} fail</span>
                  {project.rootRelativePath && (
                    <>
                      <span aria-hidden="true" className="text-slate-600">
                        ·
                      </span>
                      <span className="font-mono text-slate-400">
                        Akar: {project.rootRelativePath}
                      </span>
                    </>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setProject(null);
                    setEntryPoint('');
                  }}
                  aria-label="Kosongkan projek yang dipilih"
                  className="text-slate-500 hover:text-slate-200 p-1"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              {project.warnings.map((w, idx) => (
                <div
                  key={idx}
                  role="alert"
                  className="flex items-start gap-2.5 p-3 bg-amber-950/50 border border-amber-800/70 rounded-md text-xs text-amber-200 leading-relaxed"
                >
                  <AlertTriangle
                    className="w-4 h-4 shrink-0 mt-0.5 text-amber-400"
                    aria-hidden="true"
                  />
                  <span>{w}</span>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="p-6 space-y-5">
          <div>
            <h2 className="text-base font-semibold text-slate-100">2. Tetapan Pembinaan .exe</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Konfigurasi entry point, nama fail output, ikon opsyenal dan mod pembungkusan.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label htmlFor="entry-point" className="text-xs font-medium text-slate-300">
                  Entry Point / Fail Utama
                </label>
                {project && project.entryPoints.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setManualEntry((m) => !m)}
                    className="text-xs text-blue-400 hover:underline"
                  >
                    {manualEntry ? 'Pilih senarai' : 'Tulis manual'}
                  </button>
                )}
              </div>
              {project && project.entryPoints.length > 0 && !manualEntry ? (
                <select
                  id="entry-point"
                  value={entryPoint}
                  onChange={(e) => setEntryPoint(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-[#0F172A] text-slate-100 border border-slate-700 rounded-md font-mono focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                >
                  {project.entryPoints.map((ep) => (
                    <option key={ep} value={ep}>
                      {ep}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  id="entry-point"
                  type="text"
                  value={entryPoint}
                  onChange={(e) => setEntryPoint(e.target.value)}
                  placeholder="main.py atau app.py"
                  className="w-full px-3 py-2 text-sm bg-[#0F172A] text-slate-100 placeholder:text-slate-500 border border-slate-700 rounded-md font-mono focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                />
              )}
            </div>

            <div className="space-y-1.5">
              <label htmlFor="output-name" className="text-xs font-medium text-slate-300">
                Nama Output (.exe)
              </label>
              <div className="flex items-center border border-slate-700 rounded-md overflow-hidden focus-within:ring-2 focus-within:ring-blue-500 focus-within:border-blue-500">
                <input
                  id="output-name"
                  type="text"
                  value={outputName}
                  onChange={(e) => setOutputName(e.target.value)}
                  placeholder="MyApp"
                  className="flex-1 min-w-0 px-3 py-2 text-sm bg-[#0F172A] text-slate-100 focus:outline-none font-mono"
                />
                <span className="px-3 py-2 text-xs font-mono text-slate-400 bg-slate-800 border-l border-slate-700 select-none">
                  .exe
                </span>
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="output-dir" className="text-xs font-medium text-slate-300">
                Folder Output
              </label>
              <input
                id="output-dir"
                type="text"
                value={outputDir}
                onChange={(e) => setOutputDir(e.target.value)}
                placeholder="./dist_output"
                className="w-full px-3 py-2 text-sm bg-[#0F172A] text-slate-100 placeholder:text-slate-500 border border-slate-700 rounded-md font-mono focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
              />
            </div>

            <div className="space-y-1.5">
              <span id="icon-field-label" className="block text-xs font-medium text-slate-300">
                Ikon Aplikasi (.ico, opsyenal)
              </span>
              <input
                ref={iconInputRef}
                type="file"
                accept=".ico"
                tabIndex={-1}
                aria-hidden="true"
                className="hidden"
                onChange={(e) => void handleIconUpload(e.target.files?.[0])}
              />
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  aria-describedby="icon-field-label"
                  onClick={() => iconInputRef.current?.click()}
                  className="flex-1 inline-flex items-center gap-2 px-3 py-2 text-sm text-slate-300 bg-[#0F172A] border border-slate-700 rounded-md hover:bg-slate-800 transition-colors truncate"
                >
                  <ImageIcon className="w-4 h-4 text-slate-500 shrink-0" aria-hidden="true" />
                  <span className="truncate font-mono text-xs">
                    {iconFilename || 'Pilih fail .ico...'}
                  </span>
                </button>
                {iconFilename && (
                  <button
                    type="button"
                    onClick={() => {
                      setIconFilename(null);
                      setIconStoredPath(null);
                    }}
                    aria-label="Buang ikon yang dipilih"
                    className="p-2 text-slate-400 hover:text-red-400 border border-slate-700 rounded-md hover:bg-red-950/50 transition-colors"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
            <div className="space-y-1.5">
              <span className="block text-xs font-medium text-slate-300">Mod Pembungkusan</span>
              <div className="grid grid-cols-2 gap-1 p-1 bg-[#0F172A] border border-slate-800 rounded-md">
                <button
                  type="button"
                  onClick={() => setBundleMode('onefile')}
                  className={`py-2 px-2.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                    bundleMode === 'onefile'
                      ? 'bg-slate-800 text-slate-100'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  One-File
                </button>
                <button
                  type="button"
                  onClick={() => setBundleMode('onedir')}
                  className={`py-2 px-2.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                    bundleMode === 'onedir'
                      ? 'bg-slate-800 text-slate-100'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  One-Folder
                </button>
              </div>
            </div>

            <div className="space-y-1.5">
              <span className="block text-xs font-medium text-slate-300">
                Mod Tetingkap / Konsol
              </span>
              <div className="grid grid-cols-2 gap-1 p-1 bg-[#0F172A] border border-slate-800 rounded-md">
                <button
                  type="button"
                  onClick={() => setConsoleMode('console')}
                  className={`py-2 px-2.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                    consoleMode === 'console'
                      ? 'bg-slate-800 text-slate-100'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Console
                </button>
                <button
                  type="button"
                  onClick={() => setConsoleMode('windowed')}
                  className={`py-2 px-2.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                    consoleMode === 'windowed'
                      ? 'bg-slate-800 text-slate-100'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Windowed
                </button>
              </div>
            </div>
          </div>

          {environment &&
            !environment.pyinstallerAvailable &&
            (!project || project.projectKind === 'python') && (
              <div className="p-3 bg-[#0F172A] border border-slate-800 rounded-md text-xs text-slate-400 leading-relaxed">
                <span className="font-semibold text-slate-200">Nota Persekitaran:</span> PyInstaller
                belum dipasang pada pelayan web ini. Anda masih boleh menekan{' '}
                <span className="font-semibold text-slate-200">Bina .exe</span> untuk menjana fail{' '}
                <span className="font-mono text-slate-300">.spec</span>,{' '}
                <span className="font-mono text-slate-300">build_exe.bat</span>, dan pakej ZIP sedia
                jalan di Windows.
              </div>
            )}

          {configError && (
            <div
              role="alert"
              className="flex items-start gap-2.5 p-3 bg-red-950/50 border border-red-800/70 rounded-md text-xs text-red-200"
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-400" aria-hidden="true" />
              <span>{configError}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <div className="text-xs text-slate-400 font-mono truncate">
              Output: {normalizedExe.exeFilename}
            </div>
            <div className="flex items-center gap-2.5">
              {buildStatus === 'running' ? (
                <button
                  type="button"
                  onClick={handleCancelBuild}
                  className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-red-300 bg-red-950/60 border border-red-900 rounded-md hover:bg-red-900/60 transition-colors whitespace-nowrap"
                >
                  <Square className="w-4 h-4" aria-hidden="true" />
                  Hentikan
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleStartBuild}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-blue-600 rounded-md hover:bg-blue-500 transition-colors whitespace-nowrap focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-offset-[#111827] focus:ring-blue-500"
                >
                  <Play className="w-4 h-4" aria-hidden="true" />
                  Bina .exe
                </button>
              )}
            </div>
          </div>
        </section>
      </div>

      {/* Right Column: Live Build Log & Command Preview */}
      <div className="xl:col-span-5 space-y-5">
        <section className="bg-[#060A13] border border-slate-800 rounded-lg overflow-hidden flex flex-col">
          <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-slate-800">
            <div className="flex items-center gap-2.5 min-w-0">
              <h2 className="text-sm font-semibold text-slate-100 whitespace-nowrap">
                Log Build Langsung
              </h2>
              <span aria-hidden="true" className="text-slate-600">
                ·
              </span>
              <span
                className={`text-xs font-medium whitespace-nowrap ${
                  buildStatus === 'completed'
                    ? 'text-emerald-400'
                    : buildStatus === 'artifact_ready'
                    ? 'text-amber-300'
                    : buildStatus === 'failed' || buildStatus === 'cancelled'
                    ? 'text-red-400'
                    : buildStatus === 'running'
                    ? 'text-blue-400'
                    : 'text-slate-400'
                }`}
              >
                {STATUS_TEXT[buildStatus]}
              </span>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={handleCopyLogs}
                disabled={logs.length === 0}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs text-slate-300 hover:text-white hover:bg-slate-800 rounded transition-colors disabled:opacity-40 whitespace-nowrap"
              >
                {copiedLog ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                    Disalin
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                    Salin Log
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => setLogs([])}
                disabled={logs.length === 0 || buildStatus === 'running'}
                aria-label="Kosongkan log binaan"
                className="p-1.5 text-slate-400 hover:text-white hover:bg-slate-800 rounded transition-colors disabled:opacity-40"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {buildProgress && (
            <div className="px-4 py-2.5 border-b border-slate-800 bg-[#0B1120]">
              <ProgressBar
                compact
                label="Status Pembinaan"
                statusText={buildProgress.statusText}
                percent={buildProgress.percent}
                tone={buildProgress.tone}
                detail={buildProgress.detail}
              />
            </div>
          )}

          <div
            ref={logContainerRef}
            data-testid="live-build-log"
            className="p-4 h-[290px] overflow-auto log-scrollbar font-mono text-xs leading-relaxed text-slate-200 select-text"
          >
            {logs.length === 0 ? (
              <p className="text-slate-500">
                Output stdout/stderr daripada proses analisis dan pembinaan akan dipaparkan di sini
                secara langsung.
              </p>
            ) : (
              logs.map((line, i) => {
                const isErr = line.includes('[ERR]');
                const isWarn = line.includes('[WARN]');
                const isOk = line.includes('[OK]');
                return (
                  <div
                    key={i}
                    className={`whitespace-pre-wrap break-words ${
                      isErr
                        ? 'text-red-300'
                        : isWarn
                        ? 'text-amber-300'
                        : isOk
                        ? 'text-emerald-300'
                        : 'text-slate-300'
                    }`}
                  >
                    {line}
                  </div>
                );
              })
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-t border-slate-800 bg-[#0B1120]">
            <button
              type="button"
              disabled={!activeBuild}
              onClick={handleOpenOutputFolder}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-200 bg-slate-800 border border-slate-700 rounded hover:bg-slate-700 transition-colors disabled:opacity-40 whitespace-nowrap"
            >
              <FolderOpen className="w-3.5 h-3.5" aria-hidden="true" />
              Buka Folder Output
            </button>

            {activeBuild && bundleArtifact && (
              <a
                href={`/api/builds/${encodeURIComponent(activeBuild.id)}/download/${encodeURIComponent(
                  bundleArtifact.name
                )}`}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-600 rounded hover:bg-blue-500 transition-colors whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                Muat Turun Pakej
              </a>
            )}
          </div>
        </section>

        <section className="bg-[#111827] border border-slate-800 rounded-lg p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-100">Arahan CLI Dijana</h3>
            <button
              type="button"
              onClick={handleCopyCmd}
              className="inline-flex items-center gap-1 text-xs font-medium text-blue-400 hover:text-blue-300 whitespace-nowrap"
            >
              {copiedCmd ? (
                <>
                  <Check className="w-3.5 h-3.5" aria-hidden="true" />
                  Disalin
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                  Salin Arahan
                </>
              )}
            </button>
          </div>
          <pre className="p-3 bg-[#0F172A] border border-slate-800 rounded-md font-mono text-xs text-slate-300 overflow-x-auto whitespace-pre-wrap break-all">
            {commandPreview}
          </pre>
        </section>

        <section className="bg-[#111827] border border-slate-800 rounded-lg p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-100">Persekitaran Hos</h3>
            <button
              type="button"
              onClick={onGoToElectron}
              className="text-xs font-medium text-blue-400 hover:underline whitespace-nowrap"
            >
              Integrasi Electron
            </button>
          </div>
          <dl className="divide-y divide-slate-800 text-xs">
            <div className="flex items-center justify-between py-2">
              <dt className="text-slate-400">Python</dt>
              <dd className="font-mono text-slate-200 tabular-nums">
                {!environment
                  ? 'Menyemak...'
                  : environment.pythonAvailable
                  ? environment.pythonVersion
                  : 'Tidak dipasang'}
              </dd>
            </div>
            <div className="flex items-center justify-between py-2">
              <dt className="text-slate-400">PyInstaller</dt>
              <dd
                className={`font-mono ${
                  !environment
                    ? 'text-slate-500'
                    : environment.pyinstallerAvailable
                    ? 'text-emerald-400'
                    : 'text-amber-300'
                }`}
              >
                {!environment
                  ? 'Menyemak...'
                  : environment.pyinstallerAvailable
                  ? environment.pyinstallerVersion
                  : 'Belum dipasang'}
              </dd>
            </div>
            <div className="flex items-center justify-between py-2">
              <dt className="text-slate-400">Git</dt>
              <dd className="font-mono text-slate-200 tabular-nums">
                {!environment
                  ? 'Menyemak...'
                  : environment.gitAvailable
                  ? environment.gitVersion
                  : 'Tidak dipasang'}
              </dd>
            </div>
            <div className="flex items-center justify-between py-2">
              <dt className="text-slate-400">Node.js pkg</dt>
              <dd
                className={`font-mono ${
                  environment?.pkgAvailable ? 'text-emerald-400' : 'text-slate-500'
                }`}
              >
                {!environment
                  ? 'Menyemak...'
                  : environment.pkgAvailable
                  ? environment.pkgVersion
                  : 'Pilihan (tiada)'}
              </dd>
            </div>
          </dl>
        </section>
      </div>
    </div>
  );
}

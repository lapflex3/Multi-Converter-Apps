import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  Download,
  FileCode2,
  FileSpreadsheet,
  HardDrive,
  Image as ImageIcon,
  Package,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  AppSourceFormat,
  AppTargetFormat,
  ConversionRecord,
  ConverterCategory,
  FileTargetFormat,
  ImageTargetFormat,
  UniversalTargetFormat,
} from '../types/converter';
import {
  APP_CONVERSION_MAP,
  detectExtLower,
  FILE_OUTPUT_FORMATS,
  UNIVERSAL_OUTPUT_FORMATS,
} from '../utils/converterLogic';
import { formatBytes } from '../utils/builderLogic';
import {
  deleteConversion,
  fetchConversionHistory,
  runAppConversion,
  runDiskConversion,
  runFileConversion,
  runImageConversion,
  runUniversalConversion,
  type TransferProgress,
} from '../services/api';
import { ProgressBar } from './ProgressBar';

type ConverterTab = 'app' | 'image' | 'file' | 'disk' | 'universal';

const UNIVERSAL_LABELS: Record<UniversalTargetFormat, string> = {
  bin: '.bin (Binari / Kontena R2EB)',
  msi: '.msi (Pakej WiX v4 Installer)',
  luac: '.luac (Lua 5.3 Bytecode)',
  bat: '.bat (Skrip Windows Batch)',
  cmd: '.cmd (Skrip Windows CMD)',
  ps1: '.ps1 (Skrip PowerShell)',
};

const APP_TARGET_LABELS: Record<AppTargetFormat, string> = {
  exe: '.exe (Windows)',
  html5: 'HTML5 (Web)',
  apk: '.apk (Android)',
  deb: '.deb (Debian)',
  tar: '.tar (Arkib)',
  tgz: '.tgz (Gzip)',
  ...UNIVERSAL_LABELS,
};

const IMAGE_TARGET_LABELS: Record<ImageTargetFormat, string> = {
  svg: '.svg (Vektor)',
  gerber: '.gerber (PCB RS-274X)',
  sch: '.sch (KiCad EESchema)',
};

const FILE_TARGET_LABELS: Record<FileTargetFormat, string> = {
  bom: '.bom (Bill of Materials)',
  svg: '.svg (Dokumen Vektor)',
  ...UNIVERSAL_LABELS,
};

const CATEGORY_LABELS: Record<ConverterCategory, string> = {
  app: 'Aplikasi',
  image: 'Imej',
  file: 'Dokumen',
  disk: 'Disk',
  universal: 'Universal',
};

export function MultiConverterView() {
  const [activeTab, setActiveTab] = useState<ConverterTab>('app');
  const [history, setHistory] = useState<ConversionRecord[]>([]);
  const [latestResult, setLatestResult] = useState<ConversionRecord | null>(null);
  const [busy, setBusy] = useState(false);
  const [conversionProgress, setConversionProgress] = useState<{
    label: string;
    statusText: string;
    percent: number | null;
    detail?: string;
    tone: 'blue' | 'emerald' | 'red';
  } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // App converter state
  const [appFile, setAppFile] = useState<File | null>(null);
  const [appTarget, setAppTarget] = useState<AppTargetFormat>('tgz');
  const [appName, setAppName] = useState('');
  const appInputRef = useRef<HTMLInputElement | null>(null);

  // Image converter state
  const [imgFile, setImgFile] = useState<File | null>(null);
  const [imgTarget, setImgTarget] = useState<ImageTargetFormat>('svg');
  const [imgThreshold, setImgThreshold] = useState(140);
  const [imgColorMode, setImgColorMode] = useState<'mono' | 'color'>('mono');
  const [imgInvert, setImgInvert] = useState(false);
  const [imgWidthMm, setImgWidthMm] = useState(100);
  const imgInputRef = useRef<HTMLInputElement | null>(null);

  // File converter state
  const [docFile, setDocFile] = useState<File | null>(null);
  const [docTarget, setDocTarget] = useState<FileTargetFormat>('bom');
  const docInputRef = useRef<HTMLInputElement | null>(null);

  // Disk image converter state (.iso, .img, .nrg -> .vhdx)
  const [diskFile, setDiskFile] = useState<File | null>(null);
  const diskInputRef = useRef<HTMLInputElement | null>(null);

  // Universal any-file converter state (any -> .bin/.msi/.luac/.bat/.cmd/.ps1)
  const [uniFile, setUniFile] = useState<File | null>(null);
  const [uniTarget, setUniTarget] = useState<UniversalTargetFormat>('bin');
  const [uniBinMode, setUniBinMode] = useState<'raw' | 'container'>('raw');
  const [uniCustomName, setUniCustomName] = useState('');
  const uniInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    void fetchConversionHistory()
      .then((list) => setHistory(list))
      .catch(() => {});
  }, []);

  const appSourceExt = useMemo<AppSourceFormat | ''>(() => {
    if (!appFile) return '';
    const ext = detectExtLower(appFile.name);
    if (ext === 'zip' || ext === 'apk' || ext === 'exe') return ext;
    return '';
  }, [appFile]);

  const availableAppTargets = useMemo<AppTargetFormat[]>(() => {
    if (appSourceExt) return APP_CONVERSION_MAP[appSourceExt];
    return ['exe', 'html5', 'apk', 'deb', 'tar', 'tgz', ...UNIVERSAL_OUTPUT_FORMATS];
  }, [appSourceExt]);

  useEffect(() => {
    if (!availableAppTargets.includes(appTarget)) {
      setAppTarget(availableAppTargets[0]);
    }
  }, [appTarget, availableAppTargets]);

  // Safe SVG preview URL (never injects raw SVG via dangerouslySetInnerHTML!)
  const safeSvgPreviewUrl = useMemo(() => {
    if (!latestResult?.previewSvg) return null;
    const blob = new Blob([latestResult.previewSvg], { type: 'image/svg+xml;charset=utf-8' });
    return URL.createObjectURL(blob);
  }, [latestResult?.previewSvg]);

  useEffect(() => {
    return () => {
      if (safeSvgPreviewUrl) URL.revokeObjectURL(safeSvgPreviewUrl);
    };
  }, [safeSvgPreviewUrl]);

  async function refreshHistory() {
    const list = await fetchConversionHistory().catch(() => []);
    setHistory(list);
  }

  function makeProgressHandler(label: string, sourceName: string) {
    return (p: TransferProgress) => {
      setConversionProgress({
        label,
        statusText:
          p.phase === 'processing'
            ? 'Menukar & membina fail output...'
            : 'Memuat naik fail...',
        percent: p.phase === 'processing' ? null : p.percent,
        detail:
          p.phase === 'uploading' && p.total > 0
            ? `${formatBytes(p.loaded)} / ${formatBytes(p.total)}`
            : sourceName,
        tone: 'blue',
      });
    };
  }

  async function handleConvertApp(useSample = false) {
    setErrorMsg(null);
    if (!useSample && !appFile) {
      setErrorMsg('Sila pilih fail .zip, .apk atau .exe terlebih dahulu.');
      return;
    }
    const target = useSample && !availableAppTargets.includes(appTarget) ? 'tgz' : appTarget;
    const srcLabel = useSample ? 'Sampel Aplikasi' : appFile?.name || 'Aplikasi';
    setBusy(true);
    setConversionProgress({
      label: `Penukar Aplikasi (.${target})`,
      statusText: useSample ? 'Menukar sampel...' : 'Memulakan muat naik...',
      percent: useSample ? null : 0,
      detail: srcLabel,
      tone: 'blue',
    });
    try {
      const record = await runAppConversion(
        {
          file: appFile,
          targetFormat: target,
          appName: appName.trim() || undefined,
          useSample,
        },
        makeProgressHandler(`Penukar Aplikasi (.${target})`, srcLabel)
      );
      setLatestResult(record);
      setConversionProgress({
        label: `Penukar Aplikasi (.${target})`,
        statusText: 'Penukaran selesai',
        percent: 100,
        detail: `${record.outputFilename} (${formatBytes(record.outputSizeBytes)})`,
        tone: 'emerald',
      });
      await refreshHistory();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal menukar aplikasi.';
      setErrorMsg(msg);
      setConversionProgress({
        label: `Penukar Aplikasi (.${target})`,
        statusText: 'Gagal',
        percent: 100,
        detail: msg,
        tone: 'red',
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleConvertImage(useSample = false) {
    setErrorMsg(null);
    if (!useSample && !imgFile) {
      setErrorMsg('Sila pilih fail imej .jpg, .bmp, .webm atau .avif terlebih dahulu.');
      return;
    }
    const srcLabel = useSample ? 'Sampel Imej' : imgFile?.name || 'Imej';
    setBusy(true);
    setConversionProgress({
      label: `Penukar Imej (.${imgTarget})`,
      statusText: useSample ? 'Menukar sampel...' : 'Memulakan muat naik...',
      percent: useSample ? null : 0,
      detail: srcLabel,
      tone: 'blue',
    });
    try {
      const record = await runImageConversion(
        {
          file: imgFile,
          targetFormat: imgTarget,
          threshold: imgThreshold,
          invert: imgInvert,
          colorMode: imgColorMode,
          maxWidthMm: imgWidthMm,
          useSample,
        },
        makeProgressHandler(`Penukar Imej (.${imgTarget})`, srcLabel)
      );
      setLatestResult(record);
      setConversionProgress({
        label: `Penukar Imej (.${imgTarget})`,
        statusText: 'Penukaran selesai',
        percent: 100,
        detail: `${record.outputFilename} (${formatBytes(record.outputSizeBytes)})`,
        tone: 'emerald',
      });
      await refreshHistory();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal menukar imej.';
      setErrorMsg(msg);
      setConversionProgress({
        label: `Penukar Imej (.${imgTarget})`,
        statusText: 'Gagal',
        percent: 100,
        detail: msg,
        tone: 'red',
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleConvertFile(useSample = false) {
    setErrorMsg(null);
    if (!useSample && !docFile) {
      setErrorMsg('Sila pilih fail .txt, .docx, .html, .xls, .xlsx atau .xml terlebih dahulu.');
      return;
    }
    const srcLabel = useSample ? 'Sampel Dokumen' : docFile?.name || 'Dokumen';
    setBusy(true);
    setConversionProgress({
      label: `Penukar Fail (.${docTarget})`,
      statusText: useSample ? 'Menukar sampel...' : 'Memulakan muat naik...',
      percent: useSample ? null : 0,
      detail: srcLabel,
      tone: 'blue',
    });
    try {
      const record = await runFileConversion(
        {
          file: docFile,
          targetFormat: docTarget,
          useSample,
        },
        makeProgressHandler(`Penukar Fail (.${docTarget})`, srcLabel)
      );
      setLatestResult(record);
      setConversionProgress({
        label: `Penukar Fail (.${docTarget})`,
        statusText: 'Penukaran selesai',
        percent: 100,
        detail: `${record.outputFilename} (${formatBytes(record.outputSizeBytes)})`,
        tone: 'emerald',
      });
      await refreshHistory();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal menukar fail dokumen.';
      setErrorMsg(msg);
      setConversionProgress({
        label: `Penukar Fail (.${docTarget})`,
        statusText: 'Gagal',
        percent: 100,
        detail: msg,
        tone: 'red',
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleConvertDisk(useSample = false) {
    setErrorMsg(null);
    if (!useSample && !diskFile) {
      setErrorMsg('Sila pilih fail imej cakera .iso, .img atau .nrg terlebih dahulu.');
      return;
    }
    const srcLabel = useSample ? 'Sampel Imej Cakera' : diskFile?.name || 'Imej Cakera';
    setBusy(true);
    setConversionProgress({
      label: 'Penukar Disk (.vhdx)',
      statusText: useSample ? 'Membina cakera VHDX...' : 'Memulakan muat naik...',
      percent: useSample ? null : 0,
      detail: srcLabel,
      tone: 'blue',
    });
    try {
      const record = await runDiskConversion(
        {
          file: diskFile,
          useSample,
        },
        makeProgressHandler('Penukar Disk (.vhdx)', srcLabel)
      );
      setLatestResult(record);
      setConversionProgress({
        label: 'Penukar Disk (.vhdx)',
        statusText: 'VHDX siap dijana',
        percent: 100,
        detail: `${record.outputFilename} (${formatBytes(record.outputSizeBytes)})`,
        tone: 'emerald',
      });
      await refreshHistory();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal menukar imej cakera ke .vhdx.';
      setErrorMsg(msg);
      setConversionProgress({
        label: 'Penukar Disk (.vhdx)',
        statusText: 'Gagal',
        percent: 100,
        detail: msg,
        tone: 'red',
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleConvertUniversal(useSample = false) {
    setErrorMsg(null);
    if (!useSample && !uniFile) {
      setErrorMsg('Sila pilih sebarang fail sumber terlebih dahulu.');
      return;
    }
    const srcLabel = useSample ? 'Sampel Fail' : uniFile?.name || 'Fail';
    setBusy(true);
    setConversionProgress({
      label: `Universal (.${uniTarget})`,
      statusText: useSample ? 'Menukar sampel...' : 'Memulakan muat naik...',
      percent: useSample ? null : 0,
      detail: srcLabel,
      tone: 'blue',
    });
    try {
      const record = await runUniversalConversion(
        {
          file: uniFile,
          targetFormat: uniTarget,
          binMode: uniBinMode,
          customName: uniCustomName.trim() || undefined,
          useSample,
        },
        makeProgressHandler(`Universal (.${uniTarget})`, srcLabel)
      );
      setLatestResult(record);
      setConversionProgress({
        label: `Universal (.${uniTarget})`,
        statusText: 'Penukaran selesai',
        percent: 100,
        detail: `${record.outputFilename} (${formatBytes(record.outputSizeBytes)})`,
        tone: 'emerald',
      });
      await refreshHistory();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal menukar fail.';
      setErrorMsg(msg);
      setConversionProgress({
        label: `Universal (.${uniTarget})`,
        statusText: 'Gagal',
        percent: 100,
        detail: msg,
        tone: 'red',
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteHistory(id: string) {
    try {
      await deleteConversion(id);
      if (latestResult?.id === id) setLatestResult(null);
      await refreshHistory();
    } catch {
      // ignore
    }
  }

  return (
    <div className="space-y-6">
      {/* Category Segmented Bar */}
      <div
        className="grid grid-cols-5 sm:inline-flex items-center gap-1 p-1 bg-[#0F172A] border border-slate-800 rounded-md w-full sm:w-auto"
        role="tablist"
        aria-label="Jenis penukar"
      >
        {(
          [
            { id: 'app', label: 'Multi App', shortLabel: 'App', icon: Package },
            { id: 'image', label: 'Image', shortLabel: 'Imej', icon: ImageIcon },
            { id: 'file', label: 'File', shortLabel: 'Fail', icon: FileSpreadsheet },
            { id: 'disk', label: 'Disk (.vhdx)', shortLabel: 'Disk', icon: HardDrive },
            { id: 'universal', label: 'Sebarang Fail', shortLabel: 'Semua', icon: FileCode2 },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const selected = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => {
                setActiveTab(tab.id);
                setErrorMsg(null);
              }}
              className={`inline-flex items-center justify-center gap-1.5 sm:gap-2 px-1.5 sm:px-3.5 py-2 text-[11px] sm:text-xs font-medium rounded transition-colors whitespace-nowrap ${
                selected
                  ? 'bg-slate-800 text-slate-100'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0 hidden sm:block" aria-hidden="true" />
              <span className="sm:hidden">{tab.shortLabel}</span>
              <span className="hidden sm:inline">{tab.label}</span>
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left Panel: Converter Form */}
        <div className="xl:col-span-6 bg-[#111827] border border-slate-800 rounded-lg p-6 space-y-5">
          {activeTab === 'app' && (
            <>
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <h2 className="text-base font-semibold text-slate-100">
                    Multi App Converter
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    ZIP ke .exe, HTML5, .apk, .deb, .tar, .tgz, .bin, .msi, .luac, .bat, .cmd, .ps1
                  </p>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleConvertApp(true)}
                  className="shrink-0 text-xs font-medium text-blue-400 hover:underline whitespace-nowrap disabled:opacity-50"
                >
                  Uji Sampel ZIP
                </button>
              </div>

              <div className="space-y-2">
                <span id="app-conv-file-label" className="block text-xs font-medium text-slate-300">
                  Fail Sumber (.zip, .apk, .exe)
                </span>
                <input
                  ref={appInputRef}
                  id="app-conv-file"
                  type="file"
                  accept=".zip,.apk,.exe"
                  aria-hidden="true"
                  tabIndex={-1}
                  className="sr-only"
                  onChange={(e) => {
                    const f = e.target.files?.[0] || null;
                    setAppFile(f);
                    setErrorMsg(null);
                  }}
                />
                <button
                  type="button"
                  aria-describedby="app-conv-file-label"
                  onClick={() => appInputRef.current?.click()}
                  className="w-full flex flex-col items-center justify-center gap-2 py-7 px-4 border border-dashed border-slate-700 rounded-md bg-[#0F172A] hover:bg-slate-800/70 hover:border-blue-500 transition-colors"
                >
                  <Upload className="w-5 h-5 text-slate-400" aria-hidden="true" />
                  <span className="text-sm font-medium text-slate-200 truncate max-w-full">
                    {appFile ? appFile.name : 'Pilih fail .zip, .apk atau .exe'}
                  </span>
                  <span className="text-xs text-slate-500">
                    {appFile
                      ? `${formatBytes(appFile.size)} · Format: .${appSourceExt || '?'}`
                      : 'Arkib tar, tgz, html5, deb, bin, luac & skrip dibina terus di pelayan'}
                  </span>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label htmlFor="app-conv-name" className="block text-xs font-medium text-slate-300">
                    Nama Aplikasi Output (opsyenal)
                  </label>
                  <input
                    id="app-conv-name"
                    type="text"
                    value={appName}
                    onChange={(e) => setAppName(e.target.value)}
                    placeholder="Contoh: AplikasiSaya"
                    className="w-full px-3 py-2 text-sm bg-[#0F172A] text-slate-100 placeholder:text-slate-500 border border-slate-700 rounded-md font-mono focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <div className="space-y-1.5">
                  <label
                    htmlFor="app-conv-target"
                    className="block text-xs font-medium text-slate-300"
                  >
                    Format Output
                  </label>
                  <select
                    id="app-conv-target"
                    value={appTarget}
                    onChange={(e) => setAppTarget(e.target.value as AppTargetFormat)}
                    className="w-full px-3 py-2 text-sm bg-[#0F172A] text-slate-100 border border-slate-700 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    {availableAppTargets.map((fmt) => (
                      <option key={fmt} value={fmt}>
                        {APP_TARGET_LABELS[fmt]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="p-3 bg-[#0F172A] border border-slate-800 rounded-md text-xs text-slate-400 leading-relaxed">
                Output <span className="font-mono text-slate-200">.tar</span>,{' '}
                <span className="font-mono text-slate-200">.tgz</span>,{' '}
                <span className="font-mono text-slate-200">.deb</span>,{' '}
                <span className="font-mono text-slate-200">HTML5</span>,{' '}
                <span className="font-mono text-slate-200">.bin</span>,{' '}
                <span className="font-mono text-slate-200">.luac</span>,{' '}
                <span className="font-mono text-slate-200">.bat</span>,{' '}
                <span className="font-mono text-slate-200">.cmd</span> dan{' '}
                <span className="font-mono text-slate-200">.ps1</span> dijana terus sebagai fail
                tulen. Sasaran <span className="font-mono">.exe</span>,{' '}
                <span className="font-mono">.apk</span> dan{' '}
                <span className="font-mono">.msi</span> menyediakan pakej projek binaan lengkap.
              </div>

              <button
                type="button"
                disabled={busy}
                onClick={() => void handleConvertApp(false)}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-blue-600 rounded-md hover:bg-blue-500 transition-colors disabled:opacity-50"
              >
                <ArrowRightLeft className="w-4 h-4" aria-hidden="true" />
                {busy ? 'Menukar...' : `Tukar ke .${appTarget}`}
              </button>
            </>
          )}

          {activeTab === 'image' && (
            <>
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <h2 className="text-base font-semibold text-slate-100">
                    Image Converter (Vektor & PCB)
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    .jpg, .bmp, .webm, .avif kepada .sch (KiCad), .svg, dan .gerber (RS-274X)
                  </p>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleConvertImage(true)}
                  className="shrink-0 text-xs font-medium text-blue-400 hover:underline whitespace-nowrap disabled:opacity-50"
                >
                  Uji Sampel Imej
                </button>
              </div>

              <div className="space-y-2">
                <span id="img-conv-file-label" className="block text-xs font-medium text-slate-300">
                  Fail Imej / Video Sumber (.jpg, .bmp, .webm, .avif)
                </span>
                <input
                  ref={imgInputRef}
                  id="img-conv-file"
                  type="file"
                  accept=".jpg,.jpeg,.bmp,.webm,.avif"
                  aria-hidden="true"
                  tabIndex={-1}
                  className="sr-only"
                  onChange={(e) => {
                    setImgFile(e.target.files?.[0] || null);
                    setErrorMsg(null);
                  }}
                />
                <button
                  type="button"
                  aria-describedby="img-conv-file-label"
                  onClick={() => imgInputRef.current?.click()}
                  className="w-full flex flex-col items-center justify-center gap-2 py-7 px-4 border border-dashed border-slate-700 rounded-md bg-[#0F172A] hover:bg-slate-800/70 hover:border-blue-500 transition-colors"
                >
                  <Upload className="w-5 h-5 text-slate-400" aria-hidden="true" />
                  <span className="text-sm font-medium text-slate-200 truncate max-w-full">
                    {imgFile ? imgFile.name : 'Pilih fail .jpg, .bmp, .webm atau .avif'}
                  </span>
                  <span className="text-xs text-slate-500">
                    {imgFile
                      ? formatBytes(imgFile.size)
                      : 'Frame pertama .webm diekstrak secara automatik dengan ffmpeg'}
                  </span>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label
                    htmlFor="img-conv-target"
                    className="block text-xs font-medium text-slate-300"
                  >
                    Format Output
                  </label>
                  <select
                    id="img-conv-target"
                    value={imgTarget}
                    onChange={(e) => setImgTarget(e.target.value as ImageTargetFormat)}
                    className="w-full px-3 py-2 text-sm bg-[#0F172A] text-slate-100 border border-slate-700 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    {(['svg', 'gerber', 'sch'] as const).map((fmt) => (
                      <option key={fmt} value={fmt}>
                        {IMAGE_TARGET_LABELS[fmt]}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="img-conv-threshold"
                    className="block text-xs font-medium text-slate-300 tabular-nums"
                  >
                    Ambang Kontras ({imgThreshold})
                  </label>
                  <input
                    id="img-conv-threshold"
                    type="range"
                    min={20}
                    max={235}
                    value={imgThreshold}
                    onChange={(e) => setImgThreshold(Number(e.target.value))}
                    className="w-full accent-blue-500 mt-2"
                  />
                </div>

                {imgTarget === 'svg' && (
                  <div className="space-y-1.5">
                    <span className="block text-xs font-medium text-slate-300">Mod Warna SVG</span>
                    <div className="grid grid-cols-2 gap-1 p-1 bg-[#0F172A] border border-slate-800 rounded-md">
                      <button
                        type="button"
                        onClick={() => setImgColorMode('mono')}
                        className={`py-1.5 text-xs font-medium rounded ${
                          imgColorMode === 'mono'
                            ? 'bg-slate-800 text-slate-100'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        Monokrom
                      </button>
                      <button
                        type="button"
                        onClick={() => setImgColorMode('color')}
                        className={`py-1.5 text-xs font-medium rounded ${
                          imgColorMode === 'color'
                            ? 'bg-slate-800 text-slate-100'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        Berwarna
                      </button>
                    </div>
                  </div>
                )}

                {imgTarget === 'gerber' && (
                  <div className="space-y-1.5">
                    <label
                      htmlFor="img-width-mm"
                      className="block text-xs font-medium text-slate-300"
                    >
                      Lebar PCB Gerber (mm)
                    </label>
                    <input
                      id="img-width-mm"
                      type="number"
                      min={10}
                      max={300}
                      value={imgWidthMm}
                      onChange={(e) => setImgWidthMm(Number(e.target.value))}
                      className="w-full px-3 py-2 text-sm bg-[#0F172A] text-slate-100 border border-slate-700 rounded-md tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                )}

                <label className="flex items-center gap-2 text-xs text-slate-300 self-end pb-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={imgInvert}
                    onChange={(e) => setImgInvert(e.target.checked)}
                    className="rounded border-slate-600 bg-[#0F172A] text-blue-600 shrink-0"
                  />
                  <span>Songsangkan gelap/terang</span>
                </label>
              </div>

              <button
                type="button"
                disabled={busy}
                onClick={() => void handleConvertImage(false)}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-blue-600 rounded-md hover:bg-blue-500 transition-colors disabled:opacity-50"
              >
                <ArrowRightLeft className="w-4 h-4" aria-hidden="true" />
                {busy ? 'Memproses Vektor...' : `Tukar ke .${imgTarget}`}
              </button>
            </>
          )}

          {activeTab === 'file' && (
            <>
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <h2 className="text-base font-semibold text-slate-100">
                    File Converter (BOM, SVG &amp; Skrip)
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    .txt, .docx, .html, .xls, .xlsx, .xml kepada .bom, .svg, .bin, .msi, .luac, .bat, .cmd, .ps1
                  </p>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleConvertFile(true)}
                  className="shrink-0 text-xs font-medium text-blue-400 hover:underline whitespace-nowrap disabled:opacity-50"
                >
                  Uji Sampel BOM
                </button>
              </div>

              <div className="space-y-2">
                <span id="doc-conv-file-label" className="block text-xs font-medium text-slate-300">
                  Fail Dokumen / Hamparan (.txt, .docx, .html, .xls, .xlsx, .xml)
                </span>
                <input
                  ref={docInputRef}
                  id="doc-conv-file"
                  type="file"
                  accept=".txt,.docx,.html,.htm,.xls,.xlsx,.xml"
                  aria-hidden="true"
                  tabIndex={-1}
                  className="sr-only"
                  onChange={(e) => {
                    setDocFile(e.target.files?.[0] || null);
                    setErrorMsg(null);
                  }}
                />
                <button
                  type="button"
                  aria-describedby="doc-conv-file-label"
                  onClick={() => docInputRef.current?.click()}
                  className="w-full flex flex-col items-center justify-center gap-2 py-7 px-4 border border-dashed border-slate-700 rounded-md bg-[#0F172A] hover:bg-slate-800/70 hover:border-blue-500 transition-colors"
                >
                  <Upload className="w-5 h-5 text-slate-400" aria-hidden="true" />
                  <span className="text-sm font-medium text-slate-200 truncate max-w-full">
                    {docFile ? docFile.name : 'Pilih fail dokumen atau spreadsheet'}
                  </span>
                  <span className="text-xs text-slate-500">
                    {docFile
                      ? formatBytes(docFile.size)
                      : 'Menyokong jadual Excel, Word DOCX, HTML, XML, CSV dan TXT'}
                  </span>
                </button>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="doc-conv-target"
                  className="block text-xs font-medium text-slate-300"
                >
                  Format Output
                </label>
                <select
                  id="doc-conv-target"
                  value={docTarget}
                  onChange={(e) => setDocTarget(e.target.value as FileTargetFormat)}
                  className="w-full px-3 py-2 text-sm bg-[#0F172A] text-slate-100 border border-slate-700 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                >
                  {FILE_OUTPUT_FORMATS.map((fmt) => (
                    <option key={fmt} value={fmt}>
                      {FILE_TARGET_LABELS[fmt]}
                    </option>
                  ))}
                </select>
              </div>

              <button
                type="button"
                disabled={busy}
                onClick={() => void handleConvertFile(false)}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-blue-600 rounded-md hover:bg-blue-500 transition-colors disabled:opacity-50"
              >
                <ArrowRightLeft className="w-4 h-4" aria-hidden="true" />
                {busy ? 'Menukar Dokumen...' : `Tukar ke .${docTarget}`}
              </button>
            </>
          )}

          {activeTab === 'disk' && (
            <>
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <h2 className="text-base font-semibold text-slate-100">
                    Disk Image Converter (.vhdx)
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Tukar imej cakera .iso, .img dan .nrg (Nero) kepada Microsoft VHDX v1.0 Dynamic
                  </p>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleConvertDisk(true)}
                  className="shrink-0 text-xs font-medium text-blue-400 hover:underline whitespace-nowrap disabled:opacity-50"
                >
                  Uji Sampel ISO
                </button>
              </div>

              <div className="space-y-2">
                <span id="disk-conv-file-label" className="block text-xs font-medium text-slate-300">
                  Fail Imej Cakera (.iso, .img, .nrg)
                </span>
                <input
                  ref={diskInputRef}
                  id="disk-conv-file"
                  type="file"
                  accept=".iso,.img,.nrg"
                  aria-hidden="true"
                  tabIndex={-1}
                  className="sr-only"
                  onChange={(e) => {
                    setDiskFile(e.target.files?.[0] || null);
                    setErrorMsg(null);
                  }}
                />
                <button
                  type="button"
                  aria-describedby="disk-conv-file-label"
                  onClick={() => diskInputRef.current?.click()}
                  className="w-full flex flex-col items-center justify-center gap-2 py-7 px-4 border border-dashed border-slate-700 rounded-md bg-[#0F172A] hover:bg-slate-800/70 hover:border-blue-500 transition-colors"
                >
                  <HardDrive className="w-5 h-5 text-slate-400" aria-hidden="true" />
                  <span className="text-sm font-medium text-slate-200 truncate max-w-full">
                    {diskFile ? diskFile.name : 'Pilih fail .iso, .img atau .nrg'}
                  </span>
                  <span className="text-xs text-slate-500">
                    {diskFile
                      ? `${formatBytes(diskFile.size)} · Sasaran: .vhdx`
                      : 'Had maksimum 48 MB · Header & Region Table disahkan dengan CRC32C'}
                  </span>
                </button>
              </div>

              <div className="p-3 bg-[#0F172A] border border-slate-800 rounded-md text-xs text-slate-400 leading-relaxed">
                Enjin terbina dalam menjana fail <span className="font-mono text-slate-200">.vhdx</span>{' '}
                dinamik tulen mengikut spesifikasi <span className="font-mono text-slate-200">[MS-VHDX]</span>{' '}
                dengan pengoptimuman blok jarang (sparse 1 MB), pengesanan automatik ISO9660,
                penanggalan footer Nero <span className="font-mono">NER5/NERO</span>, dan semakan
                CRC32C Castagnoli sebenar.
              </div>

              <button
                type="button"
                disabled={busy}
                onClick={() => void handleConvertDisk(false)}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-blue-600 rounded-md hover:bg-blue-500 transition-colors disabled:opacity-50"
              >
                <ArrowRightLeft className="w-4 h-4" aria-hidden="true" />
                {busy ? 'Membina VHDX...' : 'Tukar ke .vhdx'}
              </button>
            </>
          )}

          {activeTab === 'universal' && (
            <>
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <h2 className="text-base font-semibold text-slate-100">
                    Universal Converter (Sebarang Fail)
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Tukarkan mana-mana fail kepada .bin, .msi, .luac, .bat, .cmd atau .ps1
                  </p>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleConvertUniversal(true)}
                  className="shrink-0 text-xs font-medium text-blue-400 hover:underline whitespace-nowrap disabled:opacity-50"
                >
                  Uji Sampel
                </button>
              </div>

              <div className="space-y-2">
                <span id="uni-conv-file-label" className="block text-xs font-medium text-slate-300">
                  Sebarang Fail Sumber (*.*)
                </span>
                <input
                  ref={uniInputRef}
                  id="uni-conv-file"
                  type="file"
                  aria-hidden="true"
                  tabIndex={-1}
                  className="sr-only"
                  onChange={(e) => {
                    setUniFile(e.target.files?.[0] || null);
                    setErrorMsg(null);
                  }}
                />
                <button
                  type="button"
                  aria-describedby="uni-conv-file-label"
                  onClick={() => uniInputRef.current?.click()}
                  className="w-full flex flex-col items-center justify-center gap-2 py-7 px-4 border border-dashed border-slate-700 rounded-md bg-[#0F172A] hover:bg-slate-800/70 hover:border-blue-500 transition-colors"
                >
                  <Upload className="w-5 h-5 text-slate-400" aria-hidden="true" />
                  <span className="text-sm font-medium text-slate-200 truncate max-w-full">
                    {uniFile ? uniFile.name : 'Pilih sebarang fail untuk ditukar'}
                  </span>
                  <span className="text-xs text-slate-500">
                    {uniFile
                      ? `${formatBytes(uniFile.size)}`
                      : 'Semua jenis fail disokong · Had 4 MB bagi skrip pengekstrak .bat/.cmd/.ps1'}
                  </span>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label htmlFor="uni-conv-name" className="block text-xs font-medium text-slate-300">
                    Nama Output (opsyenal)
                  </label>
                  <input
                    id="uni-conv-name"
                    type="text"
                    value={uniCustomName}
                    onChange={(e) => setUniCustomName(e.target.value)}
                    placeholder="Contoh: PayloadSaya"
                    className="w-full px-3 py-2 text-sm bg-[#0F172A] text-slate-100 placeholder:text-slate-500 border border-slate-700 rounded-md font-mono focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <div className="space-y-1.5">
                  <label
                    htmlFor="uni-conv-target"
                    className="block text-xs font-medium text-slate-300"
                  >
                    Format Output
                  </label>
                  <select
                    id="uni-conv-target"
                    value={uniTarget}
                    onChange={(e) => setUniTarget(e.target.value as UniversalTargetFormat)}
                    className="w-full px-3 py-2 text-sm bg-[#0F172A] text-slate-100 border border-slate-700 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    {UNIVERSAL_OUTPUT_FORMATS.map((fmt) => (
                      <option key={fmt} value={fmt}>
                        {UNIVERSAL_LABELS[fmt]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {uniTarget === 'bin' && (
                <div className="space-y-1.5">
                  <span className="block text-xs font-medium text-slate-300">Mod Fail .bin</span>
                  <div className="grid grid-cols-2 gap-1 p-1 bg-[#0F172A] border border-slate-800 rounded-md">
                    <button
                      type="button"
                      onClick={() => setUniBinMode('raw')}
                      className={`py-1.5 text-xs font-medium rounded ${
                        uniBinMode === 'raw'
                          ? 'bg-slate-800 text-slate-100'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      Mentah (Raw)
                    </button>
                    <button
                      type="button"
                      onClick={() => setUniBinMode('container')}
                      className={`py-1.5 text-xs font-medium rounded ${
                        uniBinMode === 'container'
                          ? 'bg-slate-800 text-slate-100'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      Kontena R2EB
                    </button>
                  </div>
                </div>
              )}

              <div className="p-3 bg-[#0F172A] border border-slate-800 rounded-md text-xs text-slate-400 leading-relaxed">
                Output <span className="font-mono text-slate-200">.bin</span>,{' '}
                <span className="font-mono text-slate-200">.luac</span> (chunk binari Lua 5.3),{' '}
                <span className="font-mono text-slate-200">.bat</span>,{' '}
                <span className="font-mono text-slate-200">.cmd</span> dan{' '}
                <span className="font-mono text-slate-200">.ps1</span> dijana terus bersama semakan
                SHA-256. Sasaran <span className="font-mono text-slate-200">.msi</span> menjana
                pakej sumber pemasang <span className="font-mono">WiX Toolset v4</span> lengkap
                sedia dikompil di Windows.
              </div>

              <button
                type="button"
                disabled={busy}
                onClick={() => void handleConvertUniversal(false)}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-blue-600 rounded-md hover:bg-blue-500 transition-colors disabled:opacity-50"
              >
                <ArrowRightLeft className="w-4 h-4" aria-hidden="true" />
                {busy ? 'Menukar...' : `Tukar ke .${uniTarget}`}
              </button>
            </>
          )}

          {conversionProgress && (
            <ProgressBar
              label={conversionProgress.label}
              statusText={conversionProgress.statusText}
              percent={conversionProgress.percent}
              tone={conversionProgress.tone}
              detail={conversionProgress.detail}
            />
          )}

          {errorMsg && (
            <div
              role="alert"
              className="flex items-start gap-2.5 p-3 bg-red-950/50 border border-red-800/70 rounded-md text-xs text-red-200"
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-400" aria-hidden="true" />
              <span>{errorMsg}</span>
            </div>
          )}
        </div>

        {/* Right Panel: Live Result & Preview */}
        <div className="xl:col-span-6 bg-[#111827] border border-slate-800 rounded-lg overflow-hidden">
          <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-slate-800 bg-[#0F172A]">
            <h3 className="text-sm font-semibold text-slate-100">Hasil &amp; Pratonton</h3>
            {latestResult && (
              <a
                href={`/api/converters/download/${encodeURIComponent(
                  latestResult.id
                )}/${encodeURIComponent(latestResult.outputFilename)}`}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-600 rounded-md hover:bg-blue-500 transition-colors whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                Muat Turun
              </a>
            )}
          </div>

          {!latestResult ? (
            <div className="p-10 text-center text-sm text-slate-500">
              Pilih fail atau tekan butang <span className="text-slate-300">Uji Sampel</span> untuk
              menjana dan melihat pratonton output di sini.
            </div>
          ) : (
            <div className="p-5 space-y-4">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-mono font-semibold text-slate-100">
                    {latestResult.outputFilename}
                  </span>
                  <span aria-hidden="true" className="text-slate-600">
                    ·
                  </span>
                  <span className="text-slate-400 tabular-nums">
                    {formatBytes(latestResult.outputSizeBytes)}
                  </span>
                  <span aria-hidden="true" className="text-slate-600">
                    ·
                  </span>
                  <span
                    className={
                      latestResult.status === 'completed' ? 'text-emerald-400' : 'text-amber-300'
                    }
                  >
                    {latestResult.status === 'completed' ? 'Siap Tulen' : 'Pakej Binaan'}
                  </span>
                </div>
                <p className="text-xs text-slate-300 leading-relaxed">{latestResult.summary}</p>
              </div>

              {safeSvgPreviewUrl && (
                <div className="border border-slate-800 rounded-md bg-[#060A13] p-3 flex items-center justify-center overflow-auto max-h-72">
                  <img
                    src={safeSvgPreviewUrl}
                    alt={`Pratonton vektor untuk ${latestResult.outputFilename}`}
                    referrerPolicy="no-referrer"
                    className="max-w-full max-h-60 object-contain rounded"
                  />
                </div>
              )}

              {latestResult.previewText && (
                <pre className="p-3 bg-[#060A13] border border-slate-800 rounded-md font-mono text-xs text-slate-300 overflow-auto max-h-56 log-scrollbar whitespace-pre">
                  {latestResult.previewText}
                </pre>
              )}

              <div className="p-3 bg-[#060A13] border border-slate-800 rounded-md font-mono text-xs text-slate-400 space-y-1">
                {latestResult.logs.map((line, i) => (
                  <div
                    key={i}
                    className={
                      line.includes('[WARN]')
                        ? 'text-amber-300'
                        : line.includes('[OK]')
                        ? 'text-emerald-300'
                        : 'text-slate-300'
                    }
                  >
                    {line}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Conversion History Table */}
      <div className="bg-[#111827] border border-slate-800 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-800">
          <h3 className="text-sm font-semibold text-slate-100">Sejarah Penukaran Terkini</h3>
        </div>
        {history.length === 0 ? (
          <p className="p-6 text-xs text-slate-500 text-center">
            Tiada rekod penukaran lagi.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400 bg-[#0F172A]">
                  <th className="py-2.5 px-4">Fail Asal</th>
                  <th className="py-2.5 px-4">Output</th>
                  <th className="py-2.5 px-4">Kategori</th>
                  <th className="py-2.5 px-4 text-right">Saiz</th>
                  <th className="py-2.5 px-4 text-right">Tindakan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {history.map((item) => (
                  <tr key={item.id} className="hover:bg-slate-800/40">
                    <td className="py-2.5 px-4 font-mono text-slate-300 truncate max-w-[200px]">
                      {item.inputFilename}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-slate-100 truncate max-w-[240px]">
                      {item.outputFilename}
                    </td>
                    <td className="py-2.5 px-4 text-slate-400 whitespace-nowrap">
                      {CATEGORY_LABELS[item.category] || 'Lain'}
                      <span aria-hidden="true"> · </span>
                      <span className="font-mono">
                        .{item.inputFormat} → .{item.outputFormat}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-right text-slate-400 tabular-nums whitespace-nowrap">
                      {formatBytes(item.outputSizeBytes)}
                    </td>
                    <td className="py-2.5 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <a
                          href={`/api/converters/download/${encodeURIComponent(
                            item.id
                          )}/${encodeURIComponent(item.outputFilename)}`}
                          aria-label={`Muat turun ${item.outputFilename}`}
                          className="p-1.5 text-slate-400 hover:text-blue-400 hover:bg-blue-950/60 rounded transition-colors"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </a>
                        <button
                          type="button"
                          onClick={() => void handleDeleteHistory(item.id)}
                          aria-label={`Padam rekod ${item.outputFilename}`}
                          className="p-1.5 text-slate-400 hover:text-red-400 hover:bg-red-950/60 rounded transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

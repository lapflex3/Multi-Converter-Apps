import { Download, FolderOpen, FileCode2, FileArchive, FileText, X } from 'lucide-react';
import type { BuildRecord } from '../types/builder';
import { formatBytes } from '../utils/builderLogic';

interface OutputDrawerModalProps {
  record: BuildRecord | null;
  onClose: () => void;
}

function getArtifactIcon(kind: string) {
  switch (kind) {
    case 'archive':
      return <FileArchive className="w-4 h-4 text-blue-400 shrink-0" aria-hidden="true" />;
    case 'spec':
      return <FileCode2 className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />;
    case 'script':
      return <FileText className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />;
    default:
      return <FolderOpen className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />;
  }
}

export function OutputDrawerModal({ record, onClose }: OutputDrawerModalProps) {
  if (!record) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="output-modal-title"
    >
      <div className="w-full max-w-xl bg-[#111827] border border-slate-800 rounded-lg shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-800">
          <div>
            <h2 id="output-modal-title" className="text-base font-semibold text-slate-100">
              Folder Output: {record.exeFilename}
            </h2>
            <p className="text-xs text-slate-400 mt-0.5 font-mono truncate max-w-md">
              {record.outputDir}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup dialog folder output"
            className="p-2 text-slate-400 hover:text-slate-100 hover:bg-slate-800 rounded-md transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-4">
          {record.status === 'artifact_ready' && (
            <div className="p-3 bg-amber-950/50 border border-amber-800/70 rounded-md text-xs text-amber-200 leading-relaxed">
              PyInstaller / pkg belum dipasang pada hos ini. Pakej skrip binaan lengkap (fail{' '}
              <span className="font-mono">.spec</span>,{' '}
              <span className="font-mono">build_exe.bat</span>,{' '}
              <span className="font-mono">build_exe.sh</span>, dan kod sumber) telah dijana untuk
              dijalankan terus di PC Windows anda.
            </div>
          )}

          {record.artifacts.length === 0 ? (
            <p className="text-sm text-slate-400 py-6 text-center">
              Tiada fail artifak ditemui untuk binaan ini.
            </p>
          ) : (
            <div className="divide-y divide-slate-800 border border-slate-800 rounded-md">
              {record.artifacts.map((art) => (
                <div
                  key={art.name}
                  className="flex items-center justify-between gap-4 px-4 py-3 hover:bg-slate-800/50 transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    {getArtifactIcon(art.kind)}
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-slate-100 truncate font-mono">
                        {art.name}
                      </div>
                      <div className="text-xs text-slate-400 tabular-nums">
                        {formatBytes(art.sizeBytes)}
                        <span aria-hidden="true"> · </span>
                        {art.kind === 'archive'
                          ? 'Arkib lengkap'
                          : art.kind === 'executable'
                          ? 'Fail .exe'
                          : art.kind === 'spec'
                          ? 'Spesifikasi PyInstaller'
                          : art.kind === 'script'
                          ? 'Skrip binaan'
                          : 'Manifest binaan'}
                      </div>
                    </div>
                  </div>
                  <a
                    href={`/api/builds/${encodeURIComponent(record.id)}/download/${encodeURIComponent(
                      art.name
                    )}`}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-200 bg-slate-800 border border-slate-700 rounded-md hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    Muat Turun
                  </a>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-3 px-6 py-3.5 border-t border-slate-800 bg-[#0F172A]">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium text-slate-200 bg-slate-800 border border-slate-700 rounded-md hover:bg-slate-700 transition-colors whitespace-nowrap"
          >
            Tutup
          </button>
        </div>
      </div>
    </div>
  );
}

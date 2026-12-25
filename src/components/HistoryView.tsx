import { useMemo, useState } from 'react';
import { FolderOpen, Search, Terminal, Trash2 } from 'lucide-react';
import type { BuildRecord, BuildStatus } from '../types/builder';
import { deleteBuild } from '../services/api';

interface HistoryViewProps {
  builds: BuildRecord[];
  onRefresh: () => Promise<void>;
  onOpenOutput: (record: BuildRecord) => void;
  onGoToBuilder: () => void;
}

const STATUS_LABELS: Record<BuildStatus, string> = {
  idle: 'Sedia',
  running: 'Sedang Membina',
  completed: 'Berjaya (.exe)',
  artifact_ready: 'Pakej Sedia',
  failed: 'Gagal',
  cancelled: 'Dihentikan',
};

export function HistoryView({
  builds,
  onRefresh,
  onOpenOutput,
  onGoToBuilder,
}: HistoryViewProps) {
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'ready' | 'failed'>('all');
  const [selectedLogBuild, setSelectedLogBuild] = useState<BuildRecord | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const filtered = useMemo(() => {
    return builds.filter((b) => {
      if (statusFilter === 'ready' && b.status !== 'completed' && b.status !== 'artifact_ready') {
        return false;
      }
      if (statusFilter === 'failed' && b.status !== 'failed' && b.status !== 'cancelled') {
        return false;
      }
      if (!query.trim()) return true;
      const q = query.trim().toLowerCase();
      return (
        b.exeFilename.toLowerCase().includes(q) ||
        b.projectName.toLowerCase().includes(q) ||
        b.entryPoint.toLowerCase().includes(q) ||
        b.sourceLabel.toLowerCase().includes(q)
      );
    });
  }, [builds, query, statusFilter]);

  async function handleDelete(record: BuildRecord) {
    setBusyId(record.id);
    setErrorMsg(null);
    try {
      await deleteBuild(record.id);
      if (selectedLogBuild?.id === record.id) {
        setSelectedLogBuild(null);
      }
      await onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memadam rekod.');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="relative flex-1 max-w-sm">
          <label htmlFor="history-search" className="sr-only">
            Cari rekod binaan
          </label>
          <Search
            className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            id="history-search"
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Cari nama .exe, projek atau entry point..."
            className="w-full pl-9 pr-3 py-2 text-sm bg-[#0F172A] text-slate-100 placeholder:text-slate-500 border border-slate-700 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
          />
        </div>

        <div className="inline-flex items-center gap-1 p-1 bg-[#0F172A] border border-slate-800 rounded-md self-start">
          {(
            [
              { id: 'all', label: `Semua (${builds.length})` },
              { id: 'ready', label: 'Sedia' },
              { id: 'failed', label: 'Gagal' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusFilter(tab.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                statusFilter === tab.id
                  ? 'bg-slate-800 text-slate-100'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {errorMsg && (
        <div className="p-3 bg-red-950/50 border border-red-800/70 rounded-md text-sm text-red-200">
          {errorMsg}
        </div>
      )}

      {builds.length === 0 ? (
        <div className="bg-[#111827] border border-slate-800 rounded-lg p-12 text-center">
          <h3 className="text-base font-semibold text-slate-100">Tiada sejarah binaan lagi</h3>
          <p className="text-sm text-slate-400 mt-1 max-w-md mx-auto">
            Analisis repositori GitHub, fail ZIP, atau folder projek dan mulakan pembinaan pertama
            anda untuk melihat log serta artifak di sini.
          </p>
          <button
            type="button"
            onClick={onGoToBuilder}
            className="mt-5 px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-md hover:bg-blue-500 transition-colors"
          >
            Buka Pembina
          </button>
        </div>
      ) : (
        <div className="bg-[#111827] border border-slate-800 rounded-lg overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-800 text-xs font-medium text-slate-400 bg-[#0F172A]">
                <th className="py-3 px-4">Fail Output</th>
                <th className="py-3 px-4">Jenis & Entry Point</th>
                <th className="py-3 px-4">Mod</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Masa</th>
                <th className="py-3 px-4 text-right">Tindakan</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800 text-sm">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-400">
                    Tiada rekod sepadan dengan carian anda.
                  </td>
                </tr>
              ) : (
                filtered.map((b) => (
                  <tr key={b.id} className="hover:bg-slate-800/40 transition-colors">
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-100 font-mono text-xs">
                        {b.exeFilename}
                      </div>
                      <div className="text-xs text-slate-400 truncate max-w-[220px]">
                        {b.sourceLabel}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-300">
                      <span className="font-medium capitalize">{b.projectKind}</span>
                      <span aria-hidden="true" className="text-slate-600">
                        {' '}
                        ·{' '}
                      </span>
                      <span className="font-mono text-slate-400">{b.entryPoint}</span>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-400 whitespace-nowrap">
                      {b.bundleMode === 'onefile' ? 'One-File' : 'One-Folder'}
                      <span aria-hidden="true" className="text-slate-600">
                        {' '}
                        ·{' '}
                      </span>
                      {b.consoleMode === 'windowed' ? 'Windowed' : 'Console'}
                    </td>
                    <td className="py-3 px-4 text-xs font-medium whitespace-nowrap">
                      <span
                        className={
                          b.status === 'completed'
                            ? 'text-emerald-400'
                            : b.status === 'artifact_ready'
                            ? 'text-amber-300'
                            : b.status === 'failed' || b.status === 'cancelled'
                            ? 'text-red-400'
                            : 'text-blue-400'
                        }
                      >
                        {STATUS_LABELS[b.status]}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-400 text-right tabular-nums whitespace-nowrap">
                      {new Date(b.startedAt).toLocaleString('ms-MY', {
                        day: '2-digit',
                        month: 'short',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setSelectedLogBuild(b)}
                          aria-label={`Lihat log untuk ${b.exeFilename}`}
                          className="p-2 text-slate-400 hover:text-slate-100 hover:bg-slate-800 rounded-md transition-colors"
                          title="Lihat Log"
                        >
                          <Terminal className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onOpenOutput(b)}
                          aria-label={`Buka output untuk ${b.exeFilename}`}
                          className="p-2 text-slate-400 hover:text-blue-400 hover:bg-blue-950/60 rounded-md transition-colors"
                          title="Buka Folder Output"
                        >
                          <FolderOpen className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          disabled={busyId === b.id}
                          onClick={() => handleDelete(b)}
                          aria-label={`Padam rekod ${b.exeFilename}`}
                          className="p-2 text-slate-400 hover:text-red-400 hover:bg-red-950/60 rounded-md transition-colors disabled:opacity-50"
                          title="Padam"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {selectedLogBuild && (
        <div className="bg-[#060A13] border border-slate-800 rounded-lg overflow-hidden">
          <div className="flex items-center justify-between px-4 py-3 border-b border-slate-800">
            <div className="text-xs font-medium text-slate-200">
              Log Binaan: <span className="font-mono">{selectedLogBuild.exeFilename}</span>
            </div>
            <button
              type="button"
              onClick={() => setSelectedLogBuild(null)}
              className="text-xs text-slate-400 hover:text-slate-100 transition-colors"
            >
              Tutup Log
            </button>
          </div>
          <pre className="p-4 text-xs leading-relaxed text-slate-300 font-mono max-h-72 overflow-auto log-scrollbar whitespace-pre-wrap select-text">
            {selectedLogBuild.logs.length > 0
              ? selectedLogBuild.logs.join('\n')
              : 'Tiada log direkodkan.'}
          </pre>
        </div>
      )}
    </div>
  );
}

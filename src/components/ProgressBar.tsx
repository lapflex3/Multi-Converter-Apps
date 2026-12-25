interface ProgressBarProps {
  label: string;
  statusText?: string;
  percent: number | null;
  tone?: 'blue' | 'emerald' | 'amber' | 'red';
  detail?: string;
  compact?: boolean;
}

const TONE_BAR: Record<NonNullable<ProgressBarProps['tone']>, string> = {
  blue: 'bg-blue-500',
  emerald: 'bg-emerald-500',
  amber: 'bg-amber-400',
  red: 'bg-red-500',
};

const TONE_TEXT: Record<NonNullable<ProgressBarProps['tone']>, string> = {
  blue: 'text-blue-400',
  emerald: 'text-emerald-400',
  amber: 'text-amber-300',
  red: 'text-red-400',
};

export function ProgressBar({
  label,
  statusText,
  percent,
  tone = 'blue',
  detail,
  compact = false,
}: ProgressBarProps) {
  const isIndeterminate = percent === null || Number.isNaN(percent);
  const clamped = isIndeterminate ? 0 : Math.max(0, Math.min(100, Math.round(percent)));

  return (
    <div
      className={
        compact
          ? 'space-y-1.5'
          : 'p-3 bg-[#0F172A] border border-slate-800 rounded-md space-y-2'
      }
    >
      <div className="flex items-center justify-between gap-3 text-xs">
        <div className="min-w-0 flex items-center gap-2">
          <span className="font-medium text-slate-200 truncate">{label}</span>
          {statusText && (
            <span className={`truncate ${TONE_TEXT[tone]}`}>{statusText}</span>
          )}
        </div>
        <span className="font-mono text-slate-300 tabular-nums shrink-0">
          {isIndeterminate ? 'Memproses...' : `${clamped}%`}
        </span>
      </div>

      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={isIndeterminate ? undefined : clamped}
        className="w-full h-2 bg-slate-800/90 rounded-full overflow-hidden border border-slate-700/50"
      >
        {isIndeterminate ? (
          <div className={`h-full w-2/5 rounded-full r2e-indeterminate ${TONE_BAR[tone]}`} />
        ) : (
          <div
            className={`h-full rounded-full transition-all duration-300 ease-out ${TONE_BAR[tone]}`}
            style={{ width: `${clamped}%` }}
          />
        )}
      </div>

      {detail && <p className="text-[11px] font-mono text-slate-400 truncate">{detail}</p>}
    </div>
  );
}

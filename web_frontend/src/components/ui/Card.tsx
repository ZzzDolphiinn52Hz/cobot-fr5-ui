import React from 'react';

export type PillTone = 'ok' | 'warn' | 'err' | 'info' | 'muted';

const PILL_TONE: Record<PillTone, string> = {
  ok: 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300',
  warn: 'border-amber-500/40 bg-amber-500/15 text-amber-300',
  err: 'border-red-500/45 bg-red-500/15 text-red-300',
  info: 'border-[#00C9B7]/40 bg-[#00C9B7]/12 text-[#5EEAD4]',
  muted: 'border-[#25465D] bg-[#091827] text-[#A5BACB]',
};

export const Pill: React.FC<{ tone?: PillTone; children: React.ReactNode; className?: string }> = ({
  tone = 'muted',
  children,
  className = '',
}) => (
  <span
    className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${PILL_TONE[tone]} ${className}`}
  >
    {children}
  </span>
);

interface CardProps {
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
  bodyClassName?: string;
  children: React.ReactNode;
}

export const Card: React.FC<CardProps> = ({
  title,
  subtitle,
  actions,
  className = '',
  bodyClassName = '',
  children,
}) => (
  <section className={`ks-panel ${className}`}>
    {(title || actions) && (
      <header className="flex flex-wrap items-start justify-between gap-2 border-b border-[#25465D]/70 px-4 py-3">
        <div className="min-w-0">
          {title && <h2 className="text-sm font-semibold text-[#F1F5F9]">{title}</h2>}
          {subtitle && <p className="mt-0.5 text-xs text-[#849AAF]">{subtitle}</p>}
        </div>
        {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
      </header>
    )}
    <div className={`p-4 ${bodyClassName}`}>{children}</div>
  </section>
);

interface SegmentedOption<T extends string> {
  id: T;
  label: string;
  badge?: string;
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
}: {
  options: SegmentedOption<T>[];
  value: T;
  onChange: (id: T) => void;
  ariaLabel: string;
}) {
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className="inline-flex rounded-lg border border-[#25465D] bg-[#091827]/90 p-0.5"
    >
      {options.map((opt) => (
        <button
          key={opt.id}
          type="button"
          role="tab"
          aria-selected={value === opt.id}
          onClick={() => onChange(opt.id)}
          className={`rounded-md px-3 py-1 text-xs font-semibold transition-all ${
            value === opt.id
              ? 'border border-[#00C9B7]/45 bg-gradient-to-r from-[#3284FF]/28 to-[#00C9B7]/28 text-[#F1F5F9] shadow-[0_0_12px_rgba(0,201,183,0.22)]'
              : 'border border-transparent text-[#849AAF] hover:text-[#F1F5F9]'
          }`}
        >
          {opt.label}
          {opt.badge && <span className="ml-1.5 font-mono text-[10px] text-[#849AAF]">{opt.badge}</span>}
        </button>
      ))}
    </div>
  );
}

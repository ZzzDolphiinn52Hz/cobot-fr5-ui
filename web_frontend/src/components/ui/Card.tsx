import React from 'react';

export type PillTone = 'ok' | 'warn' | 'err' | 'info' | 'muted';

const PILL_TONE: Record<PillTone, string> = {
  ok: 'border-emerald-200 bg-emerald-50 text-[#15803D]',
  warn: 'border-amber-200 bg-amber-50 text-[#B45309]',
  err: 'border-red-200 bg-red-50 text-[#DC2626]',
  info: 'border-teal-200 bg-teal-50 text-[#0D9488]',
  muted: 'border-[#E2E8F0] bg-[#F8FAFC] text-[#64748B]',
};

export const Pill: React.FC<{ tone?: PillTone; children: React.ReactNode; className?: string }> = ({
  tone = 'muted',
  children,
  className = '',
}) => (
  <span
    className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-semibold ${PILL_TONE[tone]} ${className}`}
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

export const Card: React.FC<CardProps> = ({ title, subtitle, actions, className = '', bodyClassName = '', children }) => (
  <section className={`rounded-xl border border-[#E2E8F0] bg-white shadow-xs ${className}`}>
    {(title || actions) && (
      <header className="flex flex-wrap items-start justify-between gap-2 border-b border-[#F1F5F9] px-4 py-3">
        <div className="min-w-0">
          {title && <h2 className="text-sm font-bold text-[#0F172A]">{title}</h2>}
          {subtitle && <p className="mt-0.5 text-xs text-[#64748B]">{subtitle}</p>}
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
    <div role="tablist" aria-label={ariaLabel} className="inline-flex rounded-lg border border-[#E2E8F0] bg-[#F1F5F9] p-1">
      {options.map((opt) => (
        <button
          key={opt.id}
          type="button"
          role="tab"
          aria-selected={value === opt.id}
          onClick={() => onChange(opt.id)}
          className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
            value === opt.id ? 'bg-white text-[#0D9488] shadow-xs' : 'text-[#64748B] hover:text-[#0F172A]'
          }`}
        >
          {opt.label}
          {opt.badge && <span className="ml-1.5 font-mono text-[10px] text-[#94A3B8]">{opt.badge}</span>}
        </button>
      ))}
    </div>
  );
}

import React from 'react';
import { NavLink } from 'react-router-dom';
import {
  Cable,
  ChevronLeft,
  ChevronRight,
  Cpu,
  LayoutGrid,
  ListVideo,
  MapPin,
  Settings,
  Zap,
  Camera,
  ListChecks,
} from 'lucide-react';
import { useUiStore } from '../../stores/uiStore';
import { TeleKinLogo } from '../brand/TeleKinLogo';

interface NavItem {
  to: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

const NAV_ITEMS: NavItem[] = [
  { to: '/', label: 'Dashboard', icon: LayoutGrid },
  { to: '/motion', label: 'Motion', icon: Zap },
  { to: '/positions', label: 'Teach Points', icon: MapPin },
  { to: '/teach-action', label: 'Teach Action', icon: ListVideo },
  { to: '/ai-mcp', label: 'AI / MCP', icon: Cpu },
  { to: '/vision', label: 'Vision', icon: Camera },
  { to: '/tasks', label: 'Task Control', icon: ListChecks },
  { to: '/connector', label: 'Connector', icon: Cable },
  { to: '/settings', label: 'Settings', icon: Settings },
];

export const Sidebar: React.FC = () => {
  const collapsed = useUiStore((s) => s.sidebarCollapsed);
  const setCollapsed = useUiStore((s) => s.setSidebarCollapsed);

  return (
    <aside
      aria-label="Primary Navigation"
      className={`relative flex shrink-0 flex-col overflow-hidden border-r border-[#25465D]/70 bg-gradient-to-b from-[#091C29] via-[#081926] to-[#06131E] transition-[width] duration-200 ${
        collapsed ? 'w-[74px]' : 'w-[228px]'
      }`}
    >
      {/* Subtle top-left atmospheric illumination */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -left-16 -top-16 h-48 w-48 rounded-full bg-[#3284FF]/10 blur-3xl"
      />

      {/* TeleKin Brand Header */}
      <div
        className={`relative z-10 flex items-center border-b border-[#25465D]/40 ${
          collapsed ? 'h-auto flex-col gap-2 px-2 py-3.5' : 'h-[76px] justify-between pl-4 pr-2.5'
        }`}
      >
        <div className="flex min-w-0 items-center gap-3">
          <TeleKinLogo className={collapsed ? 'h-10 w-10 shrink-0' : 'h-11 w-11 shrink-0'} />
          {!collapsed && (
            <div className="min-w-0">
              <div className="telekin-wordmark truncate text-[24px] leading-none tracking-tight">
                <span className="text-[#F1F5F9]">Tele</span>
                <span className="text-[#00C9B7]">Kin</span>
              </div>
              <div className="mt-1.5 truncate text-[11px] font-semibold uppercase tracking-[0.22em] text-[#A5BACB]">
                Robotics
              </div>
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={() => setCollapsed(!collapsed)}
          title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-transparent text-[#849AAF] transition-colors hover:border-[#25465D] hover:bg-[#132B40] hover:text-[#F1F5F9]"
        >
          {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-3.5 w-3.5" />}
        </button>
      </div>

      {/* Navigation menu */}
      <nav className="relative z-10 flex-1 space-y-1.5 px-3 py-3">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === '/'}
              title={collapsed ? item.label : undefined}
              className={({ isActive }) =>
                `group flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-[13px] font-semibold transition-all ${
                  isActive
                    ? 'ks-nav-active text-white'
                    : 'text-[#A5BACB] hover:bg-[#132B40]/75 hover:text-[#F1F5F9]'
                }`
              }
            >
              {({ isActive }) => (
                <>
                  <Icon
                    className={`h-[17px] w-[17px] shrink-0 transition-colors ${
                      isActive ? 'text-white' : 'text-[#849AAF] group-hover:text-[#00C9B7]'
                    }`}
                  />
                  {!collapsed && <span className="truncate">{item.label}</span>}
                </>
              )}
            </NavLink>
          );
        })}
      </nav>

      {/* Angular Kinetic Spectrum brand motif at bottom of sidebar (decorative, non-interactive) */}
      <svg
        aria-hidden="true"
        viewBox="0 0 228 240"
        fill="none"
        preserveAspectRatio="none"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-56 w-full select-none opacity-95"
      >
        <defs>
          <linearGradient id="sb-ribbon-a" x1="0" y1="220" x2="180" y2="80" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#00C9B7" stopOpacity="0.62" />
            <stop offset="50%" stopColor="#3284FF" stopOpacity="0.32" />
            <stop offset="100%" stopColor="#101E2D" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="sb-ribbon-b" x1="18" y1="240" x2="215" y2="120" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#3284FF" stopOpacity="0.48" />
            <stop offset="65%" stopColor="#00C9B7" stopOpacity="0.16" />
            <stop offset="100%" stopColor="#06111D" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="sb-edge" x1="0" y1="200" x2="175" y2="70" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#5EEAD4" stopOpacity="0.7" />
            <stop offset="100%" stopColor="#3284FF" stopOpacity="0" />
          </linearGradient>
        </defs>
        <polygon points="0,192 178,72 228,118 228,240 0,240" fill="url(#sb-ribbon-b)" />
        <polygon points="0,174 166,56 196,86 0,236" fill="url(#sb-ribbon-a)" />
        <line x1="0" y1="174" x2="166" y2="56" stroke="url(#sb-edge)" strokeWidth="1.25" />
        <polygon points="104,190 228,114 228,240 160,240" fill="#06111D" fillOpacity="0.52" />
      </svg>
    </aside>
  );
};

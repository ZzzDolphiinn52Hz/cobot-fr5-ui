import React from 'react';
import { NavLink } from 'react-router-dom';
import {
  Activity,
  ChevronLeft,
  ChevronRight,
  Cpu,
  LayoutDashboard,
  ListVideo,
  MapPin,
  Settings,
} from 'lucide-react';
import { useUiStore } from '../../stores/uiStore';
import { TeleKinLogo } from '../brand/TeleKinLogo';

interface NavItem {
  to: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

const NAV_ITEMS: NavItem[] = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/motion', label: 'Motion', icon: Activity },
  { to: '/positions', label: 'Teach Points', icon: MapPin },
  { to: '/teach-action', label: 'Teach Action', icon: ListVideo },
  { to: '/ai-mcp', label: 'AI / MCP', icon: Cpu },
  { to: '/settings', label: 'Settings', icon: Settings },
];

export const Sidebar: React.FC = () => {
  const collapsed = useUiStore((s) => s.sidebarCollapsed);
  const setCollapsed = useUiStore((s) => s.setSidebarCollapsed);

  return (
    <aside
      aria-label="Primary Navigation"
      className={`flex shrink-0 flex-col border-r border-[#E2E8F0] bg-white transition-[width] duration-200 ${
        collapsed ? 'w-[74px]' : 'w-[228px]'
      }`}
    >
      {/* TeleKin Brand Header */}
      <div className="flex h-16 items-center justify-between px-4">
        <div className="flex items-center gap-2.5 overflow-hidden">
          <TeleKinLogo className="h-9 w-9 shrink-0" />
          {!collapsed && (
            <div className="min-w-0">
              <div className="truncate text-[16px] font-extrabold leading-tight tracking-tight text-[#0F172A]">
                TeleKin
              </div>
              <div className="truncate text-[9.5px] font-bold uppercase tracking-[0.09em] text-[#64748B]">
                Cobot Control Center
              </div>
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={() => setCollapsed(!collapsed)}
          title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[#94A3B8] hover:bg-[#F1F5F9] hover:text-[#0F172A]"
        >
          {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
        </button>
      </div>

      {/* Navigation menu */}
      <nav className="flex-1 space-y-1 px-3 py-2.5">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === '/'}
              title={collapsed ? item.label : undefined}
              className={({ isActive }) =>
                `group flex items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-[13px] font-semibold transition-all ${
                  isActive
                    ? 'bg-[#0D9488] text-white shadow-sm shadow-teal-900/15'
                    : 'text-[#334155] hover:bg-teal-50/70 hover:text-[#0D9488]'
                }`
              }
            >
              {({ isActive }) => (
                <>
                  <Icon
                    className={`h-4 w-4 shrink-0 ${
                      isActive ? 'text-white' : 'text-[#64748B] group-hover:text-[#0D9488]'
                    }`}
                  />
                  {!collapsed && <span className="truncate">{item.label}</span>}
                </>
              )}
            </NavLink>
          );
        })}
      </nav>
    </aside>
  );
};

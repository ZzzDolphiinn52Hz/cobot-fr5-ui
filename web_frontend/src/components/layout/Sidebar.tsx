import React from 'react';
import { NavLink } from 'react-router-dom';
import {
  Activity,
  Bot,
  ChevronLeft,
  ChevronRight,
  Cpu,
  Hand,
  LayoutDashboard,
  MapPin,
  Settings,
} from 'lucide-react';
import { useRobotStore } from '../../stores/robotStore';
import { useUiStore } from '../../stores/uiStore';

interface NavItem {
  to: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: string;
}

const NAV_ITEMS: NavItem[] = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/motion', label: 'Motion', icon: Activity },
  { to: '/positions', label: 'Teach Points', icon: MapPin },
  { to: '/gripper', label: 'Gripper', icon: Hand, badge: 'N/A' },
  { to: '/ai-mcp', label: 'AI / MCP', icon: Cpu },
  { to: '/settings', label: 'Settings', icon: Settings },
];

export const Sidebar: React.FC = () => {
  const collapsed = useUiStore((s) => s.sidebarCollapsed);
  const setCollapsed = useUiStore((s) => s.setSidebarCollapsed);
  const systemInfo = useRobotStore((s) => s.systemInfo);
  const driver = useRobotStore((s) => s.status.driver);

  return (
    <aside
      aria-label="Primary Navigation"
      className={`flex shrink-0 flex-col border-r border-[#E2E8F0] bg-white transition-[width] duration-200 ${
        collapsed ? 'w-[72px]' : 'w-[228px]'
      }`}
    >
      {/* Brand header */}
      <div className="flex h-16 items-center justify-between border-b border-[#E2E8F0] px-3">
        <div className="flex items-center gap-2.5 overflow-hidden">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#087FC1] text-white shadow-sm">
            <Bot className="h-5 w-5" />
          </div>
          {!collapsed && (
            <div className="min-w-0">
              <div className="truncate text-sm font-bold leading-tight text-[#172B43]">FR5 Control Center</div>
              <div className="truncate text-[11px] font-medium text-[#64748B]">Industrial Digital Twin</div>
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={() => setCollapsed(!collapsed)}
          title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[#E2E8F0] text-[#64748B] hover:bg-[#F1F5F9] hover:text-[#172B43]"
        >
          {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
        </button>
      </div>

      {/* Navigation menu */}
      <nav className="flex-1 space-y-1 p-2.5">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === '/'}
              title={collapsed ? item.label : undefined}
              className={({ isActive }) =>
                `group flex items-center justify-between rounded-lg px-3 py-2 text-[13px] font-medium transition-colors ${
                  isActive
                    ? 'bg-[#087FC1] text-white shadow-sm'
                    : 'text-[#172B43] hover:bg-[#F1F5F9] hover:text-[#087FC1]'
                }`
              }
            >
              {({ isActive }) => (
                <>
                  <span className="flex min-w-0 items-center gap-2.5">
                    <Icon
                      className={`h-4 w-4 shrink-0 ${
                        isActive ? 'text-white' : 'text-[#64748B] group-hover:text-[#087FC1]'
                      }`}
                    />
                    {!collapsed && <span className="truncate">{item.label}</span>}
                  </span>
                  {!collapsed && (item.to === '/motion' ? (driver === 'mock' ? 'Mock' : systemInfo?.physical_motion_enabled ? 'MoveJ' : 'Locked') : item.badge) && (
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
                        isActive ? 'bg-white/20 text-white' : 'bg-[#F1F5F9] text-[#64748B]'
                      }`}
                    >
                      {item.to === '/motion'
                        ? driver === 'mock'
                          ? 'Mock'
                          : systemInfo?.physical_motion_enabled
                            ? 'MoveJ'
                            : 'Locked'
                        : item.badge}
                    </span>
                  )}
                </>
              )}
            </NavLink>
          );
        })}
      </nav>

      {/* Version / platform footer */}
      <div className="border-t border-[#E2E8F0] px-3 py-3 text-[11px] text-[#64748B]">
        {collapsed ? (
          <div className="text-center font-mono text-[10px]">v2.5</div>
        ) : (
          <div className="space-y-0.5">
            <div className="font-semibold text-[#172B43]">
              Web UI 2.5.0 • API {systemInfo?.version ?? '2.4.0'}
            </div>
            <div className="truncate uppercase tracking-wide text-[10px]">
              FAIRINO FR5 • {driver === 'mock' ? 'MOCK' : 'SDK / READ-ONLY'}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
};

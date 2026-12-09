import React from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AppShell } from './components/layout/AppShell';
import { useTelemetryConnection } from './hooks/useTelemetryConnection';
import { Dashboard } from './pages/Dashboard';
import { MotionControl } from './pages/MotionControl';
import { TeachPoints } from './pages/TeachPoints';
import { TeachAction } from './pages/TeachAction';
import { AIMCP } from './pages/AIMCP';
import { Settings } from './pages/Settings';
import { Connector } from './pages/Connector';
import { Vision } from './pages/Vision';
import { TaskControl } from './pages/TaskControl';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

const ROUTE_TITLES: Record<string, string> = {
  '/': 'Dashboard',
  '/motion': 'Motion Control',
  '/positions': 'Teach Points',
  '/teach-action': 'Teach Action',
  '/ai-mcp': 'AI / MCP',
  '/connector': 'Robot Connector',
  '/settings': 'Settings',
  '/vision': 'Vision',
  '/tasks': 'Task Control',
};

const AppRoutes: React.FC = () => {
  const telemetry = useTelemetryConnection();
  const location = useLocation();
  const pageTitle = ROUTE_TITLES[location.pathname] ?? 'TeleKin';
  const showDigitalTwin = location.pathname !== '/settings' && location.pathname !== '/connector';

  return (
    <AppShell pageTitle={pageTitle} telemetry={telemetry} showDigitalTwin={showDigitalTwin}>
      <Routes>
        <Route path="/" element={<Dashboard telemetry={telemetry} />} />
        <Route path="/motion" element={<MotionControl />} />
        <Route path="/positions" element={<TeachPoints />} />
        <Route path="/teach-action" element={<TeachAction />} />
        <Route path="/gripper" element={<Navigate to="/motion" replace />} />
        <Route path="/ai-mcp" element={<AIMCP />} />
        <Route path="/connector" element={<Connector />} />
        <Route path="/settings" element={<Settings />} />
        <Route path="/vision" element={<Vision />} />
        <Route path="/tasks" element={<TaskControl />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </AppShell>
  );
};

export const App: React.FC = () => {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AppRoutes />
      </BrowserRouter>
    </QueryClientProvider>
  );
};

export default App;

import React, { Component, useCallback, useRef, useState } from 'react';
import { Canvas } from '@react-three/fiber';
import * as THREE from 'three';
import {
  AlertTriangle,
  Box as BoxIcon,
  Crosshair,
  Expand,
  Eye,
  GitCommitHorizontal,
  Maximize2,
  Minimize2,
  Power,
  RotateCcw,
  Settings2,
  Trash2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useConnectionStore } from '../stores/connectionStore';
import { useRobotStore } from '../stores/robotStore';
import { useUiStore } from '../stores/uiStore';
import { CameraControls } from './CameraControls';
import { RobotModel } from './RobotModel';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

class SceneErrorBoundary extends Component<{ children: React.ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, message: '' };

  static getDerivedStateFromError(err: Error): ErrorBoundaryState {
    return { hasError: true, message: err.message || 'WebGL rendering failure' };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex h-full items-center justify-center rounded-lg border border-red-200 bg-red-50 p-6 text-center">
          <div>
            <AlertTriangle className="mx-auto mb-2 h-8 w-8 text-[#DC2626]" />
            <p className="text-sm font-semibold text-[#172B43]">3D WebGL Viewport Unavailable</p>
            <p className="mt-1 text-xs text-[#64748B]">{this.state.message}</p>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function ToolbarBtn({
  title,
  onClick,
  active = false,
  children,
}: {
  title: string;
  onClick: () => void;
  active?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition ${
        active
          ? 'border border-sky-300 bg-sky-50 text-[#087FC1]'
          : 'border border-transparent text-[#172B43] hover:bg-slate-200/70'
      }`}
    >
      {children}
    </button>
  );
}

export function RobotScene({
  onConnect,
  connectBusy = false,
  minHeightClass = 'h-[430px]',
  ghostJointsDeg = null,
}: {
  onConnect?: () => void;
  connectBusy?: boolean;
  minHeightClass?: string;
  ghostJointsDeg?: number[] | null;
}) {
  const description = useRobotStore((s) => s.description);
  const connected = useRobotStore((s) => s.status.connected);
  const stale = useRobotStore((s) => s.status.stale);
  const hostFreshness = useRobotStore((s) => s.status.host_freshness);
  const driver = useRobotStore((s) => s.status.driver);
  const tcpAvailable = useRobotStore(
    (s) => Array.isArray(s.status.tcp_mm_deg) && (s.status.workobject_id === null || s.status.workobject_id === 0),
  );
  const backendReachable = useConnectionStore((s) => s.backendReachable);
  const wsState = useConnectionStore((s) => s.wsState);

  const showFlangeAxes = useUiStore((s) => s.showFlangeAxes);
  const showTcpMarker = useUiStore((s) => s.showTcpMarker);
  const showTrail = useUiStore((s) => s.showTrail);
  const showBaseAxes = useUiStore((s) => s.showBaseAxes);
  const showGrid = useUiStore((s) => s.showGrid);
  const smoothMotion = useUiStore((s) => s.smoothMotion);
  const trailMaxPoints = useUiStore((s) => s.trailMaxPoints);
  const fullscreenViewport = useUiStore((s) => s.fullscreenViewport);
  const togglePref = useUiStore((s) => s.togglePref);
  const setTrailMaxPoints = useUiStore((s) => s.setTrailMaxPoints);
  const triggerCamera = useUiStore((s) => s.triggerCamera);
  const clearTrail = useUiStore((s) => s.clearTrail);
  const setFullscreenViewport = useUiStore((s) => s.setFullscreenViewport);

  const [menuOpen, setMenuOpen] = useState(false);
  const [meshesLoaded, setMeshesLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const boundsRef = useRef<THREE.Box3 | null>(null);

  const onLoaded = useCallback(() => setMeshesLoaded(true), []);
  const onLoadError = useCallback((msg: string) => setLoadError(msg), []);

  const poseVisible = backendReachable && connected && !stale && meshesLoaded && !loadError;

  return (
    <div className="flex flex-col rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] shadow-xs">
      {/* Viewport Header & Icon Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] px-3 py-2">
        <div className="flex flex-wrap items-center gap-1">
          <ToolbarBtn title="Fit Robot" onClick={() => triggerCamera('fit')}>
            <Expand className="h-3.5 w-3.5" />
          </ToolbarBtn>
          <ToolbarBtn title="Reset Camera" onClick={() => triggerCamera('reset')}>
            <RotateCcw className="h-3.5 w-3.5" />
          </ToolbarBtn>
          <ToolbarBtn title="Isometric View" onClick={() => triggerCamera('preset', 'iso')}>
            <BoxIcon className="h-3.5 w-3.5" />
          </ToolbarBtn>
          <ToolbarBtn title="Front View" onClick={() => triggerCamera('preset', 'front')}>
            <span className="text-[11px] font-semibold">F</span>
          </ToolbarBtn>
          <ToolbarBtn title="Side View" onClick={() => triggerCamera('preset', 'side')}>
            <span className="text-[11px] font-semibold">S</span>
          </ToolbarBtn>
          <ToolbarBtn title="Top View" onClick={() => triggerCamera('preset', 'top')}>
            <span className="text-[11px] font-semibold">T</span>
          </ToolbarBtn>

          <span className="mx-1 h-4 w-px bg-[#E2E8F0]" />

          <ToolbarBtn title="Zoom In" onClick={() => triggerCamera('zoomIn')}>
            <ZoomIn className="h-3.5 w-3.5" />
          </ToolbarBtn>
          <ToolbarBtn title="Zoom Out" onClick={() => triggerCamera('zoomOut')}>
            <ZoomOut className="h-3.5 w-3.5" />
          </ToolbarBtn>

          <span className="mx-1 h-4 w-px bg-[#E2E8F0]" />

          <ToolbarBtn
            title="Toggle FK Flange XYZ Frame (URDF wrist3 + 0.099 m)"
            onClick={() => togglePref('showFlangeAxes')}
            active={showFlangeAxes}
          >
            <Eye className="h-3.5 w-3.5" />
            <span>Flange</span>
          </ToolbarBtn>
          <ToolbarBtn
            title="Toggle SDK TCP Position Marker (orientation omitted: Euler unverified)"
            onClick={() => togglePref('showTcpMarker')}
            active={showTcpMarker}
          >
            <Crosshair className="h-3.5 w-3.5" />
            <span>TCP</span>
          </ToolbarBtn>
          <ToolbarBtn
            title="Toggle SDK TCP Path Trail (visual only)"
            onClick={() => togglePref('showTrail')}
            active={showTrail}
          >
            <GitCommitHorizontal className="h-3.5 w-3.5" />
            <span>Trail</span>
          </ToolbarBtn>
          <ToolbarBtn title="Clear TCP Trail" onClick={clearTrail}>
            <Trash2 className="h-3.5 w-3.5" />
          </ToolbarBtn>
        </div>

        <div className="relative flex items-center gap-1">
          <ToolbarBtn title="View Settings" onClick={() => setMenuOpen((o) => !o)} active={menuOpen}>
            <Settings2 className="h-3.5 w-3.5" />
            <span>View</span>
          </ToolbarBtn>
          <ToolbarBtn
            title={fullscreenViewport ? 'Exit Fullscreen Viewport' : 'Fullscreen Viewport'}
            onClick={() => setFullscreenViewport(!fullscreenViewport)}
            active={fullscreenViewport}
          >
            {fullscreenViewport ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
          </ToolbarBtn>

          {menuOpen && (
            <div className="absolute right-0 top-8 z-30 w-64 rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] p-2 shadow-lg">
              <p className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wide text-[#64748B]">
                Viewport Overlays
              </p>
              <label className="flex cursor-pointer items-center justify-between rounded px-2 py-1.5 text-xs hover:bg-slate-50">
                <span>Base XYZ Frame</span>
                <input type="checkbox" checked={showBaseAxes} onChange={() => togglePref('showBaseAxes')} />
              </label>
              <label className="flex cursor-pointer items-center justify-between rounded px-2 py-1.5 text-xs hover:bg-slate-50">
                <span>Ground Grid (2 m)</span>
                <input type="checkbox" checked={showGrid} onChange={() => togglePref('showGrid')} />
              </label>
              <label className="flex cursor-pointer items-center justify-between rounded px-2 py-1.5 text-xs hover:bg-slate-50">
                <span>Smooth Visual Motion</span>
                <input type="checkbox" checked={smoothMotion} onChange={() => togglePref('smoothMotion')} />
              </label>
              <div className="mt-1 border-t border-[#E2E8F0] pt-1.5">
                <span className="block px-2 text-[11px] font-medium text-[#64748B]">TCP Trail Length</span>
                <div className="mt-1 flex gap-1 px-2">
                  {([100, 300, 600] as const).map((len) => (
                    <button
                      key={len}
                      type="button"
                      onClick={() => setTrailMaxPoints(len)}
                      className={`flex-1 rounded border px-2 py-1 text-xs font-medium ${
                        trailMaxPoints === len
                          ? 'border-[#087FC1] bg-sky-50 text-[#087FC1]'
                          : 'border-[#E2E8F0] text-[#64748B] hover:bg-slate-50'
                      }`}
                    >
                      {len}
                    </button>
                  ))}
                </div>
              </div>
              <div
                className="mt-2 rounded border border-dashed border-[#E2E8F0] bg-slate-50 px-2 py-1.5 text-[11px] text-[#64748B]"
                title="Disabled: no verified FR5 gripper STL asset or mounting transform"
              >
                Static Gripper 3D: Unavailable (no verified asset)
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Status Banner */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] bg-[#F8FAFC] px-3 py-1.5 text-[11px] text-[#64748B]">
        <span className="flex flex-wrap items-center gap-2">
          <span>
            {driver === 'mock' ? 'MOCK' : 'SDK'} • {smoothMotion ? 'Visual interp ON' : 'Raw samples'} •{' '}
            {tcpAvailable ? 'TCP marker: pos only (Euler unverified)' : 'Flange FK frame only'}
          </span>
          {ghostJointsDeg && (
            <span className="inline-flex items-center gap-2 rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 font-medium text-[#087FC1]">
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-full bg-[#172B43]" />
                Current
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-full bg-[#0EA5E9]/50 ring-1 ring-[#0EA5E9]" />
                Next target
              </span>
            </span>
          )}
        </span>
        <span>Axes: X=Red, Y=Green, Z=Blue • Visual only</span>
      </div>

      {/* Canvas + Empty/Error State */}
      <div className={`relative w-full overflow-hidden rounded-b-xl bg-[#EDF2F7] ${minHeightClass}`}>
        <div className="absolute inset-0">
          <SceneErrorBoundary>
            <Canvas
              style={{ width: '100%', height: '100%' }}
              camera={{ position: [1.35, 1.05, 1.35], fov: 42, near: 0.05, far: 25 }}
              dpr={[1, 2]}
              gl={{ antialias: true, powerPreference: 'high-performance' }}
              onCreated={({ gl }) => {
                gl.setClearColor('#EDF2F7');
                gl.domElement.addEventListener('webglcontextlost', (e) => {
                  e.preventDefault();
                  setLoadError('WebGL context lost. Reload page to restore 3D viewport.');
                });
              }}
            >
              <ambientLight intensity={0.72} />
              <hemisphereLight args={['#FFFFFF', '#CBD5E1', 0.65]} />
              <directionalLight position={[3, 4, 3]} intensity={0.95} />
              <directionalLight position={[-3, 2, -2]} intensity={0.42} />

              {description && (
                <RobotModel
                  description={description}
                  boundsRef={boundsRef}
                  onLoaded={onLoaded}
                  onLoadError={onLoadError}
                  ghostJointsDeg={ghostJointsDeg}
                />
              )}
              <CameraControls boundsRef={boundsRef} autoFitSignal={poseVisible} />
            </Canvas>
          </SceneErrorBoundary>
        </div>

        {/* Empty / Unavailable / Stale Overlay (hides robot pose when not live) */}
        {!poseVisible && (
          <div className="absolute inset-0 z-10 flex items-center justify-center bg-[#F4F7FB]/90 p-6 backdrop-blur-[1px]">
            <div className="w-full max-w-sm rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-6 text-center shadow-sm">
              <BoxIcon className="mx-auto mb-3 h-10 w-10 text-[#087FC1]" />
              <h3 className="text-sm font-bold text-[#172B43]">
                {loadError
                  ? '3D Asset Error'
                  : !backendReachable
                    ? 'Backend Unavailable'
                    : !connected
                      ? 'Robot Disconnected'
                      : stale
                        ? `Telemetry ${hostFreshness === 'stale' ? 'Stale' : 'Unavailable'}`
                        : !meshesLoaded
                          ? 'Loading 3D URDF Assets…'
                          : 'Waiting for Live Telemetry'}
              </h3>
              <p className="mt-1 text-xs text-[#64748B]">
                {loadError
                  ? loadError
                  : !backendReachable
                    ? 'Start the FastAPI Web Backend on 127.0.0.1:8000 to stream telemetry.'
                    : !connected
                      ? 'Connect to your FAIRINO FR5 (or Mock simulation) to start live 3D visualization.'
                      : stale
                        ? `Pose hidden while telemetry is ${hostFreshness} (WebSocket: ${wsState}).`
                        : !meshesLoaded
                          ? 'Streaming official FR5 STL meshes from backend asset mount…'
                          : `Waiting for fresh joint frame (WebSocket: ${wsState}).`}
              </p>
              {backendReachable && !connected && !loadError && onConnect && (
                <button
                  type="button"
                  disabled={connectBusy}
                  onClick={onConnect}
                  className="mt-4 inline-flex items-center gap-1.5 rounded-md bg-[#087FC1] px-4 py-2 text-xs font-semibold text-white hover:bg-[#066CA6] disabled:opacity-50"
                >
                  <Power className="h-3.5 w-3.5" />
                  <span>{connectBusy ? 'Connecting…' : 'Connect'}</span>
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

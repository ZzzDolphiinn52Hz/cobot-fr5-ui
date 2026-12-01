import React, { Component, useCallback, useEffect, useRef, useState } from 'react';
import { Canvas } from '@react-three/fiber';
import * as THREE from 'three';
import {
  AlertTriangle,
  Box as BoxIcon,
  ChevronDown,
  Crosshair,
  Maximize2,
  Minimize2,
  Power,
  RotateCcw,
  Trash2,
  X,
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
            <p className="text-sm font-semibold text-[#0F172A]">3D WebGL Viewport Unavailable</p>
            <p className="mt-1 text-xs text-[#64748B]">{this.state.message}</p>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function PillBtn({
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
      className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition ${
        active
          ? 'border-[#0D9488] bg-teal-50 text-[#0D9488]'
          : 'border-[#E2E8F0] bg-white text-[#0F172A] hover:bg-[#F8FAFC]'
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
  const backendReachable = useConnectionStore((s) => s.backendReachable);
  const wsState = useConnectionStore((s) => s.wsState);

  const showFlangeAxes = useUiStore((s) => s.showFlangeAxes);
  const showTcpMarker = useUiStore((s) => s.showTcpMarker);
  const showTrail = useUiStore((s) => s.showTrail);
  const showBaseAxes = useUiStore((s) => s.showBaseAxes);
  const showGrid = useUiStore((s) => s.showGrid);
  const showWorkbench = useUiStore((s) => s.showWorkbench);
  const smoothMotion = useUiStore((s) => s.smoothMotion);
  const fullscreenViewport = useUiStore((s) => s.fullscreenViewport);
  const togglePref = useUiStore((s) => s.togglePref);
  const triggerCamera = useUiStore((s) => s.triggerCamera);
  const clearTrail = useUiStore((s) => s.clearTrail);
  const setFullscreenViewport = useUiStore((s) => s.setFullscreenViewport);
  const errorAlert = useUiStore((s) => s.errorAlert);
  const clearErrorAlert = useUiStore((s) => s.clearErrorAlert);

  useEffect(() => {
    if (!errorAlert) return;
    const timer = window.setTimeout(() => clearErrorAlert(), 7000);
    return () => window.clearTimeout(timer);
  }, [errorAlert, clearErrorAlert]);

  const [menuOpen, setMenuOpen] = useState(false);
  const [meshesLoaded, setMeshesLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const boundsRef = useRef<THREE.Box3 | null>(null);

  const onLoaded = useCallback(() => setMeshesLoaded(true), []);
  const onLoadError = useCallback((msg: string) => setLoadError(msg), []);

  const poseVisible = backendReachable && connected && !stale && meshesLoaded && !loadError;

  return (
    <div className="flex h-full flex-col rounded-xl border border-[#E2E8F0] bg-white p-4 shadow-xs">
      {/* Clean 4-button Digital Twin Header matching reference mockups */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <h2 className="text-sm font-bold text-[#0F172A]">Digital Twin</h2>
          {ghostJointsDeg && (
            <span className="inline-flex items-center gap-2 rounded-full bg-teal-50 px-2.5 py-0.5 text-[11px] font-medium text-[#0D9488]">
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-full bg-[#0F172A]" />
                Current
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-full bg-[#06B6D4]/55 ring-1 ring-[#06B6D4]" />
                Target
              </span>
            </span>
          )}
        </div>

        <div className="relative flex items-center gap-1.5">
          <PillBtn title="Fit Robot" onClick={() => triggerCamera('fit')}>
            <Crosshair className="h-3.5 w-3.5" />
            <span>Fit</span>
          </PillBtn>
          <PillBtn title="Reset Camera" onClick={() => triggerCamera('reset')}>
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Reset</span>
          </PillBtn>
          <PillBtn title="Camera & Overlays" onClick={() => setMenuOpen((o) => !o)} active={menuOpen}>
            <span>View</span>
            <ChevronDown className="h-3.5 w-3.5" />
          </PillBtn>
          <PillBtn
            title={fullscreenViewport ? 'Exit Fullscreen' : 'Fullscreen'}
            onClick={() => setFullscreenViewport(!fullscreenViewport)}
            active={fullscreenViewport}
          >
            {fullscreenViewport ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
          </PillBtn>

          {menuOpen && (
            <div className="absolute right-0 top-10 z-30 w-60 rounded-xl border border-[#E2E8F0] bg-white p-2.5 shadow-lg">
              <p className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wide text-[#94A3B8]">Camera Preset</p>
              <div className="mb-2 grid grid-cols-4 gap-1 px-1">
                {(
                  [
                    ['iso', 'Iso'],
                    ['front', 'Front'],
                    ['side', 'Side'],
                    ['top', 'Top'],
                  ] as const
                ).map(([preset, label]) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => {
                      triggerCamera('preset', preset);
                      setMenuOpen(false);
                    }}
                    className="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] py-1 text-[11px] font-semibold text-[#0F172A] hover:border-[#0D9488] hover:text-[#0D9488]"
                  >
                    {label}
                  </button>
                ))}
              </div>

              <p className="border-t border-[#F1F5F9] px-2 pt-2 text-[10px] font-semibold uppercase tracking-wide text-[#94A3B8]">
                Overlays
              </p>
              {(
                [
                  ['showFlangeAxes', 'Flange XYZ Frame', showFlangeAxes],
                  ['showTcpMarker', 'TCP Marker', showTcpMarker],
                  ['showTrail', 'TCP Trail', showTrail],
                  ['showBaseAxes', 'Base XYZ Frame', showBaseAxes],
                  ['showWorkbench', 'Workbench & Base Plate', showWorkbench],
                  ['showGrid', 'Ground Grid', showGrid],
                  ['smoothMotion', 'Smooth Motion', smoothMotion],
                ] as const
              ).map(([pref, label, val]) => (
                <label key={pref} className="flex cursor-pointer items-center justify-between rounded px-2 py-1 text-xs text-[#0F172A] hover:bg-[#F8FAFC]">
                  <span>{label}</span>
                  <input type="checkbox" checked={val} onChange={() => togglePref(pref)} />
                </label>
              ))}

              <button
                type="button"
                onClick={clearTrail}
                className="mt-1.5 flex w-full items-center justify-center gap-1.5 rounded-md border border-[#E2E8F0] py-1 text-xs font-semibold text-[#64748B] hover:bg-[#F8FAFC] hover:text-[#0F172A]"
              >
                <Trash2 className="h-3 w-3" />
                Clear Trail
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Rounded 3D Canvas */}
      <div className={`relative w-full flex-1 overflow-hidden rounded-xl bg-[#EEF2F6] ${minHeightClass}`}>
        {errorAlert && (
          <div
            role="alert"
            className="pointer-events-auto absolute left-3 right-3 top-3 z-30 flex items-start gap-2.5 rounded-xl border border-red-200/90 bg-red-50/95 px-3.5 py-2.5 text-xs font-medium text-[#B91C1C] shadow-md backdrop-blur-sm"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#DC2626]" />
            <span className="min-w-0 flex-1 break-words leading-relaxed">{errorAlert.message}</span>
            <button
              type="button"
              onClick={clearErrorAlert}
              aria-label="Dismiss error alert"
              className="rounded-md p-0.5 text-[#DC2626]/70 transition-colors hover:bg-red-100 hover:text-[#B91C1C]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
        <div className="absolute inset-0">
          <SceneErrorBoundary>
            <Canvas
              style={{ width: '100%', height: '100%' }}
              camera={{ position: [1.35, 1.05, 1.35], fov: 42, near: 0.05, far: 25 }}
              dpr={[1, 2]}
              gl={{ antialias: true, powerPreference: 'high-performance' }}
              onCreated={({ gl }) => {
                gl.setClearColor('#EEF2F6');
                gl.domElement.addEventListener('webglcontextlost', (e) => {
                  e.preventDefault();
                  setLoadError('WebGL context lost. Reload page to restore 3D viewport.');
                });
              }}
            >
              <ambientLight intensity={0.78} />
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

        {!poseVisible && (
          <div className="absolute inset-0 z-10 flex items-center justify-center bg-[#F4F7FB]/90 p-6 backdrop-blur-[1px]">
            <div className="w-full max-w-sm rounded-xl border border-[#E2E8F0] bg-white p-6 text-center shadow-sm">
              <BoxIcon className="mx-auto mb-3 h-10 w-10 text-[#0D9488]" />
              <h3 className="text-sm font-bold text-[#0F172A]">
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
                    ? 'Start the FastAPI Web Backend on 127.0.0.1:8000.'
                    : !connected
                      ? 'Connect to start live 3D visualization.'
                      : stale
                        ? `Pose hidden while telemetry is ${hostFreshness} (WebSocket: ${wsState}).`
                        : !meshesLoaded
                          ? 'Streaming official FR5 STL meshes…'
                          : `Waiting for fresh joint frame (WebSocket: ${wsState}).`}
              </p>
              {backendReachable && !connected && !loadError && onConnect && (
                <button
                  type="button"
                  disabled={connectBusy}
                  onClick={onConnect}
                  className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-[#0D9488] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0F766E] disabled:opacity-50"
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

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
import type { VisionSnapshot } from '../types/vision';
import { useVisionSnapshot } from '../hooks/useVisionSnapshot';

const OBJECT_COLORS: Record<string, string> = { red: '#ef4444', blue: '#3284FF', green: '#22c55e', yellow: '#eab308' };

/**
 * Simulated registry objects (Gateway schema 0.5), drawn exactly where the snapshot reports them: pose, carried
 * state and placement all come from the Gateway, never inferred from the UI plan. Rendered inside the same
 * Z-up→Y-up group as the robot so base_link coordinates and orientation_xyzw apply unchanged.
 */
function SimulatedObjects({ snapshot }: { snapshot: VisionSnapshot | null }) {
  if (!snapshot || snapshot.stale) return null;
  return <group rotation={[-Math.PI / 2, 0, 0]}>{snapshot.objects.filter((o) => o.base_position_m?.length === 3 && o.dimensions_m?.length === 3).map((obj) => {
    const color = OBJECT_COLORS[obj.color ?? obj.class_name] ?? '#94a3b8';
    const attached = obj.state === 'attached';
    const [x, y, z, w] = obj.orientation_xyzw ?? [0, 0, 0, 1];
    return <mesh key={obj.object_id} name={`sim-object-${obj.object_id}`} position={obj.base_position_m as [number, number, number]} quaternion={[x, y, z, w]}>
      <boxGeometry args={obj.dimensions_m as [number, number, number]} />
      <meshStandardMaterial color={color} emissive={attached ? '#00C9B7' : color} emissiveIntensity={attached ? 0.55 : 0.12} />
    </mesh>;
  })}</group>;
}

function VisionMarkers({ snapshot }: { snapshot: VisionSnapshot | null }) {
  if (!snapshot || snapshot.stale) return null;
  return <>{snapshot.objects.filter((o) => o.base_position_m && o.base_position_m.length === 3).map((obj) => {
    const p = obj.base_position_m!;
    return <group key={obj.object_id} position={[p[0], p[2], -p[1]]}>
      <mesh><sphereGeometry args={[0.025, 16, 16]} /><meshStandardMaterial color={obj.class_name === 'red' ? '#ef4444' : '#3284FF'} emissive={obj.class_name === 'red' ? '#7f1d1d' : '#123a78'} /></mesh>
    </group>;
  })}</>;
}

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
        <div className="flex h-full items-center justify-center rounded-xl border border-red-500/40 bg-[#1B0E14] p-6 text-center">
          <div>
            <AlertTriangle className="mx-auto mb-2 h-8 w-8 text-[#F87171]" />
            <p className="text-sm font-semibold text-[#F1F5F9]">3D WebGL Viewport Unavailable</p>
            <p className="mt-1 text-xs text-[#A5BACB]">{this.state.message}</p>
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
      className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition-all ${
        active
          ? 'border-[#00C9B7]/60 bg-[#00C9B7]/15 text-[#5EEAD4] shadow-[0_0_12px_rgba(0,201,183,0.2)]'
          : 'border-[#25465D] bg-[#0B1C2C]/90 text-[#CBD5E1] hover:border-[#365C78] hover:bg-[#132B40] hover:text-[#F1F5F9]'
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
  const systemInfo = useRobotStore((s) => s.systemInfo);
  const connected = useRobotStore((s) => s.status.connected);
  const stale = useRobotStore((s) => s.status.stale);
  const driver = useRobotStore((s) => s.status.driver);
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
  const [vision, setVision] = useState<VisionSnapshot | null>(null);
  const taskVisionSource = useUiStore((s) => s.taskVisionSource);
  const { snapshot: simulatedVision } = useVisionSnapshot('simulated', taskVisionSource === 'simulated');
  const boundsRef = useRef<THREE.Box3 | null>(null);

  const onLoaded = useCallback(() => setMeshesLoaded(true), []);
  const onLoadError = useCallback((msg: string) => setLoadError(msg), []);
  useEffect(() => {
    let active = true;
    if (taskVisionSource === 'simulated') { setVision(null); return undefined; }
    const poll = async () => { try { const r = await fetch('/api/v1/vision/objects'); if (r.ok && active) setVision(await r.json()); } catch { /* vision is optional */ } };
    void poll(); const timer = window.setInterval(() => void poll(), 500);
    return () => { active = false; window.clearInterval(timer); };
  }, [taskVisionSource]);

  const poseVisible = backendReachable && connected && !stale && meshesLoaded && !loadError;
  const isMock = driver === 'mock';
  const liveUnlocked = !isMock && Boolean(systemInfo?.physical_motion_enabled && !systemInfo?.read_only);
  const modeSummary = isMock ? 'Simulation' : liveUnlocked ? 'Live Hardware' : 'Read-Only Telemetry';
  const dofCount = description?.joints?.length ?? 6;
  const robotLabel = description?.robot_name
    ? description.robot_name.toLowerCase().startsWith('fairino5')
      ? 'FAIRINO FR5'
      : description.robot_name.replace(/_/g, ' ').toUpperCase()
    : 'FAIRINO FR5';

  return (
    <div className="ks-panel flex h-full flex-col p-3 2xl:p-3.5">
      {/* Digital Twin Header */}
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#00C9B7]/35 bg-[#0A2233] text-[#00C9B7] shadow-[0_0_14px_rgba(0,201,183,0.2)]">
            <BoxIcon className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2.5">
              <h2 className="font-brand whitespace-nowrap text-[16px] font-bold tracking-tight text-[#F1F5F9]">
                Digital Twin
              </h2>
              <span className="hidden truncate text-[11px] font-medium text-[#849AAF] 2xl:inline">
                Virtual Robot · {modeSummary} · URDF/FK
              </span>
            </div>
          </div>

          {ghostJointsDeg && (
            <span className="inline-flex items-center gap-2 rounded-full border border-[#00C9B7]/40 bg-[#00C9B7]/10 px-2.5 py-0.5 text-[11px] font-medium text-[#5EEAD4]">
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-full bg-[#DCE6F0]" />
                Current
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-full bg-[#00C9B7]/70 ring-1 ring-[#3284FF]" />
                Target
              </span>
            </span>
          )}
        </div>

        <div className="relative flex items-center gap-1.5">
          <PillBtn title="Fit Robot" onClick={() => triggerCamera('fit')}>
            <Crosshair className="h-3.5 w-3.5 text-[#00C9B7]" />
            <span>Fit</span>
          </PillBtn>
          <PillBtn title="Reset Camera" onClick={() => triggerCamera('reset')}>
            <RotateCcw className="h-3.5 w-3.5 text-[#A5BACB]" />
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
            <div className="absolute right-0 top-10 z-30 w-64 rounded-xl border border-[#365C78]/80 bg-[#0A1B2B]/98 p-2.5 shadow-2xl">
              <p className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-[#849AAF]">
                Camera Preset
              </p>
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
                    className="rounded-md border border-[#25465D] bg-[#0D2032] py-1 text-[11px] font-semibold text-[#E2E8F0] transition-colors hover:border-[#00C9B7] hover:bg-[#132B40] hover:text-[#5EEAD4]"
                  >
                    {label}
                  </button>
                ))}
              </div>

              <p className="border-t border-[#25465D]/70 px-2 pt-2 text-[10px] font-semibold uppercase tracking-wider text-[#849AAF]">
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
                <label
                  key={pref}
                  className="flex cursor-pointer items-center justify-between rounded-md px-2 py-1 text-xs text-[#E2E8F0] hover:bg-[#132B40]"
                >
                  <span>{label}</span>
                  <input
                    type="checkbox"
                    checked={val}
                    onChange={() => togglePref(pref)}
                    className="h-3.5 w-3.5 accent-[#00C9B7]"
                  />
                </label>
              ))}

              <button
                type="button"
                onClick={clearTrail}
                className="mt-1.5 flex w-full items-center justify-center gap-1.5 rounded-md border border-[#25465D] bg-[#0D2032] py-1.5 text-xs font-semibold text-[#A5BACB] transition-colors hover:border-[#365C78] hover:bg-[#132B40] hover:text-[#F1F5F9]"
              >
                <Trash2 className="h-3 w-3" />
                Clear Trail
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Deep Ocean Spatial 3D Canvas */}
      <div
        className={`relative w-full flex-1 overflow-hidden rounded-xl border border-[#25465D]/70 bg-[#0B1523] shadow-inner ${minHeightClass}`}
      >
        {/* Subtle peripheral atmospheric digital wave motif (purely decorative, non-interactive) */}
        <svg
          aria-hidden="true"
          viewBox="0 0 600 180"
          fill="none"
          preserveAspectRatio="none"
          className="pointer-events-none absolute inset-x-0 top-0 z-[2] h-32 w-full select-none opacity-40"
        >
          <defs>
            <linearGradient id="dt-wave" x1="0" y1="0" x2="600" y2="0" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#3284FF" stopOpacity="0.45" />
              <stop offset="45%" stopColor="#00C9B7" stopOpacity="0.35" />
              <stop offset="100%" stopColor="#0B1523" stopOpacity="0" />
            </linearGradient>
          </defs>
          <path d="M0 110 C120 40, 220 140, 360 72 C450 30, 520 65, 600 45" stroke="url(#dt-wave)" strokeWidth="1.2" />
          <path d="M0 126 C130 56, 230 150, 370 84 C460 44, 530 78, 600 58" stroke="url(#dt-wave)" strokeWidth="0.9" strokeDasharray="3 5" />
          <path d="M0 94 C110 28, 210 128, 350 60 C440 20, 515 54, 600 34" stroke="url(#dt-wave)" strokeWidth="0.8" strokeOpacity="0.55" />
        </svg>

        {/* Subtle atmospheric spotlight + corner radial vignette framing the 3D robot */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-[2] bg-[radial-gradient(circle_at_50%_58%,rgba(0,201,183,0.08)_0%,rgba(50,132,255,0.04)_34%,transparent_58%,rgba(5,12,22,0.52)_100%)]"
        />

        {errorAlert && (
          <div
            role="alert"
            className="pointer-events-auto absolute left-3 right-3 top-3 z-30 flex items-start gap-2.5 rounded-xl border border-red-500/55 bg-[#2A0E16]/95 px-3.5 py-2.5 text-xs font-medium text-red-100 shadow-lg backdrop-blur-sm"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#F87171]" />
            <span className="min-w-0 flex-1 break-words leading-relaxed">{errorAlert.message}</span>
            <button
              type="button"
              onClick={clearErrorAlert}
              aria-label="Dismiss error alert"
              className="rounded-md p-0.5 text-red-300/80 transition-colors hover:bg-red-500/20 hover:text-red-100"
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
                gl.setClearColor('#0B1523');
                gl.domElement.addEventListener('webglcontextlost', (e) => {
                  e.preventDefault();
                  setLoadError('WebGL context lost. Reload page to restore 3D viewport.');
                });
              }}
            >
              <ambientLight intensity={0.48} />
              <hemisphereLight args={['#DCEEFF', '#0A1A2B', 0.78]} />
              <directionalLight position={[3.2, 4.2, 3.0]} intensity={1.35} color="#F8FBFF" />
              <directionalLight position={[-3.5, 2.2, 1.5]} intensity={0.62} color="#3284FF" />
              <directionalLight position={[1.8, 1.4, -3.2]} intensity={0.55} color="#00C9B7" />

              {description && (
                <RobotModel
                  description={description}
                  boundsRef={boundsRef}
                  onLoaded={onLoaded}
                  onLoadError={onLoadError}
                  ghostJointsDeg={ghostJointsDeg}
                />
              )}
              <VisionMarkers snapshot={vision} />
              <SimulatedObjects snapshot={taskVisionSource === 'simulated' ? simulatedVision : null} />
              <CameraControls boundsRef={boundsRef} autoFitSignal={poseVisible} />
            </Canvas>
          </SceneErrorBoundary>
        </div>

        {/* Bottom-left grounded robot identity overlay (derived only from real robot description/driver) */}
        {poseVisible && (
          <div className="pointer-events-none absolute bottom-3 left-3 z-[3] flex items-center gap-2.5 rounded-xl border border-[#365C78]/85 bg-[#071422]/90 px-3 py-2 shadow-lg backdrop-blur-sm">
            <span
              aria-hidden="true"
              className="h-7 w-1 rounded-full bg-gradient-to-b from-[#00C9B7] to-[#3284FF]"
            />
            <div>
              <div className="font-brand text-xs font-bold tracking-tight text-[#F1F5F9]">
                {robotLabel} · Digital Twin
              </div>
              <div className="telekin-data text-[10px] text-[#A5BACB]">
                {modeSummary} · {dofCount} DOF · Cobot
              </div>
            </div>
          </div>
        )}

        {!poseVisible && (
          <div className="absolute inset-0 z-10 flex items-center justify-center bg-[#071320]/88 p-6 backdrop-blur-[1px]">
            <div className="ks-panel w-full max-w-sm p-6 text-center">
              <BoxIcon className="mx-auto mb-3 h-10 w-10 text-[#00C9B7]" />
              <h3 className="font-brand text-sm font-bold text-[#F1F5F9]">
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
              <p className="mt-1.5 text-xs text-[#A5BACB]">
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
                  className="ks-btn-primary mt-4 inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold disabled:opacity-50"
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

import { create } from 'zustand';
import type { VisionSource } from '../types/vision';

export type CameraPreset = 'iso' | 'front' | 'side' | 'top';

interface UiPreferences {
  sidebarCollapsed: boolean;
  showGrid: boolean;
  showWorkbench: boolean;
  showBaseAxes: boolean;
  showFlangeAxes: boolean;
  showTcpMarker: boolean;
  showTrail: boolean;
  trailMaxPoints: 100 | 300 | 600;
  smoothMotion: boolean;
}

const PREFS_KEY = 'fr5_web_ui_prefs_v1';

const DEFAULT_PREFS: UiPreferences = {
  sidebarCollapsed: false,
  showGrid: true,
  showWorkbench: true,
  showBaseAxes: true,
  showFlangeAxes: true,
  showTcpMarker: true,
  showTrail: true,
  trailMaxPoints: 300,
  smoothMotion: true,
};

function loadPrefs(): UiPreferences {
  try {
    const raw = window.localStorage.getItem(PREFS_KEY);
    if (!raw) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw) as Partial<UiPreferences>;
    return {
      ...DEFAULT_PREFS,
      ...parsed,
      trailMaxPoints:
        parsed.trailMaxPoints === 100 || parsed.trailMaxPoints === 300 || parsed.trailMaxPoints === 600
          ? parsed.trailMaxPoints
          : 300,
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

function savePrefs(prefs: UiPreferences): void {
  try {
    window.localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota / privacy mode errors.
  }
}

interface UiState extends UiPreferences {
  cameraCommand: { preset?: CameraPreset; action: 'preset' | 'fit' | 'reset' | 'zoomIn' | 'zoomOut'; nonce: number } | null;
  trailClearNonce: number;
  fullscreenViewport: boolean;
  ghostJointsDeg: number[] | null;
  /** 'simulated' makes the Digital Twin render the Gateway v0.5 simulated registry. Not persisted. */
  taskVisionSource: VisionSource;
  errorAlert: { id: number; message: string } | null;
  renderFps: number;
  trailCount: number;
  setSidebarCollapsed: (collapsed: boolean) => void;
  togglePref: (key: 'showGrid' | 'showWorkbench' | 'showBaseAxes' | 'showFlangeAxes' | 'showTcpMarker' | 'showTrail' | 'smoothMotion') => void;
  setTrailMaxPoints: (n: 100 | 300 | 600) => void;
  triggerCamera: (action: 'preset' | 'fit' | 'reset' | 'zoomIn' | 'zoomOut', preset?: CameraPreset) => void;
  clearTrail: () => void;
  setFullscreenViewport: (full: boolean) => void;
  setGhostJointsDeg: (joints: number[] | null) => void;
  setTaskVisionSource: (source: VisionSource) => void;
  showErrorAlert: (message: string) => void;
  clearErrorAlert: () => void;
  setRenderMetrics: (renderFps: number, trailCount: number) => void;
  resetPreferences: () => void;
}

const initialPrefs = typeof window !== 'undefined' ? loadPrefs() : DEFAULT_PREFS;

export const useUiStore = create<UiState>((set, get) => ({
  ...initialPrefs,
  cameraCommand: null,
  trailClearNonce: 0,
  fullscreenViewport: false,
  ghostJointsDeg: null,
  taskVisionSource: 'real',
  errorAlert: null,
  renderFps: 0,
  trailCount: 0,

  setSidebarCollapsed: (sidebarCollapsed) =>
    set((state) => {
      const next: UiPreferences = {
        sidebarCollapsed,
        showGrid: state.showGrid,
        showWorkbench: state.showWorkbench,
        showBaseAxes: state.showBaseAxes,
        showFlangeAxes: state.showFlangeAxes,
        showTcpMarker: state.showTcpMarker,
        showTrail: state.showTrail,
        trailMaxPoints: state.trailMaxPoints,
        smoothMotion: state.smoothMotion,
      };
      savePrefs(next);
      return { sidebarCollapsed };
    }),

  togglePref: (key) =>
    set((state) => {
      const updated = !state[key];
      const next: UiPreferences = {
        sidebarCollapsed: state.sidebarCollapsed,
        showGrid: state.showGrid,
        showWorkbench: state.showWorkbench,
        showBaseAxes: state.showBaseAxes,
        showFlangeAxes: state.showFlangeAxes,
        showTcpMarker: state.showTcpMarker,
        showTrail: state.showTrail,
        trailMaxPoints: state.trailMaxPoints,
        smoothMotion: state.smoothMotion,
        [key]: updated,
      };
      savePrefs(next);
      return { [key]: updated } as Partial<UiState>;
    }),

  setTrailMaxPoints: (trailMaxPoints) =>
    set((state) => {
      const next: UiPreferences = {
        sidebarCollapsed: state.sidebarCollapsed,
        showGrid: state.showGrid,
        showWorkbench: state.showWorkbench,
        showBaseAxes: state.showBaseAxes,
        showFlangeAxes: state.showFlangeAxes,
        showTcpMarker: state.showTcpMarker,
        showTrail: state.showTrail,
        trailMaxPoints,
        smoothMotion: state.smoothMotion,
      };
      savePrefs(next);
      return { trailMaxPoints };
    }),

  triggerCamera: (action, preset) =>
    set({
      cameraCommand: {
        action,
        preset,
        nonce: (get().cameraCommand?.nonce ?? 0) + 1,
      },
    }),

  clearTrail: () => set((s) => ({ trailClearNonce: s.trailClearNonce + 1 })),
  setFullscreenViewport: (fullscreenViewport) => set({ fullscreenViewport }),
  setGhostJointsDeg: (ghostJointsDeg) => set({ ghostJointsDeg }),
  setTaskVisionSource: (taskVisionSource) => set({ taskVisionSource }),
  showErrorAlert: (message) => {
    const clean = message.trim();
    if (!clean) return;
    set((s) => ({ errorAlert: { id: (s.errorAlert?.id ?? 0) + 1, message: clean } }));
  },
  clearErrorAlert: () => set({ errorAlert: null }),
  setRenderMetrics: (renderFps, trailCount) => set({ renderFps, trailCount }),
  resetPreferences: () => {
    savePrefs(DEFAULT_PREFS);
    set({ ...DEFAULT_PREFS });
  },
}));

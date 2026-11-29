import { useEffect, useRef } from 'react';
import { OrbitControls } from '@react-three/drei';
import { useThree } from '@react-three/fiber';
import * as THREE from 'three';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import { type CameraPreset, useUiStore } from '../stores/uiStore';

const PRESET_DIRS: Record<CameraPreset, [number, number, number]> = {
  iso: [1.15, 0.92, 1.15],
  front: [0, 0.24, 1.75],
  side: [1.75, 0.24, 0],
  top: [0, 1.85, 0.08],
};

// Conservative FR5 envelope mapped from URDF Z-up to Three.js Y-up.
const DEFAULT_TARGET = new THREE.Vector3(-0.25, 0.42, 0.1);
const DEFAULT_RADIUS = 0.85;

export function CameraControls({
  boundsRef,
  autoFitSignal,
}: {
  boundsRef: React.MutableRefObject<THREE.Box3 | null>;
  autoFitSignal: boolean;
}) {
  const controlsRef = useRef<OrbitControlsImpl | null>(null);
  const { camera } = useThree();
  const cameraCommand = useUiStore((s) => s.cameraCommand);
  const lastNonceRef = useRef<number>(0);
  const autoFittedRef = useRef<boolean>(false);

  const fitToBounds = (keepDirection: boolean, preset?: CameraPreset) => {
    const controls = controlsRef.current;
    if (!controls) return;

    const box = boundsRef.current;
    const center = new THREE.Vector3();
    let radius = DEFAULT_RADIUS;

    if (box && !box.isEmpty()) {
      box.getCenter(center);
      const size = new THREE.Vector3();
      box.getSize(size);
      radius = Math.max(0.32, size.length() * 0.5);
    } else {
      center.copy(DEFAULT_TARGET);
    }

    const persp = camera as THREE.PerspectiveCamera;
    const fovRad = ((persp.fov || 45) * Math.PI) / 180;
    const dist = Math.max(0.75, Math.min(5.5, (radius / Math.sin(fovRad * 0.5)) * 1.12));

    const dir = new THREE.Vector3();
    if (!keepDirection && preset) {
      const p = PRESET_DIRS[preset];
      dir.set(p[0], p[1], p[2]).normalize();
    } else {
      dir.subVectors(camera.position, controls.target);
      if (dir.lengthSq() < 1e-6) {
        dir.set(...PRESET_DIRS.iso);
      }
      dir.normalize();
    }

    controls.target.copy(center);
    camera.position.copy(center).addScaledVector(dir, dist);
    camera.lookAt(center);
    controls.update();
  };

  useEffect(() => {
    if (autoFitSignal && !autoFittedRef.current) {
      autoFittedRef.current = true;
      fitToBounds(false, 'iso');
    } else if (!autoFitSignal) {
      autoFittedRef.current = false;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoFitSignal]);

  useEffect(() => {
    if (!cameraCommand || cameraCommand.nonce === lastNonceRef.current) return;
    lastNonceRef.current = cameraCommand.nonce;

    const controls = controlsRef.current;
    if (!controls) return;

    if (cameraCommand.action === 'fit') {
      fitToBounds(true);
    } else if (cameraCommand.action === 'reset') {
      fitToBounds(false, 'iso');
    } else if (cameraCommand.action === 'preset' && cameraCommand.preset) {
      fitToBounds(false, cameraCommand.preset);
    } else if (cameraCommand.action === 'zoomIn' || cameraCommand.action === 'zoomOut') {
      const factor = cameraCommand.action === 'zoomIn' ? 0.82 : 1.22;
      const offset = new THREE.Vector3().subVectors(camera.position, controls.target);
      const nextDist = Math.max(0.45, Math.min(6.0, offset.length() * factor));
      offset.normalize().multiplyScalar(nextDist);
      camera.position.copy(controls.target).add(offset);
      controls.update();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cameraCommand]);

  return (
    <OrbitControls
      ref={controlsRef}
      makeDefault
      enableDamping
      dampingFactor={0.12}
      minDistance={0.4}
      maxDistance={6.5}
      target={[-0.25, 0.42, 0.1]}
    />
  );
}

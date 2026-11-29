import { useEffect, useMemo } from 'react';
import * as THREE from 'three';

export function AxisTriad({ length = 0.22 }: { length?: number }) {
  const { geometry, material } = useMemo(() => {
    const g = new THREE.BufferGeometry();
    const positions = new Float32Array([
      0, 0, 0, length, 0, 0,
      0, 0, 0, 0, length, 0,
      0, 0, 0, 0, 0, length,
    ]);
    const colors = new Float32Array([
      0.86, 0.15, 0.15, 0.86, 0.15, 0.15,
      0.09, 0.64, 0.29, 0.09, 0.64, 0.29,
      0.03, 0.50, 0.76, 0.03, 0.50, 0.76,
    ]);
    g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const m = new THREE.LineBasicMaterial({ vertexColors: true });
    return { geometry: g, material: m };
  }, [length]);

  useEffect(() => {
    return () => {
      geometry.dispose();
      material.dispose();
    };
  }, [geometry, material]);

  return <lineSegments geometry={geometry} material={material} />;
}

export function TcpCrosshair({ radius = 0.024 }: { radius?: number }) {
  const { geometry, material } = useMemo(() => {
    const g = new THREE.BufferGeometry();
    const positions = new Float32Array([
      -radius, 0, 0, radius, 0, 0,
      0, -radius, 0, 0, radius, 0,
      0, 0, -radius, 0, 0, radius,
    ]);
    g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const m = new THREE.LineBasicMaterial({ color: '#0284C7' });
    return { geometry: g, material: m };
  }, [radius]);

  useEffect(() => {
    return () => {
      geometry.dispose();
      material.dispose();
    };
  }, [geometry, material]);

  return <lineSegments geometry={geometry} material={material} />;
}

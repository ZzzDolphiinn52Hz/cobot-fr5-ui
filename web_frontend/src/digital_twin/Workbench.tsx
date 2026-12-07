import { useEffect, useMemo } from 'react';
import * as THREE from 'three';

/**
 * Physical dimensions (millimeters) in the FR5 robot base frame (Z-up, robot base at Z = 0).
 * Provisional XY orientation:
 *   - 800 mm along X (red axis), 646 mm along Y (green axis)
 *   - Mounting plate sits flush with the +Y top edge, whose edge runs along the 800 mm table length.
 *   - Robot base, mounting plate center, and Base XYZ origin all remain at (0, 0, 0).
 */
export const WORKBENCH_SPEC_MM = {
  plate: {
    sizeX: 230,
    sizeY: 230,
    heightZ: 12,
  },
  table: {
    sizeX: 800,
    sizeY: 646,
    heightZ: 755,
    plateMarginRightMm: 100,
    plateMarginTopMm: 0,
  },
} as const;

const MM_TO_M = 0.001;

export const WORKBENCH_FLOOR_Z_M =
  -(WORKBENCH_SPEC_MM.plate.heightZ + WORKBENCH_SPEC_MM.table.heightZ) * MM_TO_M;

export function Workbench() {
  const resources = useMemo(() => {
    const pX = WORKBENCH_SPEC_MM.plate.sizeX * MM_TO_M;
    const pY = WORKBENCH_SPEC_MM.plate.sizeY * MM_TO_M;
    const pZ = WORKBENCH_SPEC_MM.plate.heightZ * MM_TO_M;

    const tX = WORKBENCH_SPEC_MM.table.sizeX * MM_TO_M;
    const tY = WORKBENCH_SPEC_MM.table.sizeY * MM_TO_M;
    const tZ = WORKBENCH_SPEC_MM.table.heightZ * MM_TO_M;

    const marginRightM = WORKBENCH_SPEC_MM.table.plateMarginRightMm * MM_TO_M;
    const marginTopM = WORKBENCH_SPEC_MM.table.plateMarginTopMm * MM_TO_M;

    // Robot base center is at (0, 0, 0). Mounting plate is centered under robot base.
    const platePos: [number, number, number] = [0, 0, -pZ * 0.5];

    // Table +X edge is (pX / 2 + marginRightM); +Y edge is (pY / 2 + marginTopM).
    const tableCenterX = pX * 0.5 + marginRightM - tX * 0.5;
    const tableCenterY = pY * 0.5 + marginTopM - tY * 0.5;
    const tableCenterZ = -pZ - tZ * 0.5;
    const tablePos: [number, number, number] = [tableCenterX, tableCenterY, tableCenterZ];

    const plateGeom = new THREE.BoxGeometry(pX, pY, pZ);
    const plateEdges = new THREE.EdgesGeometry(plateGeom);
    const plateMat = new THREE.MeshStandardMaterial({
      color: '#7CC4FA',
      roughness: 0.36,
      metalness: 0.28,
    });
    const plateEdgeMat = new THREE.LineBasicMaterial({ color: '#38BDF8' });

    const tableGeom = new THREE.BoxGeometry(tX, tY, tZ);
    const tableEdges = new THREE.EdgesGeometry(tableGeom);
    const tableMat = new THREE.MeshStandardMaterial({
      color: '#DCE5F0',
      roughness: 0.72,
      metalness: 0.08,
    });
    const tableEdgeMat = new THREE.LineBasicMaterial({ color: '#47657F' });

    return {
      platePos,
      tablePos,
      plateGeom,
      plateEdges,
      plateMat,
      plateEdgeMat,
      tableGeom,
      tableEdges,
      tableMat,
      tableEdgeMat,
    };
  }, []);

  useEffect(() => {
    return () => {
      resources.plateGeom.dispose();
      resources.plateEdges.dispose();
      resources.plateMat.dispose();
      resources.plateEdgeMat.dispose();
      resources.tableGeom.dispose();
      resources.tableEdges.dispose();
      resources.tableMat.dispose();
      resources.tableEdgeMat.dispose();
    };
  }, [resources]);

  return (
    <group name="workbench-assembly">
      {/* Mounting Plate (230 x 230 x 12 mm, light blue) */}
      <group position={resources.platePos}>
        <mesh geometry={resources.plateGeom} material={resources.plateMat} />
        <lineSegments geometry={resources.plateEdges} material={resources.plateEdgeMat} />
      </group>

      {/* Workbench Box (800 x 646 x 755 mm, white) */}
      <group position={resources.tablePos}>
        <mesh geometry={resources.tableGeom} material={resources.tableMat} />
        <lineSegments geometry={resources.tableEdges} material={resources.tableEdgeMat} />
      </group>
    </group>
  );
}

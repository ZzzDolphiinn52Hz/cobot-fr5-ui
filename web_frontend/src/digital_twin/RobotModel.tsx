import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { STLLoader } from "three/examples/jsm/loaders/STLLoader.js";
import type { RobotDescriptionResponse } from "../types/robot";
import { useRobotStore } from "../stores/robotStore";
import { useUiStore } from "../stores/uiStore";
import { AxisTriad, TcpCrosshair } from "./CoordinateFrames";
import { JointInterpolator } from "./JointInterpolator";
import { applyCreaseNormals } from "./meshNormals";
import {
  computeFlangeTransform,
  computeLinkTransforms,
  computeVisualMatrix,
} from "./RobotKinematics";
import { TCPTrail } from "./TCPTrail";
import { WORKBENCH_FLOOR_Z_M, Workbench } from "./Workbench";

const LINK_COLORS: Record<string, string> = {
  base_link: "#DCE3EB",
  shoulder_link: "#0D9488",
  upperarm_link: "#EFF3F8",
  forearm_link: "#EFF3F8",
  wrist1_link: "#0D9488",
  wrist2_link: "#0F766E",
  wrist3_link: "#CBD5E1",
};

interface LoadedMesh {
  linkName: string;
  geometry: THREE.BufferGeometry;
  material: THREE.MeshStandardMaterial;
}

export function RobotModel({
  description,
  boundsRef,
  onLoaded,
  onLoadError,
  ghostJointsDeg = null,
}: {
  description: RobotDescriptionResponse;
  boundsRef: React.MutableRefObject<THREE.Box3 | null>;
  onLoaded: () => void;
  onLoadError: (msg: string) => void;
  ghostJointsDeg?: number[] | null;
}) {
  const showBaseAxes = useUiStore((s) => s.showBaseAxes);
  const showFlangeAxes = useUiStore((s) => s.showFlangeAxes);
  const showTcpMarker = useUiStore((s) => s.showTcpMarker);
  const showGrid = useUiStore((s) => s.showGrid);
  const smoothMotion = useUiStore((s) => s.smoothMotion);

  const rootGroupRef = useRef<THREE.Group | null>(null);
  const linkGroupRefs = useRef<Record<string, THREE.Group | null>>({});
  const ghostLinkGroupRefs = useRef<Record<string, THREE.Group | null>>({});
  const flangeRef = useRef<THREE.Group | null>(null);
  const tcpRef = useRef<THREE.Group | null>(null);

  const ghostJointsRef = useRef<number[] | null>(ghostJointsDeg);
  ghostJointsRef.current = ghostJointsDeg;

  const interpolatorRef = useRef(new JointInterpolator());
  const lastSampleKeyRef = useRef<string | null>(null);
  const lastControllerFrameRef = useRef<number | null>(null);
  const lastPushedJointsRef = useRef<number[] | null>(null);
  const lastBoundsUpdateRef = useRef<number>(0);
  const fpsFramesRef = useRef<number[]>([]);
  const lastMetricsPushRef = useRef<number>(0);

  const loadedMeshesRef = useRef<LoadedMesh[]>([]);

  useEffect(() => {
    let cancelled = false;
    const loader = new STLLoader();
    const created: LoadedMesh[] = [];
    const ghostMaterial = new THREE.MeshStandardMaterial({
      color: "#06B6D4",
      emissive: "#0891B2",
      emissiveIntensity: 0.22,
      roughness: 0.32,
      metalness: 0.1,
      transparent: true,
      opacity: 0.36,
      depthWrite: false,
    });

    Promise.all(
      description.links.map(
        (asset) =>
          new Promise<LoadedMesh>((resolve, reject) => {
            loader.load(
              asset.mesh_url,
              (geom) => {
                applyCreaseNormals(geom, 42);
                const mat = new THREE.MeshStandardMaterial({
                  color: LINK_COLORS[asset.link_name] ?? "#E2E8F0",
                  roughness:
                    asset.link_name.includes("wrist") ||
                    asset.link_name === "shoulder_link"
                      ? 0.34
                      : 0.42,
                  metalness: 0.16,
                });
                resolve({
                  linkName: asset.link_name,
                  geometry: geom,
                  material: mat,
                });
              },
              undefined,
              (err) =>
                reject(
                  err instanceof Error
                    ? err
                    : new Error(`Failed to load ${asset.mesh_url}`),
                ),
            );
          }),
      ),
    )
      .then((items) => {
        if (cancelled) {
          items.forEach((m) => {
            m.geometry.dispose();
            m.material.dispose();
          });
          ghostMaterial.dispose();
          return;
        }
        loadedMeshesRef.current = items;
        items.forEach((m) => {
          created.push(m);
          const g = linkGroupRefs.current[m.linkName];
          if (g) {
            g.clear();
            const mesh = new THREE.Mesh(m.geometry, m.material);
            mesh.castShadow = false;
            mesh.receiveShadow = false;
            g.add(mesh);
          }
          const gg = ghostLinkGroupRefs.current[m.linkName];
          if (gg) {
            gg.clear();
            const ghostMesh = new THREE.Mesh(m.geometry, ghostMaterial);
            ghostMesh.castShadow = false;
            ghostMesh.receiveShadow = false;
            ghostMesh.renderOrder = 2;
            gg.add(ghostMesh);
          }
        });
        onLoaded();
      })
      .catch((err) => {
        if (!cancelled) {
          onLoadError(
            err instanceof Error
              ? err.message
              : "Failed to load FR5 STL meshes",
          );
        }
      });

    return () => {
      cancelled = true;
      created.forEach((m) => {
        m.geometry.dispose();
        m.material.dispose();
      });
      ghostMaterial.dispose();
      loadedMeshesRef.current = [];
    };
  }, [description, onLoadError, onLoaded]);

  const visualAssetsByLink = useMemo(() => {
    const map: Record<string, (typeof description.links)[number]> = {};
    for (const l of description.links) {
      map[l.link_name] = l;
    }
    return map;
  }, [description]);

  useFrame(() => {
    const nowSec = performance.now() * 0.001;
    const robotState = useRobotStore.getState();
    const status = robotState.status;
    const interpolator = interpolatorRef.current;

    const valid =
      status.connected &&
      !status.stale &&
      Array.isArray(status.joints_deg) &&
      status.joints_deg.length === 6 &&
      status.joints_deg.every(Number.isFinite);

    if (!valid) {
      interpolator.reset();
      lastSampleKeyRef.current = null;
      lastControllerFrameRef.current = null;
      lastPushedJointsRef.current = null;
      if (rootGroupRef.current) {
        for (const name of Object.keys(linkGroupRefs.current)) {
          const g = linkGroupRefs.current[name];
          if (g) g.visible = false;
        }
      }
      for (const name of Object.keys(ghostLinkGroupRefs.current)) {
        const gg = ghostLinkGroupRefs.current[name];
        if (gg) gg.visible = false;
      }
      if (flangeRef.current) flangeRef.current.visible = false;
      if (tcpRef.current) tcpRef.current.visible = false;
      return;
    }

    const joints = status.joints_deg!;
    const hasControllerFrame =
      typeof status.controller_frame === "number" &&
      Number.isFinite(status.controller_frame);
    const prevJoints = lastPushedJointsRef.current;
    const jointsMoved =
      prevJoints === null ||
      joints.some((val, i) => Math.abs(val - prevJoints[i]) > 1e-4);

    let shouldPush = false;
    if (hasControllerFrame) {
      if (status.controller_frame !== lastControllerFrameRef.current) {
        lastControllerFrameRef.current = status.controller_frame!;
        shouldPush = true;
      } else if (jointsMoved) {
        // Fallback if an XML-RPC read observed movement while controller_frame was static.
        shouldPush = true;
      }
    } else {
      const key = `${status.sequence}:${status.host_received_at_utc}`;
      if (key !== lastSampleKeyRef.current) {
        lastSampleKeyRef.current = key;
        shouldPush = true;
      }
    }

    if (shouldPush) {
      const receiptSec =
        robotState.lastSampleReceivedMonoMs !== null
          ? Math.min(nowSec, robotState.lastSampleReceivedMonoMs * 0.001)
          : nowSec;
      interpolator.pushSample(joints, receiptSec, true, false);
      lastPushedJointsRef.current = joints.slice();
    }

    const qVis = interpolator.sample(nowSec, smoothMotion) ?? joints;
    const linkMats = computeLinkTransforms(description, qVis);

    for (const asset of description.links) {
      const grp = linkGroupRefs.current[asset.link_name];
      if (!grp) continue;
      grp.visible = true;
      grp.matrixAutoUpdate = false;
      grp.matrix.copy(computeVisualMatrix(linkMats[asset.link_name], asset));
      grp.matrixWorldNeedsUpdate = true;
    }

    // Translucent next-pose preview (ghost) when target joints differ from live pose.
    const ghostQ = ghostJointsRef.current;
    const showGhost =
      Array.isArray(ghostQ) &&
      ghostQ.length === 6 &&
      ghostQ.every(Number.isFinite) &&
      ghostQ.some((val, i) => Math.abs(val - qVis[i]) > 0.05);

    if (showGhost && ghostQ) {
      const ghostMats = computeLinkTransforms(description, ghostQ);
      for (const asset of description.links) {
        const grp = ghostLinkGroupRefs.current[asset.link_name];
        if (!grp) continue;
        grp.visible = true;
        grp.matrixAutoUpdate = false;
        grp.matrix.copy(computeVisualMatrix(ghostMats[asset.link_name], asset));
        grp.matrixWorldNeedsUpdate = true;
      }
    } else {
      for (const asset of description.links) {
        const grp = ghostLinkGroupRefs.current[asset.link_name];
        if (grp) grp.visible = false;
      }
    }

    if (flangeRef.current) {
      flangeRef.current.visible = showFlangeAxes;
      if (showFlangeAxes) {
        flangeRef.current.matrixAutoUpdate = false;
        flangeRef.current.matrix.copy(
          computeFlangeTransform(description, qVis),
        );
        flangeRef.current.matrixWorldNeedsUpdate = true;
      }
    }

    if (tcpRef.current) {
      const hasTcp =
        showTcpMarker &&
        Array.isArray(status.tcp_mm_deg) &&
        status.tcp_mm_deg.length >= 3 &&
        (status.workobject_id === null || status.workobject_id === 0);
      tcpRef.current.visible = hasTcp;
      if (hasTcp && status.tcp_mm_deg) {
        tcpRef.current.position.set(
          status.tcp_mm_deg[0] * 0.001,
          status.tcp_mm_deg[1] * 0.001,
          status.tcp_mm_deg[2] * 0.001,
        );
      }
    }

    if (
      rootGroupRef.current &&
      (boundsRef.current === null ||
        nowSec - lastBoundsUpdateRef.current >= 0.5)
    ) {
      lastBoundsUpdateRef.current = nowSec;
      rootGroupRef.current.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(rootGroupRef.current);
      if (!box.isEmpty()) {
        boundsRef.current = box;
      }
    }

    // Measure actual requestAnimationFrame render FPS without re-rendering React on every frame.
    fpsFramesRef.current.push(nowSec);
    if (fpsFramesRef.current.length > 60) {
      fpsFramesRef.current.shift();
    }
    if (
      nowSec - lastMetricsPushRef.current >= 0.75 &&
      fpsFramesRef.current.length >= 2
    ) {
      lastMetricsPushRef.current = nowSec;
      const span =
        fpsFramesRef.current[fpsFramesRef.current.length - 1] -
        fpsFramesRef.current[0];
      const fps =
        span > 0
          ? Math.round(((fpsFramesRef.current.length - 1) / span) * 10) / 10
          : 0;
      useUiStore
        .getState()
        .setRenderMetrics(fps, useUiStore.getState().trailCount);
    }
  });

  return (
    <group rotation={[-Math.PI / 2, 0, 0]}>
      {showGrid && (
        <gridHelper
          args={[2.4, 24, "#94A3B8", "#CBD5E1"]}
          position={[0, 0, showWorkbench ? WORKBENCH_FLOOR_Z_M : 0]}
          rotation={[Math.PI / 2, 0, 0]}
        />
      )}
      {showWorkbench && <Workbench />}
      <group ref={workbenchGroupRef}>{showWorkbench && <Workbench />}</group>
      {showBaseAxes && <AxisTriad length={0.22} />}

      <group ref={rootGroupRef}>
        {Object.keys(visualAssetsByLink).map((linkName) => (
          <group
            key={linkName}
            ref={(el) => {
              linkGroupRefs.current[linkName] = el;
            }}
            visible={false}
          />
        ))}
      </group>

      <group>
        {Object.keys(visualAssetsByLink).map((linkName) => (
          <group
            key={`ghost-${linkName}`}
            ref={(el) => {
              ghostLinkGroupRefs.current[linkName] = el;
            }}
            visible={false}
          />
        ))}
      </group>

      <group ref={flangeRef} visible={false}>
        <AxisTriad length={0.11} />
      </group>

      <group ref={tcpRef} visible={false}>
        <TcpCrosshair radius={0.024} />
      </group>

      <TCPTrail />
    </group>
  );
}

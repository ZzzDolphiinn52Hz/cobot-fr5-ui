import * as THREE from 'three';

/**
 * Computes crease-aware smooth vertex normals for unindexed STL BufferGeometry
 * without modifying vertex coordinates or mesh dimensions.
 */
export function applyCreaseNormals(geometry: THREE.BufferGeometry, creaseDeg = 42): THREE.BufferGeometry {
  const posAttr = geometry.getAttribute('position');
  if (!posAttr) return geometry;

  const pos = posAttr.array as Float32Array;
  const vertCount = posAttr.count;
  const triCount = Math.floor(vertCount / 3);

  const faceNormals = new Float32Array(triCount * 3);
  const accum = new Map<string, [number, number, number]>();

  const keyOf = (idx: number): string =>
    `${Math.round(pos[idx * 3] * 1e5)}_${Math.round(pos[idx * 3 + 1] * 1e5)}_${Math.round(pos[idx * 3 + 2] * 1e5)}`;

  for (let t = 0; t < triCount; t += 1) {
    const i0 = t * 3;
    const i1 = i0 + 1;
    const i2 = i0 + 2;

    const ax = pos[i1 * 3] - pos[i0 * 3];
    const ay = pos[i1 * 3 + 1] - pos[i0 * 3 + 1];
    const az = pos[i1 * 3 + 2] - pos[i0 * 3 + 2];

    const bx = pos[i2 * 3] - pos[i0 * 3];
    const by = pos[i2 * 3 + 1] - pos[i0 * 3 + 1];
    const bz = pos[i2 * 3 + 2] - pos[i0 * 3 + 2];

    let nx = ay * bz - az * by;
    let ny = az * bx - ax * bz;
    let nz = ax * by - ay * bx;
    const len = Math.hypot(nx, ny, nz);
    if (len > 1e-12) {
      nx /= len;
      ny /= len;
      nz /= len;
    } else {
      nx = 0;
      ny = 0;
      nz = 1;
    }

    faceNormals[t * 3] = nx;
    faceNormals[t * 3 + 1] = ny;
    faceNormals[t * 3 + 2] = nz;

    for (const kIdx of [i0, i1, i2]) {
      const k = keyOf(kIdx);
      const cur = accum.get(k);
      if (cur) {
        cur[0] += nx;
        cur[1] += ny;
        cur[2] += nz;
      } else {
        accum.set(k, [nx, ny, nz]);
      }
    }
  }

  const cosThresh = Math.cos((creaseDeg * Math.PI) / 180);
  const outNormals = new Float32Array(vertCount * 3);

  for (let t = 0; t < triCount; t += 1) {
    const fnx = faceNormals[t * 3];
    const fny = faceNormals[t * 3 + 1];
    const fnz = faceNormals[t * 3 + 2];

    for (let c = 0; c < 3; c += 1) {
      const vIdx = t * 3 + c;
      const sum = accum.get(keyOf(vIdx));
      if (!sum) {
        outNormals[vIdx * 3] = fnx;
        outNormals[vIdx * 3 + 1] = fny;
        outNormals[vIdx * 3 + 2] = fnz;
        continue;
      }
      const sl = Math.hypot(sum[0], sum[1], sum[2]);
      if (sl <= 1e-12) {
        outNormals[vIdx * 3] = fnx;
        outNormals[vIdx * 3 + 1] = fny;
        outNormals[vIdx * 3 + 2] = fnz;
        continue;
      }
      const vx = sum[0] / sl;
      const vy = sum[1] / sl;
      const vz = sum[2] / sl;
      const dot = vx * fnx + vy * fny + vz * fnz;
      if (dot >= cosThresh) {
        outNormals[vIdx * 3] = vx;
        outNormals[vIdx * 3 + 1] = vy;
        outNormals[vIdx * 3 + 2] = vz;
      } else {
        outNormals[vIdx * 3] = fnx;
        outNormals[vIdx * 3 + 1] = fny;
        outNormals[vIdx * 3 + 2] = fnz;
      }
    }
  }

  geometry.setAttribute('normal', new THREE.BufferAttribute(outNormals, 3));
  return geometry;
}

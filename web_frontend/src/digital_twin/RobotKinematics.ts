import * as THREE from 'three';
import type { LinkVisualAsset, RobotDescriptionResponse } from '../types/robot';

export const FLANGE_OFFSET_Z_M = 0.099;

const DEG_TO_RAD = Math.PI / 180;

/**
 * URDF origin transform: T = Rz(yaw) * Ry(pitch) * Rx(roll) with translation xyz.
 * Matches frontend/fr5_kinematics.py `origin()` exactly.
 */
export function originMatrix(
  xyz: readonly [number, number, number],
  rpy: readonly [number, number, number],
): THREE.Matrix4 {
  const rx = new THREE.Matrix4().makeRotationX(rpy[0]);
  const ry = new THREE.Matrix4().makeRotationY(rpy[1]);
  const rz = new THREE.Matrix4().makeRotationZ(rpy[2]);
  const mat = new THREE.Matrix4().multiplyMatrices(rz, ry).multiply(rx);
  mat.setPosition(xyz[0], xyz[1], xyz[2]);
  return mat;
}

export function axisRotationMatrix(
  axis: readonly [number, number, number],
  angleRad: number,
): THREE.Matrix4 {
  const vec = new THREE.Vector3(axis[0], axis[1], axis[2]);
  const len = vec.length();
  if (!Number.isFinite(len) || len === 0) {
    throw new Error('Invalid joint rotation axis');
  }
  vec.divideScalar(len);
  return new THREE.Matrix4().makeRotationAxis(vec, angleRad);
}

export function computeLinkTransforms(
  description: RobotDescriptionResponse,
  jointsDeg: readonly number[],
): Record<string, THREE.Matrix4> {
  if (!Array.isArray(jointsDeg) || jointsDeg.length !== 6 || !jointsDeg.every(Number.isFinite)) {
    throw new Error('Expected six finite joint angles');
  }
  if (description.joints.length !== 6) {
    throw new Error('Expected 6-DOF robot description');
  }

  const order = description.joint_order?.length === 6 ? description.joint_order : [0, 1, 2, 3, 4, 5];
  const result: Record<string, THREE.Matrix4> = {
    base_link: new THREE.Matrix4().identity(),
  };

  for (let i = 0; i < 6; i += 1) {
    const joint = description.joints[i];
    const parentMat = result[joint.parent_link];
    if (!parentMat) {
      throw new Error(`Missing parent transform for ${joint.parent_link}`);
    }
    const angleRad = jointsDeg[order[i]] * DEG_TO_RAD;
    const orig = originMatrix(joint.origin_xyz, joint.origin_rpy);
    const rot = axisRotationMatrix(joint.axis, angleRad);
    result[joint.child_link] = new THREE.Matrix4().multiplyMatrices(parentMat, orig).multiply(rot);
  }

  return result;
}

export function computeFlangeTransform(
  description: RobotDescriptionResponse,
  jointsDeg: readonly number[],
  flangeOffsetZ = description.flange_offset_z_m ?? FLANGE_OFFSET_Z_M,
): THREE.Matrix4 {
  const links = computeLinkTransforms(description, jointsDeg);
  const tipName = description.joints[description.joints.length - 1].child_link;
  const tip = links[tipName];
  const offset = new THREE.Matrix4().makeTranslation(0, 0, flangeOffsetZ);
  return new THREE.Matrix4().multiplyMatrices(tip, offset);
}

export function computeVisualMatrix(
  linkTransform: THREE.Matrix4,
  asset: LinkVisualAsset,
): THREE.Matrix4 {
  const visOrig = originMatrix(asset.origin_xyz, asset.origin_rpy);
  const scaleMat = new THREE.Matrix4().makeScale(asset.scale[0], asset.scale[1], asset.scale[2]);
  return new THREE.Matrix4().multiplyMatrices(linkTransform, visOrig).multiply(scaleMat);
}

import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  FLANGE_OFFSET_Z_M,
  computeFlangeTransform,
  computeLinkTransforms,
  originMatrix,
} from '../digital_twin/RobotKinematics';
import type { RobotDescriptionResponse } from '../types/robot';

// Exact URDF description returned by GET /api/v1/robot/description for fairino5_v6.urdf.
const FR5_DESCRIPTION: RobotDescriptionResponse = {
  request_id: 'fixture-urdf',
  robot_name: 'fairino5_v6_robot',
  urdf_url: '/assets/fairino_description/urdf/fairino5_v6.urdf',
  coordinate_frame: 'urdf_z_up_meters',
  joint_order: [0, 1, 2, 3, 4, 5],
  joint_names: ['j1', 'j2', 'j3', 'j4', 'j5', 'j6'],
  units: { joints: 'deg', cartesian_position: 'm' },
  flange_offset_z_m: FLANGE_OFFSET_Z_M,
  euler_convention_verified: false,
  joints: [
    { name: 'j1', parent_link: 'base_link', child_link: 'shoulder_link', axis: [0, 0, 1], origin_xyz: [0, 0, 0], origin_rpy: [0, 0, 0], limit_lower_deg: -175, limit_upper_deg: 175 },
    { name: 'j2', parent_link: 'shoulder_link', child_link: 'upperarm_link', axis: [0, 0, 1], origin_xyz: [0, 0, 0.152], origin_rpy: [1.5708, 0, 0], limit_lower_deg: -265, limit_upper_deg: 85 },
    { name: 'j3', parent_link: 'upperarm_link', child_link: 'forearm_link', axis: [0, 0, 1], origin_xyz: [-0.425, 0, 0], origin_rpy: [0, 0, 0], limit_lower_deg: -162, limit_upper_deg: 162 },
    { name: 'j4', parent_link: 'forearm_link', child_link: 'wrist1_link', axis: [0, 0, 1], origin_xyz: [-0.39501, 0, 0], origin_rpy: [0, 0, 0], limit_lower_deg: -265, limit_upper_deg: 85 },
    { name: 'j5', parent_link: 'wrist1_link', child_link: 'wrist2_link', axis: [0, 0, 1], origin_xyz: [0, 0, 0.1021], origin_rpy: [1.5708, 0, 0], limit_lower_deg: -175, limit_upper_deg: 175 },
    { name: 'j6', parent_link: 'wrist2_link', child_link: 'wrist3_link', axis: [0, 0, 1], origin_xyz: [0, 0, 0.102], origin_rpy: [-1.5708, 0, 0], limit_lower_deg: -175, limit_upper_deg: 175 },
  ],
  links: [],
};

describe('RobotKinematics URDF parity with Python fr5_kinematics.py', () => {
  it('computes zero-pose flange position matching Python [-0.82001, -0.2011, 0.050]', () => {
    const flange = computeFlangeTransform(FR5_DESCRIPTION, [0, 0, 0, 0, 0, 0]);
    const pos = new THREE.Vector3().setFromMatrixPosition(flange);

    expect(FLANGE_OFFSET_Z_M).toBeCloseTo(0.099, 6);
    expect(pos.x).toBeCloseTo(-0.82001, 4);
    expect(pos.y).toBeCloseTo(-0.2011, 4);
    expect(pos.z).toBeCloseTo(0.05, 4);
  });

  it('produces all 7 URDF link transforms cleanly for live non-zero joints', () => {
    const links = computeLinkTransforms(FR5_DESCRIPTION, [10, -85, -90, -60, 90, -45]);
    expect(Object.keys(links)).toEqual([
      'base_link',
      'shoulder_link',
      'upperarm_link',
      'forearm_link',
      'wrist1_link',
      'wrist2_link',
      'wrist3_link',
    ]);
    for (const mat of Object.values(links)) {
      expect(mat.determinant()).toBeCloseTo(1, 5);
    }
  });

  it('applies RPY in intrinsic/extrinsic ZYX URDF order', () => {
    const m = originMatrix([0.1, -0.2, 0.3], [0, 0, Math.PI / 2]);
    const pos = new THREE.Vector3().setFromMatrixPosition(m);
    expect(pos.x).toBeCloseTo(0.1, 6);
    expect(pos.y).toBeCloseTo(-0.2, 6);
    expect(pos.z).toBeCloseTo(0.3, 6);
  });
});

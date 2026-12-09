import math
import os
import tempfile
import threading
import time
import unittest
from pathlib import Path
import xml.etree.ElementTree as ET

import numpy as np

from backend.config import ROOT
from backend.robot_service import RobotService
from drivers.fairino_sdk_driver import FairinoSDKDriver
from drivers.mock_driver import MockDriver
from backend.fr5_kinematics import (
    FLANGE_OFFSET_Z_M,
    FR5Model,
    JointInterpolator,
    JointMapping,
    TrailBuffer,
    compare_fk_vs_sdk_pose,
    compute_crease_normals,
    euler_rpy_to_matrix,
    matrix_to_euler_extrinsic_xyz,
)


REAL_URDF = ROOT / 'assets/fairino_description/urdf/fairino5_v6.urdf'


class CNDEPacket:
    def __init__(self):
        self.program_state = 1
        self.robot_state = 1
        self.robot_mode = 1
        self.rbtEnableState = 0
        self.motion_done = 1
        self.main_code = 0
        self.sub_code = 0
        self.tool = 0
        self.user = 0
        self.EmergencyStop = 0
        self.collisionState = 0
        self.safety_stop0_state = 0
        self.safety_stop1_state = 0
        self.year = 2026
        self.jt_cur_pos = [0.0, -30.0, 60.0, 0.0, 45.0, 0.0]
        self.tl_cur_pos = [-400.0, -201.1, 350.0, 90.0, 0.0, 0.0]
        self.flange_cur_pos = [-400.0, -201.1, 350.0, 90.0, 0.0, 0.0]
        self.toolCoord = [0.0] * 6
        self.wobjCoord = [0.0] * 6


class InstrumentedCNDESDK:
    """Fake SDK verifying zero concurrent calls, zero write calls, and cached CNDE reads."""

    def __init__(self):
        self._guard = threading.Lock()
        self.concurrent_calls = 0
        self.rpc_calls = 0
        self.cnde_calls = 0
        self.write_calls = []
        self._com_err_flag = [0]
        self.packet = CNDEPacket()

    def _enter(self):
        if not self._guard.acquire(blocking=False):
            self.concurrent_calls += 1
            raise AssertionError('Concurrent SDK access detected')

    def _exit(self):
        self._guard.release()

    def GetSDKVersion(self):
        self._enter()
        try:
            return 0, ['SDK:fake-2.3.2', 'Robot:fake-4.0.2']
        finally:
            self._exit()

    def GetActualJointPosDegree(self, flag=1):
        self._enter()
        try:
            self.rpc_calls += 1
            return 0, list(self.packet.jt_cur_pos)
        finally:
            self._exit()

    def GetActualTCPPose(self, flag=1):
        self._enter()
        try:
            self.rpc_calls += 1
            return 0, list(self.packet.tl_cur_pos)
        finally:
            self._exit()

    def GetRobotRealTimeState(self):
        self._enter()
        try:
            self.cnde_calls += 1
            return 0, self.packet
        finally:
            self._exit()

    def MoveJ(self, *_):
        self.write_calls.append('MoveJ')

    def MoveL(self, *_):
        self.write_calls.append('MoveL')

    def RobotEnable(self, *_):
        self.write_calls.append('RobotEnable')

    def StopMove(self, *_):
        self.write_calls.append('StopMove')

    def SetSpeed(self, *_):
        self.write_calls.append('SetSpeed')

    def MoveGripper(self, *_):
        self.write_calls.append('MoveGripper')

    def CloseRPC(self):
        return 0


class RealFR5KinematicsTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.model = FR5Model(REAL_URDF)

    def test_zero_pose_and_all_six_joints_analytical(self):
        # Analytical zero pose from fairino5_v6.urdf:
        # x = -(0.425 + 0.39501) = -0.82001 m
        # y = -(0.1021 + 0.099) = -0.2011 m
        # z = 0.152 - 0.102 = 0.050 m
        t_zero = self.model.flange_transform([0, 0, 0, 0, 0, 0])
        np.testing.assert_allclose(t_zero[:3, 3], [-0.82001, -0.2011, 0.050], atol=1e-4)

        # J1 +90 deg rotates (-0.82001, -0.2011, 0.050) around Z by +90 deg -> (+0.2011, -0.82001, 0.050)
        t_j1 = self.model.flange_transform([90, 0, 0, 0, 0, 0])
        np.testing.assert_allclose(t_j1[:3, 3], [0.2011, -0.82001, 0.050], atol=1e-4)

        # J2 +90 deg moves arm in X-Z plane while keeping y = -0.2011
        t_j2 = self.model.flange_transform([0, 90, 0, 0, 0, 0])
        np.testing.assert_allclose(t_j2[:3, 3][1], -0.2011, atol=1e-4)
        self.assertGreater(abs(t_j2[:3, 3][2] - t_zero[:3, 3][2]), 0.5)

        # J3 +90 deg bends forearm relative to upperarm
        t_j3 = self.model.flange_transform([0, 0, 90, 0, 0, 0])
        self.assertGreater(np.linalg.norm(t_j3[:3, 3] - t_zero[:3, 3]), 0.4)

        # J4 +90 deg rotates wrist1/wrist2/wrist3 around wrist axis (-Y_base)
        t_j4 = self.model.flange_transform([0, 0, 0, 90, 0, 0])
        np.testing.assert_allclose(t_j4[:3, 3][1], -0.2011, atol=1e-4)
        self.assertGreater(np.linalg.norm(t_j4[:3, :3] - t_zero[:3, :3]), 0.5)

        # J5 +90 deg rotates wrist2/wrist3 around -Z_base (changes flange X/Y)
        t_j5 = self.model.flange_transform([0, 0, 0, 0, 90, 0])
        self.assertGreater(np.linalg.norm(t_j5[:3, 3][:2] - t_zero[:3, 3][:2]), 0.05)

        # J6 +90 deg spins flange around its Z axis without translating flange point
        t_j6 = self.model.flange_transform([0, 0, 0, 0, 0, 90])
        np.testing.assert_allclose(t_j6[:3, 3], t_zero[:3, 3], atol=1e-6)
        self.assertGreater(np.linalg.norm(t_j6[:3, :3] - t_zero[:3, :3]), 1.0)

    def test_joint_mapping_and_validation(self):
        mapping = JointMapping(order=(0, 1, 2, 3, 4, 5), signs=(1, -1, 1, 1, 1, 1), offsets_deg=(0, 10, 0, 0, 0, 0))
        mapped_model = FR5Model(REAL_URDF, joint_mapping=mapping)
        np.testing.assert_allclose(
            mapped_model.flange_transform([0, 10, 0, 0, 0, 0]),
            self.model.flange_transform([0, 0, 0, 0, 0, 0]),
            atol=1e-9,
        )
        with self.assertRaises(ValueError):
            JointMapping(order=(0, 0, 2, 3, 4, 5))
        with self.assertRaises(ValueError):
            JointMapping(signs=(1, 2, 1, 1, 1, 1))

    def test_transformed_bounds_and_missing_assets(self):
        aabbs = [(name, vis_orig, (np.array([-0.05, -0.05, -0.05]), np.array([0.05, 0.05, 0.05])))
                 for name, _p, vis_orig, _s in self.model.visuals]
        bmin, bmax = self.model.transformed_bounds([0] * 6, aabbs)
        self.assertLess(bmin[0], -0.8)
        self.assertGreater(bmax[2], 0.15)

        with tempfile.TemporaryDirectory() as tmp:
            pkg = Path(tmp)
            (pkg / 'urdf').mkdir()
            (pkg / 'meshes').mkdir()
            root = ET.Element('robot', name='fairino5_v6_robot')
            names = ['base_link'] + [f'link{i}' for i in range(1, 7)]
            for name in names:
                l = ET.SubElement(root, 'link', name=name)
                v = ET.SubElement(l, 'visual')
                g = ET.SubElement(v, 'geometry')
                ET.SubElement(g, 'mesh', filename='package://fairino_description/meshes/missing.STL')
            for i in range(1, 7):
                j = ET.SubElement(root, 'joint', name=f'j{i}', type='revolute')
                ET.SubElement(j, 'parent', link=names[i - 1])
                ET.SubElement(j, 'child', link=names[i])
            urdf_path = pkg / 'urdf/broken.urdf'
            ET.ElementTree(root).write(urdf_path)
            with self.assertRaises(FileNotFoundError):
                FR5Model(urdf_path)

    def test_offline_fk_vs_sdk_comparison(self):
        q = [0.0, -30.0, 60.0, 0.0, 45.0, 0.0]
        t_flange = self.model.flange_transform(q, flange_offset_z_m=FLANGE_OFFSET_Z_M)
        xyz_mm = (t_flange[:3, 3] * 1000.0).tolist()
        rpy_deg = list(matrix_to_euler_extrinsic_xyz(t_flange[:3, :3]))
        R_rt = euler_rpy_to_matrix(*rpy_deg, convention='extrinsic_xyz')
        np.testing.assert_allclose(R_rt, t_flange[:3, :3], atol=1e-9)

        matched = compare_fk_vs_sdk_pose(
            self.model, q, xyz_mm + rpy_deg, tool_id=0, workobject_id=0, driver='fairino', controller_ip='192.0.2.1'
        )
        self.assertTrue(matched['comparable'])
        self.assertFalse(matched['mismatch_flagged'])
        self.assertLess(matched['translation_residual_mm'], 0.01)
        self.assertLess(matched['rotation_residual_deg'], 0.01)

        shifted = compare_fk_vs_sdk_pose(
            self.model, q, [xyz_mm[0] + 15.0, xyz_mm[1], xyz_mm[2], *rpy_deg], tool_id=0, workobject_id=0
        )
        self.assertTrue(shifted['comparable'])
        self.assertTrue(shifted['mismatch_flagged'])
        self.assertAlmostEqual(shifted['translation_residual_mm'], 15.0, places=2)

        bad_frame = compare_fk_vs_sdk_pose(self.model, q, xyz_mm + rpy_deg, tool_id=2, workobject_id=0)
        self.assertFalse(bad_frame['comparable'])
        self.assertTrue(bad_frame['mismatch_flagged'])

        no_tcp = compare_fk_vs_sdk_pose(self.model, q, None)
        self.assertFalse(no_tcp['comparable'])


class InterpolationAndTrailTests(unittest.TestCase):
    def test_interpolator_endpoints_no_extrapolation_and_discontinuity(self):
        interp = JointInterpolator(max_jump_deg=45.0, max_interval_sec=0.5, min_interval_sec=0.02)
        self.assertTrue(interp.push_sample([0, 0, 0, 0, 0, 0], 10.0, connected=True, stale=False))
        np.testing.assert_allclose(interp.sample(10.05), [0, 0, 0, 0, 0, 0])

        self.assertTrue(interp.push_sample([10, 20, -10, 0, 0, 0], 10.1, connected=True, stale=False))
        np.testing.assert_allclose(interp.sample(10.1), [0, 0, 0, 0, 0, 0])
        np.testing.assert_allclose(interp.sample(10.15), [5, 10, -5, 0, 0, 0])
        np.testing.assert_allclose(interp.sample(10.2), [10, 20, -10, 0, 0, 0])
        # No extrapolation past sample_time + dt
        np.testing.assert_allclose(interp.sample(12.0), [10, 20, -10, 0, 0, 0])

        # Discontinuity (> 45 deg jump) snaps directly instead of interpolating
        self.assertTrue(interp.push_sample([100, 20, -10, 0, 0, 0], 10.3, connected=True, stale=False))
        self.assertEqual(interp.discontinuity_count, 1)
        np.testing.assert_allclose(interp.sample(10.31), [100, 20, -10, 0, 0, 0])

        # Stale / disconnect resets buffer
        self.assertFalse(interp.push_sample([100, 20, -10, 0, 0, 0], 10.4, connected=True, stale=True))
        self.assertIsNone(interp.sample(10.41))

    def test_trail_bounded_and_disconnect_breaks(self):
        trail = TrailBuffer(max_segments=300, max_step_m=0.25)
        for i in range(400):
            trail.push_point([i * 0.002, 0.0, 0.5], context=('mock', None, None, 'FK Flange'))
        self.assertEqual(len(trail), 300)

        # Disconnect / break_stroke should not bridge to next point
        before = len(trail)
        trail.break_stroke()
        trail.push_point([0.9, 0.0, 0.5], context=('mock', None, None, 'FK Flange'))
        self.assertEqual(len(trail), before)

        # Context tool_id change must not connect previous segment to new point
        trail.push_point([0.92, 0.0, 0.5], context=('fairino', 1, 0, 'SDK TCP (mm→m)'))
        verts, colors = trail.segment_vertices_and_colors()
        self.assertEqual(verts.shape[1], 3)
        self.assertEqual(colors.shape, (len(verts), 4))
        if len(colors) >= 4:
            self.assertLess(colors[0, 3], colors[-1, 3])

        # Duplicate / jitter points below min_step_m are filtered out
        count_before = len(trail)
        trail.push_point([0.9202, 0.0, 0.5], context=('fairino', 1, 0, 'SDK TCP (mm→m)'))
        self.assertEqual(len(trail), count_before)

        # Dynamic trail length resize preserves recent segments up to new max
        trail.set_max_segments(50)
        self.assertLessEqual(len(trail), 50)

    def test_crease_normals_preserve_geometry(self):
        verts = np.array([[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]], dtype=float)
        faces = np.array([[0, 1, 2], [0, 1, 3]], dtype=np.int64)
        cv, cf, cn = compute_crease_normals(verts, faces, crease_deg=42.0)
        self.assertEqual(cf.shape, (2, 3))
        self.assertEqual(cn.shape, (6, 3))
        self.assertTrue(np.isfinite(cn).all())


class FastTelemetryAndConcurrencyTests(unittest.TestCase):
    def test_cnde_fast_read_avoids_rpc_and_blocks_writes_and_concurrency(self):
        sdk = InstrumentedCNDESDK()
        driver = FairinoSDKDriver('192.0.2.1')
        driver.robot = sdk
        service = RobotService(driver)

        # Fast poll uses CNDE cache without XML-RPC calls
        fast_status = service.get_status(fast=True)
        self.assertEqual(fast_status['telemetry_source'], 'cnde_cache')
        self.assertEqual(sdk.cnde_calls, 1)
        self.assertEqual(sdk.rpc_calls, 0)
        self.assertEqual(fast_status['controller_freshness'], 'unknown')
        self.assertEqual(fast_status['end_to_end_latency'], 'unknown')

        # Slow/full poll exercises RPC verification
        slow_status = service.get_status(fast=False)
        self.assertEqual(slow_status['telemetry_source'], 'xmlrpc')
        self.assertEqual(sdk.rpc_calls, 2)

        # Concurrent RobotService readers are serialized and never overlap SDK calls
        errors = []

        def worker():
            try:
                for _ in range(15):
                    service.get_status(fast=True)
            except Exception as exc:
                errors.append(exc)

        threads = [threading.Thread(target=worker) for _ in range(4)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        self.assertEqual(errors, [])
        self.assertEqual(sdk.concurrent_calls, 0)
        self.assertEqual(sdk.write_calls, [])


if __name__ == '__main__':
    unittest.main()

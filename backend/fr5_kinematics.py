"""Read-only URDF visual transforms, bounded visual interpolation, trail buffer,
and offline FK-vs-SDK comparison utilities. No SDK or robot commands."""
from __future__ import annotations

from collections import deque
from dataclasses import dataclass
from pathlib import Path
import math
import xml.etree.ElementTree as ET
import numpy as np


# Flange face offset along +Z of wrist3_link derived from wrist3_link.STL
# (z_max = 0.0990 m). fairino5_v6.urdf ends at wrist3_link without a separate flange link.
FLANGE_OFFSET_Z_M = 0.099

# Conservative fallback envelope (metres) when mesh bounds are not yet loaded.
CONSERVATIVE_ENVELOPE_M = (
    np.array([-0.90, -0.90, -0.10], dtype=float),
    np.array([0.90, 0.90, 1.05], dtype=float),
)


def vector(text, default):
    a = np.array([float(v) for v in text.split()] if text else default, dtype=float)
    if a.shape != (3,) or not np.isfinite(a).all():
        raise ValueError('Invalid URDF vector')
    return a


def rotation(axis, angle):
    a = np.asarray(axis, dtype=float)
    n = np.linalg.norm(a)
    if not np.isfinite(n) or n == 0:
        raise ValueError('Invalid rotation axis')
    x, y, z = a / n
    k = np.array([[0.0, -z, y], [z, 0.0, -x], [-y, x, 0.0]], dtype=float)
    t = np.eye(4, dtype=float)
    t[:3, :3] = np.eye(3, dtype=float) + np.sin(angle) * k + (1.0 - np.cos(angle)) * (k @ k)
    return t


def origin(node):
    if node is None:
        return np.eye(4, dtype=float)
    xyz = vector(node.get('xyz'), [0.0, 0.0, 0.0])
    r, p, y = vector(node.get('rpy'), [0.0, 0.0, 0.0])
    t = rotation([0.0, 0.0, 1.0], y) @ rotation([0.0, 1.0, 0.0], p) @ rotation([1.0, 0.0, 0.0], r)
    t[:3, 3] = xyz
    return t


def translation_matrix(x, y, z):
    t = np.eye(4, dtype=float)
    t[:3, 3] = [float(x), float(y), float(z)]
    return t


def euler_rpy_to_matrix(rx_deg, ry_deg, rz_deg, convention='extrinsic_xyz'):
    """Convert Euler angles (degrees) to a 3x3 rotation matrix under an explicit convention."""
    rx, ry, rz = np.deg2rad([float(rx_deg), float(ry_deg), float(rz_deg)])
    if not np.isfinite([rx, ry, rz]).all():
        raise ValueError('Euler angles must be finite')
    Rx = rotation([1.0, 0.0, 0.0], rx)[:3, :3]
    Ry = rotation([0.0, 1.0, 0.0], ry)[:3, :3]
    Rz = rotation([0.0, 0.0, 1.0], rz)[:3, :3]
    if convention in ('extrinsic_xyz', 'intrinsic_zyx'):
        return Rz @ Ry @ Rx
    if convention in ('intrinsic_xyz', 'extrinsic_zyx'):
        return Rx @ Ry @ Rz
    raise ValueError(f'Unsupported Euler convention: {convention!r}')


def matrix_to_euler_extrinsic_xyz(R):
    """Extract extrinsic XYZ (URDF RPY: Rz(rz) @ Ry(ry) @ Rx(rx)) angles in degrees."""
    R = np.asarray(R, dtype=float)
    sy = -float(np.clip(R[2, 0], -1.0, 1.0))
    cy = math.sqrt(max(0.0, 1.0 - sy * sy))
    if cy > 1e-9:
        rx = math.atan2(R[2, 1], R[2, 2])
        ry = math.asin(sy)
        rz = math.atan2(R[1, 0], R[0, 0])
    else:
        rx = math.atan2(-R[1, 2], R[1, 1])
        ry = math.asin(sy)
        rz = 0.0
    return tuple(float(v) for v in np.rad2deg([rx, ry, rz]))


def rotation_error_deg(R_a, R_b):
    """Geodesic angle (degrees in [0, 180]) between two 3x3 rotation matrices."""
    trace = float(np.trace(np.asarray(R_a, dtype=float).T @ np.asarray(R_b, dtype=float)))
    cos_theta = max(-1.0, min(1.0, 0.5 * (trace - 1.0)))
    return float(np.rad2deg(math.acos(cos_theta)))


@dataclass(frozen=True)
class JointMapping:
    """Optional explicit mapping from controller joint array to URDF j1..j6."""
    order: tuple[int, ...] = (0, 1, 2, 3, 4, 5)
    signs: tuple[int, ...] = (1, 1, 1, 1, 1, 1)
    offsets_deg: tuple[float, ...] = (0.0, 0.0, 0.0, 0.0, 0.0, 0.0)

    def __post_init__(self):
        if tuple(sorted(self.order)) != (0, 1, 2, 3, 4, 5):
            raise ValueError('joint_mapping.order must be a permutation of 0..5')
        if len(self.signs) != 6 or any(s not in (-1, 1) for s in self.signs):
            raise ValueError('joint_mapping.signs must contain six +/-1 values')
        if len(self.offsets_deg) != 6 or not all(math.isfinite(float(o)) for o in self.offsets_deg):
            raise ValueError('joint_mapping.offsets_deg must contain six finite numbers')

    def apply(self, joints_deg):
        q = np.asarray(joints_deg, dtype=float)
        if q.shape != (6,) or not np.isfinite(q).all():
            raise ValueError('Expected six finite joint angles')
        mapped = np.array([q[self.order[i]] * self.signs[i] + self.offsets_deg[i] for i in range(6)], dtype=float)
        return mapped


class FR5Model:
    def __init__(self, urdf, joint_mapping=None):
        self.urdf = Path(urdf).resolve()
        self.joint_mapping = joint_mapping or JointMapping()
        root = ET.parse(self.urdf).getroot()
        self.robot_name = root.get('name')
        if self.robot_name != 'fairino5_v6_robot':
            raise ValueError('Expected fairino5_v6_robot URDF')
        self.joints = []
        self.joint_limits_rad = []
        joints = {j.get('name'): j for j in root.findall('joint')}
        parent = 'base_link'
        for i in range(1, 7):
            jname = f'j{i}'
            if jname not in joints:
                raise ValueError(f'Missing expected joint {jname}')
            j = joints[jname]
            child_el = j.find('child')
            parent_el = j.find('parent')
            axis_el = j.find('axis')
            if child_el is None or parent_el is None:
                raise ValueError(f'Incomplete joint definition for {jname}')
            child = child_el.get('link')
            if j.get('type') not in ('revolute', 'continuous') or parent_el.get('link') != parent:
                raise ValueError('Unexpected FR5 joint chain')
            axis = vector(axis_el.get('xyz') if axis_el is not None else None, [1.0, 0.0, 0.0])
            self.joints.append((parent, child, origin(j.find('origin')), axis))
            limit_el = j.find('limit')
            if limit_el is not None and limit_el.get('lower') is not None and limit_el.get('upper') is not None:
                self.joint_limits_rad.append((float(limit_el.get('lower')), float(limit_el.get('upper'))))
            else:
                self.joint_limits_rad.append(None)
            parent = child
        self.link_names = ['base_link'] + [j[1] for j in self.joints]
        self.visuals = []
        links = {l.get('name'): l for l in root.findall('link')}
        for name in self.link_names:
            if name not in links:
                raise ValueError(f'Missing URDF link {name}')
            for v in links[name].findall('visual'):
                mesh = v.find('geometry/mesh')
                if mesh is None:
                    raise ValueError(f'Expected mesh for {name}')
                uri = mesh.get('filename') or ''
                prefix = 'package://fairino_description/'
                if not uri.startswith(prefix):
                    raise ValueError(f'Unexpected mesh URI: {uri}')
                pkg = self.urdf.parent.parent
                path = (pkg / uri[len(prefix):]).resolve()
                if not path.is_relative_to(pkg):
                    raise ValueError('Invalid mesh path')
                if not path.is_file():
                    raise FileNotFoundError(path)
                scale = vector(mesh.get('scale'), [1.0, 1.0, 1.0])
                if (scale <= 0).any():
                    raise ValueError('Invalid mesh scale')
                self.visuals.append((name, path, origin(v.find('origin')), scale))
        if {v[0] for v in self.visuals} != set(self.link_names):
            raise ValueError('Missing visual link')

    def transforms(self, joints_deg):
        q = self.joint_mapping.apply(joints_deg)
        result = {'base_link': np.eye(4, dtype=float)}
        for angle, (parent, child, t, axis) in zip(np.deg2rad(q), self.joints):
            result[child] = result[parent] @ t @ rotation(axis, angle)
        return result

    def flange_transform(self, joints_deg, flange_offset_z_m=FLANGE_OFFSET_Z_M):
        """Return 4x4 transform of the URDF wrist3 flange face in base_link coordinates."""
        t_links = self.transforms(joints_deg)
        tip_link = self.joints[-1][1]
        return t_links[tip_link] @ translation_matrix(0.0, 0.0, flange_offset_z_m)

    def transformed_bounds(self, joints_deg, local_aabbs):
        """Compute world-space (min_xyz, max_xyz) across all transformed visual mesh AABBs."""
        if not local_aabbs:
            return CONSERVATIVE_ENVELOPE_M
        t_links = self.transforms(joints_deg)
        corners_list = []
        for name, vis_origin, (bmin, bmax) in local_aabbs:
            mat = t_links[name] @ vis_origin
            xs = (bmin[0], bmax[0])
            ys = (bmin[1], bmax[1])
            zs = (bmin[2], bmax[2])
            corners = np.array(
                [[x, y, z, 1.0] for x in xs for y in ys for z in zs],
                dtype=float,
            )
            world = (mat @ corners.T).T[:, :3]
            corners_list.append(world)
        pts = np.vstack(corners_list)
        return pts.min(axis=0), pts.max(axis=0)


class JointInterpolator:
    """Bounded visual-only interpolator between valid joint samples using host monotonic time.

    Never extrapolates beyond the latest sample and resets/snaps on stale,
    disconnected, invalid, or discontinuous inputs.
    """

    def __init__(self, max_jump_deg=45.0, max_interval_sec=0.5, min_interval_sec=0.02):
        self.max_jump_deg = float(max_jump_deg)
        self.max_interval_sec = float(max_interval_sec)
        self.min_interval_sec = float(min_interval_sec)
        self._prev_q = None
        self._prev_t = None
        self._curr_q = None
        self._curr_t = None
        self._active = False
        self.discontinuity_count = 0

    def reset(self):
        self._prev_q = None
        self._prev_t = None
        self._curr_q = None
        self._curr_t = None
        self._active = False

    def push_sample(self, joints_deg, sample_time_monotonic, connected=True, stale=False):
        if not connected or stale or joints_deg is None:
            self.reset()
            return False
        try:
            q = np.asarray(joints_deg, dtype=float)
            t = float(sample_time_monotonic)
        except (TypeError, ValueError):
            self.reset()
            return False
        if q.shape != (6,) or not np.isfinite(q).all() or not math.isfinite(t):
            self.reset()
            return False

        if not self._active or self._curr_q is None:
            self._prev_q = q.copy()
            self._curr_q = q.copy()
            self._prev_t = t
            self._curr_t = t
            self._active = True
            return True

        dt = t - self._curr_t
        max_delta = float(np.max(np.abs(q - self._curr_q)))
        if max_delta > self.max_jump_deg or dt > self.max_interval_sec:
            # Discontinuity or long gap: snap without inventing intermediate motion.
            self.discontinuity_count += 1
            self._prev_q = q.copy()
            self._curr_q = q.copy()
            self._prev_t = t
            self._curr_t = t
            return True

        if dt <= 0.0:
            self._curr_q = q.copy()
            return True

        self._prev_q = self._curr_q.copy()
        self._prev_t = self._curr_t
        self._curr_q = q.copy()
        self._curr_t = t
        return True

    def sample(self, now_monotonic, enabled=True):
        if not self._active or self._curr_q is None:
            return None
        if not enabled:
            return self._curr_q.copy()
        dt = self._curr_t - self._prev_t
        if dt <= 1e-6:
            return self._curr_q.copy()
        span = min(max(dt, self.min_interval_sec), self.max_interval_sec)
        alpha = min(1.0, max(0.0, (float(now_monotonic) - self._curr_t) / span))
        return self._prev_q + alpha * (self._curr_q - self._prev_q)


def compute_crease_normals(vertices, faces, crease_deg=42.0):
    """Compute crease-aware smooth vertex normals without altering geometry dimensions."""
    raw_v = np.asarray(vertices, dtype=np.float32)
    raw_f = np.asarray(faces, dtype=np.int64)
    _, inv = np.unique(np.round(raw_v, 6), axis=0, return_inverse=True)
    n_unique = int(inv.max()) + 1 if len(inv) else 0
    first_idx = np.empty(n_unique, dtype=np.int64)
    first_idx[inv] = np.arange(len(raw_v), dtype=np.int64)
    merged_v = raw_v[first_idx]
    merged_f = inv[raw_f]

    v0 = merged_v[merged_f[:, 0]]
    v1 = merged_v[merged_f[:, 1]]
    v2 = merged_v[merged_f[:, 2]]
    fn = np.cross(v1 - v0, v2 - v0)
    fl = np.linalg.norm(fn, axis=1, keepdims=True)
    fn = np.where(fl > 1e-12, fn / np.maximum(fl, 1e-12), np.array([0.0, 0.0, 1.0], dtype=np.float32))

    vn_sum = np.zeros_like(merged_v)
    for k in range(3):
        np.add.at(vn_sum, merged_f[:, k], fn)
    vnl = np.linalg.norm(vn_sum, axis=1, keepdims=True)
    vn = np.where(vnl > 1e-12, vn_sum / np.maximum(vnl, 1e-12), np.array([0.0, 0.0, 1.0], dtype=np.float32))

    cos_t = float(math.cos(math.radians(crease_deg)))
    corner_v = merged_v[merged_f.ravel()]
    corner_vn = vn[merged_f.ravel()]
    corner_fn = np.repeat(fn, 3, axis=0)
    dots = np.sum(corner_vn * corner_fn, axis=1, keepdims=True)
    final_n = np.where(dots >= cos_t, corner_vn, corner_fn)
    final_f = np.arange(len(corner_v), dtype=np.uint32).reshape(-1, 3)
    return corner_v, final_f, final_n


class TrailBuffer:
    """Bounded 3D point trail that never bridges across disconnects, stale periods,
    frame/tool changes, resets, or spatial discontinuities."""

    def __init__(self, max_segments=300, max_step_m=0.25, min_step_m=0.0015):
        self.max_segments = max(1, int(max_segments))
        self.max_step_m = float(max_step_m)
        self.min_step_m = max(1e-5, float(min_step_m))
        self._segments = deque(maxlen=self.max_segments)
        self._last_point = None
        self._context = None
        self.source_label = 'none'

    def set_max_segments(self, max_segments):
        self.max_segments = max(1, int(max_segments))
        self._segments = deque(self._segments, maxlen=self.max_segments)

    def break_stroke(self):
        self._last_point = None

    def clear(self):
        self._segments.clear()
        self._last_point = None
        self._context = None
        self.source_label = 'none'

    def push_point(self, point_m, *, context=None, source_label='FK Flange', valid=True):
        if not valid or point_m is None:
            self.break_stroke()
            return False
        try:
            pt = np.asarray(point_m, dtype=float)
        except (TypeError, ValueError):
            self.break_stroke()
            return False
        if pt.shape != (3,) or not np.isfinite(pt).all():
            self.break_stroke()
            return False

        if context != self._context:
            if self._context is not None and context is not None and self._context[0] != context[0]:
                self._segments.clear()
            self.break_stroke()
            self._context = context

        self.source_label = source_label
        if self._last_point is not None:
            dist = float(np.linalg.norm(pt - self._last_point))
            if dist > self.max_step_m:
                self.break_stroke()
            elif dist < self.min_step_m:
                # Ignore duplicate/jittered points below distance threshold.
                return True
            else:
                self._segments.append((self._last_point.copy(), pt.copy()))
        self._last_point = pt.copy()
        return True

    def segment_vertices(self):
        if not self._segments:
            return np.zeros((0, 3), dtype=float)
        pts = []
        for p0, p1 in self._segments:
            pts.append(p0)
            pts.append(p1)
        return np.asarray(pts, dtype=float)

    def segment_vertices_and_colors(self, base_rgb=(0.03, 0.50, 0.76), min_alpha=0.14, max_alpha=0.92):
        n = len(self._segments)
        if n == 0:
            return np.zeros((0, 3), dtype=float), np.zeros((0, 4), dtype=float)
        verts = self.segment_vertices()
        r, g, b = base_rgb
        colors = np.empty((2 * n, 4), dtype=float)
        for i in range(n):
            a0 = min_alpha + (max_alpha - min_alpha) * (i / max(1, n))
            a1 = min_alpha + (max_alpha - min_alpha) * ((i + 1) / max(1, n))
            colors[2 * i] = (r, g, b, a0)
            colors[2 * i + 1] = (r, g, b, a1)
        return verts, colors

    def __len__(self):
        return len(self._segments)


def compare_fk_vs_sdk_pose(
    model: FR5Model,
    joints_deg,
    sdk_pose_mm_deg,
    *,
    tool_id=None,
    workobject_id=None,
    tool_offset_mm_deg=None,
    flange_offset_z_m=FLANGE_OFFSET_Z_M,
    euler_convention='extrinsic_xyz',
    euler_verified=False,
    driver=None,
    controller_ip=None,
    captured_at_utc=None,
    host_received_at_utc=None,
    pos_threshold_mm=5.0,
    rot_threshold_deg=2.0,
):
    """Offline comparison between URDF FK and a recorded SDK Cartesian pose.

    Only valid when both poses refer to the same stationary joint sample and
    compatible base/tool/workobject frames. Never silently calibrates offsets.
    """
    q = np.asarray(joints_deg, dtype=float)
    if q.shape != (6,) or not np.isfinite(q).all():
        raise ValueError('joints_deg must contain six finite values')
    if sdk_pose_mm_deg is None:
        return {
            'comparable': False,
            'reason': 'SDK TCP pose is unavailable (e.g. mock mode has no SDK Cartesian pose).',
            'mismatch_flagged': True,
        }
    sdk = np.asarray(sdk_pose_mm_deg, dtype=float)
    if sdk.shape != (6,) or not np.isfinite(sdk).all():
        raise ValueError('sdk_pose_mm_deg must contain six finite values')

    reasons = []
    if workobject_id not in (None, 0):
        reasons.append(f'workobject_id={workobject_id} is non-base; URDF FK is in base_link.')
    if tool_id not in (None, 0) and tool_offset_mm_deg is None:
        reasons.append(f'tool_id={tool_id} is active without a matching tool_offset_mm_deg transform.')

    T_fk = model.flange_transform(q, flange_offset_z_m=flange_offset_z_m)
    if tool_offset_mm_deg is not None:
        off = np.asarray(tool_offset_mm_deg, dtype=float)
        if off.shape != (6,) or not np.isfinite(off).all():
            raise ValueError('tool_offset_mm_deg must contain six finite values')
        T_tool = np.eye(4, dtype=float)
        T_tool[:3, :3] = euler_rpy_to_matrix(off[3], off[4], off[5], convention=euler_convention)
        T_tool[:3, 3] = off[:3] * 0.001
        T_fk = T_fk @ T_tool

    fk_xyz_mm = T_fk[:3, 3] * 1000.0
    fk_rpy_deg = matrix_to_euler_extrinsic_xyz(T_fk[:3, :3])
    sdk_xyz_mm = sdk[:3]
    sdk_R = euler_rpy_to_matrix(sdk[3], sdk[4], sdk[5], convention=euler_convention)

    diff_mm = sdk_xyz_mm - fk_xyz_mm
    trans_err_mm = float(np.linalg.norm(diff_mm))
    rot_err_deg = rotation_error_deg(T_fk[:3, :3], sdk_R)

    comparable = len(reasons) == 0
    mismatch = (not comparable) or (trans_err_mm > pos_threshold_mm) or (rot_err_deg > rot_threshold_deg)

    return {
        'comparable': comparable,
        'reason': '; '.join(reasons) if reasons else 'Base/tool frame preconditions satisfied (stationary check required).',
        'mismatch_flagged': mismatch,
        'fk_pose_mm_deg': [round(float(v), 3) for v in (*fk_xyz_mm, *fk_rpy_deg)],
        'sdk_pose_mm_deg': [round(float(v), 3) for v in sdk],
        'translation_diff_mm': [round(float(v), 3) for v in diff_mm],
        'translation_residual_mm': round(trans_err_mm, 3),
        'rotation_residual_deg': round(rot_err_deg, 3),
        'thresholds': {'translation_mm': pos_threshold_mm, 'rotation_deg': rot_threshold_deg},
        'provenance': {
            'urdf_name': model.robot_name,
            'flange_offset_z_m': flange_offset_z_m,
            'driver': driver,
            'controller_ip': controller_ip,
            'tool_id': tool_id,
            'workobject_id': workobject_id,
            'euler_convention': euler_convention,
            'euler_verified_on_hardware': bool(euler_verified),
            'captured_at_utc': captured_at_utc,
            'host_received_at_utc': host_received_at_utc,
        },
        'timing_uncertainty': (
            'Host receipt time is not controller sample time. Comparison assumes the robot was '
            'stationary when joints and TCP were read; non-CNDE RPC calls read joints and TCP sequentially.'
        ),
    }

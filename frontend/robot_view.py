"""Measured-pose 3D viewport; never sends commands to the robot."""
from __future__ import annotations

from collections import deque
import math
from pathlib import Path
import time

import numpy as np
from PySide6.QtCore import Qt, QTimer, Signal
from PySide6.QtGui import QAction, QActionGroup, QMatrix4x4, QVector3D
from PySide6.QtWidgets import (
    QFrame,
    QHBoxLayout,
    QLabel,
    QMenu,
    QPushButton,
    QStackedWidget,
    QToolButton,
    QVBoxLayout,
    QWidget,
)

from frontend.fr5_kinematics import (
    CONSERVATIVE_ENVELOPE_M,
    FR5Model,
    JointInterpolator,
    TrailBuffer,
    compute_crease_normals,
)
from frontend.icons import icon_size, svg_icon, svg_pixmap


STUDIO_VERT_SHADER = """
uniform mat4 u_mvp;
uniform mat3 u_normal;
attribute vec4 a_position;
attribute vec3 a_normal;
attribute vec4 a_color;
varying vec4 v_color;
varying vec3 v_normal;
void main() {
    v_normal = u_normal * a_normal;
    v_color = a_color;
    gl_Position = u_mvp * a_position;
}
"""

STUDIO_FRAG_SHADER = """
#ifdef GL_ES
precision mediump float;
#endif
varying vec4 v_color;
varying vec3 v_normal;
void main() {
    float nlen = length(v_normal);
    vec3 n = nlen > 1e-5 ? (v_normal / nlen) : vec3(0.0, 0.0, 1.0);
    float hemi = 0.5 + 0.5 * clamp(n.y, -1.0, 1.0);
    float ambient = mix(0.40, 0.56, hemi);
    vec3 key_dir = normalize(vec3(0.55, 0.78, 0.85));
    vec3 fill_dir = normalize(vec3(-0.78, 0.22, 0.45));
    vec3 rim_dir = normalize(vec3(0.10, -0.60, -0.78));
    float key_wrap = max(0.0, dot(n, key_dir) * 0.65 + 0.35);
    float fill_diff = max(0.0, dot(n, fill_dir));
    float rim_diff = max(0.0, dot(n, rim_dir)) * 0.10;
    vec3 half_vec = normalize(key_dir + vec3(0.0, 0.0, 1.0));
    float spec = pow(max(0.0, dot(n, half_vec)), 28.0) * 0.16;
    vec3 lit = v_color.rgb * (ambient + 0.36 * key_wrap + 0.18 * fill_diff + rim_diff) + vec3(spec);
    gl_FragColor = vec4(min(lit, vec3(0.97)), v_color.a);
}
"""

CAMERA_PRESETS = {
    'iso': (-52.0, 24.0),
    'front': (-90.0, 10.0),
    'side': (0.0, 10.0),
    'top': (-90.0, 88.0),
}

LINK_COLORS = {
    'base_link': (0.87, 0.90, 0.93, 1.0),
    'shoulder_link': (0.06, 0.48, 0.74, 1.0),
    'upperarm_link': (0.93, 0.95, 0.97, 1.0),
    'forearm_link': (0.93, 0.95, 0.97, 1.0),
    'wrist1_link': (0.06, 0.48, 0.74, 1.0),
    'wrist2_link': (0.09, 0.54, 0.80, 1.0),
    'wrist3_link': (0.81, 0.86, 0.91, 1.0),
}


def _to_qmatrix(matrix_4x4):
    return QMatrix4x4(*[float(x) for x in np.asarray(matrix_4x4, dtype=float).flatten()])


def _axes_geometry(length):
    verts = np.array(
        [
            [0.0, 0.0, 0.0], [length, 0.0, 0.0],
            [0.0, 0.0, 0.0], [0.0, length, 0.0],
            [0.0, 0.0, 0.0], [0.0, 0.0, length],
        ],
        dtype=float,
    )
    colors = np.array(
        [
            [0.86, 0.20, 0.20, 1.0], [0.86, 0.20, 0.20, 1.0],
            [0.14, 0.65, 0.30, 1.0], [0.14, 0.65, 0.30, 1.0],
            [0.08, 0.46, 0.82, 1.0], [0.08, 0.46, 0.82, 1.0],
        ],
        dtype=float,
    )
    return verts, colors


def _crosshair_geometry(radius=0.022):
    return np.array(
        [
            [-radius, 0.0, 0.0], [radius, 0.0, 0.0],
            [0.0, -radius, 0.0], [0.0, radius, 0.0],
            [0.0, 0.0, -radius], [0.0, 0.0, radius],
        ],
        dtype=float,
    )


class RobotView(QWidget):
    """Industrial light 3D viewport with smooth STL normals, empty state, and icon toolbar."""

    render_stats_updated = Signal(dict)
    connect_requested = Signal()
    expand_toggled = Signal(bool)

    def __init__(
        self,
        model_path=None,
        render_hz=60,
        interpolation_enabled=True,
        trail_max_samples=300,
        stale_after_sec=3.5,
        enable_gl=True,
    ):
        super().__init__()
        self.setMinimumSize(380, 340)
        self.render_hz = max(15, min(60, int(render_hz)))
        self.interpolation_enabled = bool(interpolation_enabled)
        self.stale_after_sec = float(stale_after_sec)

        self.model = None
        self.view = None
        self.items = []
        self._local_aabbs = []
        self._base_axes_item = None
        self._flange_axes_item = None
        self._tcp_marker_item = None
        self._trail_item = None

        self.interpolator = JointInterpolator()
        self.trail = TrailBuffer(max_segments=trail_max_samples)
        self._last_sample_key = None
        self._last_seen = None
        self._pose_visible = False
        self._auto_fitted_session = False
        self._last_rendered_joints = None
        self._last_status = None
        self._update_times = deque(maxlen=60)
        self._gpu_swap_times = deque(maxlen=60)
        self._studio_shader = None
        self._gl_error = None
        self._expanded = False

        self._build_ui()
        if enable_gl:
            self._init_viewport(model_path)
        else:
            self._gl_error = '3D viewport disabled (headless mode)'
            self._show_empty_state(
                '3D Viewport Disabled',
                'Running in headless test mode. Telemetry remains active.',
                show_connect=False,
            )

        self._age_timer = QTimer(self)
        self._age_timer.timeout.connect(self._check_age)
        self._age_timer.start(250)

        self._render_timer = QTimer(self)
        self._render_timer.timeout.connect(self._render_tick)
        self._render_timer.start(max(16, int(round(1000.0 / self.render_hz))))

    def _icon_btn(self, layout, icon_name, tooltip, callback=None, checkable=False, text='', checked=False):
        btn = QToolButton()
        btn.setObjectName('vpToolBtn')
        btn.setIcon(svg_icon(icon_name, '#172B43', 16, active_color='#087FC1'))
        btn.setIconSize(icon_size(16))
        btn.setToolTip(tooltip)
        btn.setCheckable(checkable)
        btn.setChecked(checked)
        if text:
            btn.setText(text)
            btn.setToolButtonStyle(Qt.ToolButtonStyle.ToolButtonTextBesideIcon)
            btn.setMinimumWidth(btn.sizeHint().width() + 2)
        else:
            btn.setToolButtonStyle(Qt.ToolButtonStyle.ToolButtonIconOnly)
        if callback is not None:
            if checkable:
                btn.toggled.connect(callback)
            else:
                btn.clicked.connect(lambda _=False: callback())
        layout.addWidget(btn)
        return btn

    def _build_ui(self):
        layout = QVBoxLayout(self)
        layout.setContentsMargins(0, 0, 0, 0)
        layout.setSpacing(6)

        bar = QFrame()
        bar.setObjectName('viewportToolbar')
        tb = QHBoxLayout(bar)
        tb.setContentsMargins(6, 4, 6, 4)
        tb.setSpacing(2)

        self.preset_buttons = {}
        cam_specs = [
            ('fit', 'fit', 'Fit robot to viewport', lambda: self.fit_robot()),
            ('reset', 'reset', 'Reset camera to isometric view and fit robot', lambda: self.reset_view()),
            ('iso', 'view_iso', 'Isometric 3D view', lambda: self.set_camera_preset('iso')),
            ('front', 'view_front', 'Front elevation view', lambda: self.set_camera_preset('front')),
            ('side', 'view_side', 'Side profile view', lambda: self.set_camera_preset('side')),
            ('top', 'view_top', 'Top-down plan view', lambda: self.set_camera_preset('top')),
        ]
        for key, icon_name, tip, fn in cam_specs:
            self.preset_buttons[key] = self._icon_btn(tb, icon_name, tip, fn)

        sep1 = QFrame()
        sep1.setFrameShape(QFrame.Shape.VLine)
        sep1.setObjectName('toolbarSep')
        tb.addWidget(sep1)

        self.zoom_in_btn = self._icon_btn(tb, 'zoom_in', 'Zoom in', lambda: self.adjust_zoom(0.16))
        self.zoom_out_btn = self._icon_btn(tb, 'zoom_out', 'Zoom out', lambda: self.adjust_zoom(-0.16))

        sep2 = QFrame()
        sep2.setFrameShape(QFrame.Shape.VLine)
        sep2.setObjectName('toolbarSep')
        tb.addWidget(sep2)

        self.flange_cb = self._icon_btn(
            tb, 'axes', 'Toggle URDF FK wrist3 flange frame (X=Red, Y=Green, Z=Blue)',
            lambda _=False: self._refresh_overlays(), checkable=True, text='Flange', checked=True,
        )
        self.tcp_cb = self._icon_btn(
            tb, 'crosshair', 'Toggle SDK TCP position marker (orientation omitted until Euler verified)',
            lambda _=False: self._refresh_overlays(), checkable=True, text='TCP', checked=True,
        )
        self.trail_cb = self._icon_btn(
            tb, 'trail', 'Toggle bounded TCP / FK-flange path trail (visual only)',
            lambda _=False: self._refresh_trail(), checkable=True, text='Trail', checked=True,
        )
        self.clear_trail_btn = self._icon_btn(tb, 'trash', 'Clear recorded path trail', self.clear_trail)

        tb.addStretch()

        # View Settings menu for secondary options so toolbar never overflows
        self.view_menu_btn = QToolButton()
        self.view_menu_btn.setObjectName('vpToolBtn')
        self.view_menu_btn.setIcon(svg_icon('settings', '#172B43', 16))
        self.view_menu_btn.setIconSize(icon_size(16))
        self.view_menu_btn.setText('View')
        self.view_menu_btn.setToolButtonStyle(Qt.ToolButtonStyle.ToolButtonTextBesideIcon)
        self.view_menu_btn.setPopupMode(QToolButton.ToolButtonPopupMode.InstantPopup)
        self.view_menu_btn.setToolTip('Additional viewport overlays, smoothing, and trail settings')
        self.view_menu_btn.setMinimumWidth(self.view_menu_btn.sizeHint().width() + 2)

        menu = QMenu(self.view_menu_btn)
        self.base_axes_act = QAction('Base XYZ Frame', menu)
        self.base_axes_act.setCheckable(True)
        self.base_axes_act.setChecked(True)
        self.base_axes_act.toggled.connect(self._on_base_axes_toggled)
        menu.addAction(self.base_axes_act)

        self.interp_cb = QAction('Smooth Visual Motion (Interpolated)', menu)
        self.interp_cb.setCheckable(True)
        self.interp_cb.setChecked(self.interpolation_enabled)
        self.interp_cb.toggled.connect(self._on_interp_toggled)
        menu.addAction(self.interp_cb)

        trail_menu = menu.addMenu('Trail Length')
        trail_group = QActionGroup(trail_menu)
        trail_group.setExclusive(True)
        for length in (100, 300, 600):
            act = QAction(f'{length} segments', trail_menu)
            act.setCheckable(True)
            act.setChecked(length == self.trail.max_segments)
            act.triggered.connect(lambda _=False, n=length: self._set_trail_length(n))
            trail_group.addAction(act)
            trail_menu.addAction(act)

        menu.addSeparator()
        self.gripper_cb = QAction('Static Gripper 3D (Unavailable — missing FR5 asset)', menu)
        self.gripper_cb.setCheckable(True)
        self.gripper_cb.setChecked(False)
        self.gripper_cb.setEnabled(False)
        menu.addAction(self.gripper_cb)

        self.view_menu_btn.setMenu(menu)
        tb.addWidget(self.view_menu_btn)

        self.expand_btn = self._icon_btn(
            tb, 'expand', 'Expand or restore 3D viewport width', self._toggle_expand, checkable=True, checked=False
        )
        layout.addWidget(bar)

        self.banner = QLabel('Loading FR5 model…')
        self.banner.setObjectName('viewportBanner')
        self.banner.setWordWrap(True)
        layout.addWidget(self.banner)

        # Stacked viewport: Empty State vs Live OpenGL Canvas
        self.stack = QStackedWidget()
        self.stack.setObjectName('viewportCanvas')
        layout.addWidget(self.stack, 1)

        empty_wrap = QFrame()
        empty_wrap.setObjectName('emptyStateHost')
        ew_layout = QVBoxLayout(empty_wrap)
        ew_layout.setContentsMargins(24, 24, 24, 24)
        ew_layout.addStretch()

        card = QFrame()
        card.setObjectName('emptyStateCard')
        card.setMaximumWidth(420)
        cl = QVBoxLayout(card)
        cl.setContentsMargins(24, 24, 24, 24)
        cl.setSpacing(10)
        cl.setAlignment(Qt.AlignmentFlag.AlignCenter)

        self.empty_icon = QLabel()
        self.empty_icon.setAlignment(Qt.AlignmentFlag.AlignCenter)
        self.empty_icon.setPixmap(svg_pixmap('robot_arm', color='#087FC1', size=52))
        cl.addWidget(self.empty_icon)

        self.empty_title = QLabel('Robot Disconnected')
        self.empty_title.setObjectName('emptyTitle')
        self.empty_title.setAlignment(Qt.AlignmentFlag.AlignCenter)
        cl.addWidget(self.empty_title)

        self.empty_desc = QLabel('Connect to your FAIRINO FR5 to start live visualization.')
        self.empty_desc.setObjectName('muted')
        self.empty_desc.setWordWrap(True)
        self.empty_desc.setAlignment(Qt.AlignmentFlag.AlignCenter)
        cl.addWidget(self.empty_desc)

        self.empty_connect_btn = QPushButton('Connect')
        self.empty_connect_btn.setIcon(svg_icon('power', '#FFFFFF', 15))
        self.empty_connect_btn.setProperty('primary', True)
        self.empty_connect_btn.setMinimumWidth(140)
        self.empty_connect_btn.clicked.connect(self.connect_requested)
        cl.addWidget(self.empty_connect_btn, 0, Qt.AlignmentFlag.AlignCenter)

        ew_layout.addWidget(card, 0, Qt.AlignmentFlag.AlignCenter)
        ew_layout.addStretch()
        self.stack.addWidget(empty_wrap)

        self.gl_container = QWidget()
        self.viewport_host = QVBoxLayout(self.gl_container)
        self.viewport_host.setContentsMargins(0, 0, 0, 0)
        self.stack.addWidget(self.gl_container)
        self.stack.setCurrentIndex(0)

        self.legend = QLabel(
            'Axes: X=Red, Y=Green, Z=Blue (Base + FK Flange) • Drag: orbit • Ctrl+Drag / Middle: pan • Scroll: zoom • Visual only'
        )
        self.legend.setObjectName('muted')
        self.legend.setWordWrap(True)
        layout.addWidget(self.legend)

    def _init_viewport(self, model_path=None):
        try:
            import trimesh
            import pyqtgraph.opengl as gl

            path = Path(model_path) if model_path is not None else (
                Path(__file__).resolve().parents[1] / 'assets/fairino_description/urdf/fairino5_v6.urdf'
            )
            self.model = FR5Model(path)
            self.view = gl.GLViewWidget()
            self.view.setBackgroundColor('#EDF2F7')
            self.view.setMinimumSize(360, 280)
            if hasattr(self.view, 'frameSwapped'):
                self.view.frameSwapped.connect(self._on_gpu_frame_swapped)

            shader_arg = 'shaded'
            try:
                shader_arg = gl.shaders.ShaderProgram(
                    'fr5_studio',
                    [
                        gl.shaders.VertexShader(STUDIO_VERT_SHADER),
                        gl.shaders.FragmentShader(STUDIO_FRAG_SHADER),
                    ],
                )
                self._studio_shader = shader_arg
            except Exception:
                self._studio_shader = None
                shader_arg = 'shaded'

            minor_grid = gl.GLGridItem()
            minor_grid.setSize(2.0, 2.0)
            minor_grid.setSpacing(0.1, 0.1)
            minor_grid.setColor((185, 198, 212, 130))
            minor_grid.translate(0.0, 0.0, -0.0005)
            self.view.addItem(minor_grid)

            major_grid = gl.GLGridItem()
            major_grid.setSize(2.0, 2.0)
            major_grid.setSpacing(0.5, 0.5)
            major_grid.setColor((130, 148, 168, 190))
            self.view.addItem(major_grid)

            base_v, base_c = _axes_geometry(0.22)
            self._base_axes_item = gl.GLLinePlotItem(pos=base_v, color=base_c, width=2.8, mode='lines', antialias=True)
            self.view.addItem(self._base_axes_item)

            flange_v, flange_c = _axes_geometry(0.11)
            self._flange_axes_item = gl.GLLinePlotItem(
                pos=flange_v, color=flange_c, width=2.4, mode='lines', antialias=True
            )
            self._flange_axes_item.hide()
            self.view.addItem(self._flange_axes_item)

            self._tcp_marker_item = gl.GLLinePlotItem(
                pos=_crosshair_geometry(0.022),
                color=(0.03, 0.62, 0.72, 1.0),
                width=2.6,
                mode='lines',
                antialias=True,
            )
            self._tcp_marker_item.hide()
            self.view.addItem(self._tcp_marker_item)

            self._trail_item = gl.GLLinePlotItem(
                pos=np.zeros((0, 3), dtype=float),
                color=(0.03, 0.50, 0.76, 0.85),
                width=1.5,
                mode='lines',
                antialias=True,
            )
            self._trail_item.hide()
            self.view.addItem(self._trail_item)

            for name, mesh_path, vis_origin, scale in self.model.visuals:
                mesh = trimesh.load_mesh(str(mesh_path), process=False)
                raw_vertices = np.asarray(mesh.vertices, dtype=float) * scale
                raw_faces = np.asarray(mesh.faces)
                if not len(raw_faces) or not np.isfinite(raw_vertices).all():
                    raise ValueError(f'Invalid mesh {mesh_path}')
                bmin = raw_vertices.min(axis=0)
                bmax = raw_vertices.max(axis=0)
                self._local_aabbs.append((name, vis_origin, (bmin, bmax)))

                cv, cf, cn = compute_crease_normals(raw_vertices, raw_faces, crease_deg=42.0)
                md = gl.MeshData(vertexes=cv, faces=cf)
                md._vertexNormals = cn
                md._vertexNormalsIndexedByFaces = cn[cf]

                color = LINK_COLORS.get(name, (0.90, 0.92, 0.95, 1.0))
                item = gl.GLMeshItem(
                    meshdata=md,
                    color=color,
                    smooth=True,
                    shader=shader_arg,
                    drawEdges=False,
                )
                self.view.addItem(item)
                item.hide()
                self.items.append((name, vis_origin, item))

            self.viewport_host.addWidget(self.view, 1)
            self.reset_view()
            self._show_empty_state(
                'Robot Disconnected',
                'Connect to your FAIRINO FR5 to start live visualization.',
                show_connect=True,
            )
            self.banner.setText('Disconnected • FR5 V6 model ready (pose hidden until connected)')
        except Exception as exc:
            if self.view is not None:
                self.view.deleteLater()
            self.view = None
            self.items = []
            self._local_aabbs = []
            self._gl_error = str(exc)
            self._show_empty_state(
                '3D Viewport Unavailable',
                f'{exc}\nTelemetry and non-3D tabs remain active.',
                show_connect=False,
            )
            self.banner.setText(f'3D unavailable: {exc}')

    def _show_empty_state(self, title, description, show_connect=True):
        self.empty_title.setText(title)
        self.empty_desc.setText(description)
        self.empty_connect_btn.setVisible(bool(show_connect))
        self.stack.setCurrentIndex(0)

    def _toggle_expand(self, checked):
        self._expanded = bool(checked)
        self.expand_btn.setIcon(svg_icon('compress' if checked else 'expand', '#172B43', 16))
        self.expand_toggled.emit(self._expanded)

    def _on_base_axes_toggled(self, checked):
        if self._base_axes_item is not None:
            self._base_axes_item.setVisible(bool(checked))
            if self.view is not None:
                self.view.update()

    def _on_interp_toggled(self, checked):
        self.interpolation_enabled = bool(checked)

    def _set_trail_length(self, length):
        self.trail.set_max_segments(length)
        self._refresh_trail()

    def adjust_zoom(self, delta):
        if self.view is not None:
            cur = float(self.view.opts.get('distance', 2.0))
            self.view.setCameraPosition(distance=max(0.45, min(6.0, cur * (1.0 - delta))))

    def set_camera_preset(self, preset):
        if self.view is None or preset not in CAMERA_PRESETS:
            return
        azim, elev = CAMERA_PRESETS[preset]
        self.view.setCameraPosition(elevation=elev, azimuth=azim)

    def fit_robot(self):
        if self.view is None:
            return
        if self.model is not None and self._local_aabbs:
            q = self._last_rendered_joints if self._pose_visible and self._last_rendered_joints is not None else [0.0] * 6
            try:
                bmin, bmax = self.model.transformed_bounds(q, self._local_aabbs)
            except Exception:
                bmin, bmax = CONSERVATIVE_ENVELOPE_M
        else:
            bmin, bmax = CONSERVATIVE_ENVELOPE_M
        center = 0.5 * (bmin + bmax)
        radius = max(0.28, 0.5 * float(np.linalg.norm(bmax - bmin)))
        fov_deg = float(self.view.opts.get('fov', 60.0))
        half_fov = max(0.1, math.radians(fov_deg * 0.5))
        aspect = self.view.width() / max(1, self.view.height()) if self.view.height() > 0 else 1.3
        aspect_scale = 1.0 / min(1.0, aspect)
        distance = max(0.65, min(6.0, (radius / math.sin(half_fov)) * 1.18 * aspect_scale))
        self.view.setCameraPosition(pos=QVector3D(float(center[0]), float(center[1]), float(center[2])), distance=distance)

    def reset_view(self):
        if self.view is None:
            return
        self.set_camera_preset('iso')
        self.fit_robot()

    def clear_trail(self):
        self.trail.clear()
        self._refresh_trail()

    def _hide_pose(self, text, *, connected=False):
        self._pose_visible = False
        self._last_seen = None
        self._last_rendered_joints = None
        if not connected:
            self._auto_fitted_session = False
        self.interpolator.reset()
        self.trail.break_stroke()
        for _, _, item in self.items:
            item.hide()
        if self._flange_axes_item is not None:
            self._flange_axes_item.hide()
        if self._tcp_marker_item is not None:
            self._tcp_marker_item.hide()
        self.banner.setText(text)
        if self._gl_error:
            self._show_empty_state('3D Viewport Unavailable', self._gl_error, show_connect=False)
        elif connected:
            self._show_empty_state(
                'Waiting for Valid Telemetry',
                'Robot is connected, but telemetry is stale or unavailable. Pose is hidden.',
                show_connect=False,
            )
        else:
            self._show_empty_state(
                'Robot Disconnected',
                'Connect to your FAIRINO FR5 to start live visualization.',
                show_connect=True,
            )
        if self.view is not None:
            self.view.update()

    def _check_age(self):
        if self._last_seen is not None and (time.monotonic() - self._last_seen) > self.stale_after_sec:
            connected = bool((self._last_status or {}).get('connected'))
            self._hide_pose('No new host sample • pose hidden', connected=connected)

    def _apply_pose(self, joints_deg):
        if self.view is None or self.model is None:
            return
        transforms = self.model.transforms(joints_deg)
        for name, vis_origin, item in self.items:
            item.setTransform(_to_qmatrix(transforms[name] @ vis_origin))
            item.show()
        self._last_rendered_joints = np.asarray(joints_deg, dtype=float)
        self._pose_visible = True
        self.stack.setCurrentIndex(1)
        self._refresh_overlays()

    def _refresh_overlays(self):
        if self.view is None:
            return
        if self._flange_axes_item is not None:
            if self._pose_visible and self.flange_cb.isChecked() and self.model is not None and self._last_rendered_joints is not None:
                flange_mat = self.model.flange_transform(self._last_rendered_joints)
                self._flange_axes_item.setTransform(_to_qmatrix(flange_mat))
                self._flange_axes_item.show()
            else:
                self._flange_axes_item.hide()

        if self._tcp_marker_item is not None:
            tcp = (self._last_status or {}).get('tcp_mm_deg')
            wobj = (self._last_status or {}).get('workobject_id')
            if self._pose_visible and self.tcp_cb.isChecked() and tcp is not None and wobj in (None, 0):
                t = np.eye(4, dtype=float)
                t[:3, 3] = np.asarray(tcp[:3], dtype=float) * 0.001
                self._tcp_marker_item.setTransform(_to_qmatrix(t))
                self._tcp_marker_item.show()
            else:
                self._tcp_marker_item.hide()
        self.view.update()

    def _refresh_trail(self):
        if self._trail_item is None:
            return
        if not self.trail_cb.isChecked() or len(self.trail) == 0:
            self._trail_item.hide()
        else:
            verts, colors = self.trail.segment_vertices_and_colors()
            self._trail_item.setData(pos=verts, color=colors)
            self._trail_item.show()
        if self.view is not None:
            self.view.update()

    def _record_trail_point(self, status, joints_deg):
        tcp = status.get('tcp_mm_deg')
        wobj = status.get('workobject_id')
        tool = status.get('tool_id')
        driver = status.get('driver')
        if tcp is not None and wobj in (None, 0):
            pt_m = np.asarray(tcp[:3], dtype=float) * 0.001
            source_label = 'SDK TCP (mm→m)'
        elif self.model is not None:
            pt_m = self.model.flange_transform(joints_deg)[:3, 3]
            source_label = 'FK Flange'
        else:
            return
        ctx = (driver, tool, wobj, source_label)
        self.trail.push_point(pt_m, context=ctx, source_label=source_label, valid=True)
        self._refresh_trail()

    def _on_gpu_frame_swapped(self):
        self._gpu_swap_times.append(time.monotonic())

    @staticmethod
    def _rate_from_times(buf):
        if len(buf) < 2:
            return 0.0
        span = buf[-1] - buf[0]
        return round((len(buf) - 1) / span, 1) if span > 0 else 0.0

    def render_fps(self):
        """Return measured GPU frameSwapped rate when available, else pose-loop update rate."""
        gpu = self._rate_from_times(self._gpu_swap_times)
        return gpu if gpu > 0.0 else self._rate_from_times(self._update_times)

    def render_rate_label(self):
        gpu = self._rate_from_times(self._gpu_swap_times)
        if gpu > 0.0:
            return f'{gpu:.1f} FPS'
        upd = self._rate_from_times(self._update_times)
        return f'{upd:.1f} Hz (timer)' if upd > 0.0 else '—'

    def _render_tick(self):
        if self.view is None or self.model is None or not self._pose_visible:
            return
        now = time.monotonic()
        q_vis = self.interpolator.sample(now, enabled=self.interpolation_enabled)
        if q_vis is None:
            return
        try:
            self._apply_pose(q_vis)
            self._update_times.append(now)
            self.render_stats_updated.emit(
                {
                    'render_fps': self.render_fps(),
                    'render_rate_label': self.render_rate_label(),
                    'trail_count': len(self.trail),
                    'trail_source': self.trail.source_label,
                    'discontinuities': self.interpolator.discontinuity_count,
                }
            )
        except Exception:
            pass

    def set_status(self, status):
        self._last_status = status
        connected = bool(status.get('connected'))
        if not connected or status.get('stale', True):
            self._hide_pose('Disconnected / stale telemetry • pose hidden', connected=connected)
            return

        sample_ts = status.get('host_received_at_utc')
        if sample_ts is None:
            self._hide_pose('Host receipt timestamp unavailable • pose hidden', connected=True)
            return

        joints = status.get('joints_deg')
        if joints is None:
            self._hide_pose('Joint telemetry unavailable • pose hidden', connected=True)
            return

        now = time.monotonic()
        sample_key = (sample_ts, tuple(joints) if isinstance(joints, (list, tuple)) else None)
        is_new_sample = sample_key != self._last_sample_key
        if is_new_sample:
            self._last_sample_key = sample_key
            self._last_seen = now
            ok = self.interpolator.push_sample(joints, now, connected=True, stale=False)
            if not ok:
                self._hide_pose('Invalid joint values • pose hidden', connected=True)
                return
            if self.model is not None:
                self._record_trail_point(status, joints)

        if self._last_seen is None:
            return

        if self.view is not None and self.model is not None:
            try:
                q_vis = self.interpolator.sample(now, enabled=self.interpolation_enabled)
                if q_vis is None:
                    q_vis = joints
                self._apply_pose(q_vis)
                if not self._auto_fitted_session:
                    self._auto_fitted_session = True
                    self.fit_robot()
            except Exception as exc:
                self._hide_pose(f'Pose unavailable: {exc}', connected=True)
                return

        source = 'MOCK' if status.get('driver') == 'mock' else 'SDK'
        tel_src = status.get('telemetry_source') or source.lower()
        interp_txt = 'Visual interp ON' if self.interpolation_enabled else 'Raw samples'
        tcp_note = (
            'TCP marker: pos only (Euler unverified)'
            if status.get('tcp_mm_deg') is not None and status.get('workobject_id') in (None, 0)
            else 'Flange FK frame only'
        )
        self.banner.setText(f'{source} ({tel_src}) • {interp_txt} • {tcp_note} • Host sample {sample_ts}')

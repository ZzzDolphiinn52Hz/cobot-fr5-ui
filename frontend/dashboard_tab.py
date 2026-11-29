from collections import deque
from datetime import datetime, timezone
import math
from pathlib import Path

from PySide6.QtCore import Qt, Signal
from PySide6.QtWidgets import (
    QFrame,
    QGridLayout,
    QHBoxLayout,
    QLabel,
    QPlainTextEdit,
    QProgressBar,
    QScrollArea,
    QSplitter,
    QTabWidget,
    QToolButton,
    QVBoxLayout,
    QWidget,
)

from frontend.fr5_kinematics import FR5Model
from frontend.icons import icon_size, svg_icon, svg_pixmap
from frontend.robot_view import RobotView


def _value(value):
    if value is None:
        return 'Unknown'
    if isinstance(value, bool):
        return 'Yes' if value else 'No'
    return str(value)


def _load_joint_limits_deg():
    try:
        urdf = Path(__file__).resolve().parents[1] / 'assets/fairino_description/urdf/fairino5_v6.urdf'
        model = FR5Model(urdf)
        return [
            (round(math.degrees(lim[0]), 1), round(math.degrees(lim[1]), 1)) if lim else None
            for lim in model.joint_limits_rad
        ]
    except Exception:
        return [None] * 6


class DashboardTab(QWidget):
    refresh_requested = Signal()
    connect_requested = Signal()
    perf_updated = Signal(dict)

    def __init__(self, app_config=None, enable_gl=True):
        super().__init__()
        cfg = dict(app_config or {})
        self._joint_limits_deg = _load_joint_limits_deg()
        self._app_events = deque(maxlen=40)
        self._last_conn_state = None
        self._last_stale_state = None
        self._diag_expanded = False
        self._last_perf = {
            'skipped_polls': 0,
            'render_rate_label': '—',
            'sample_rate_hz': None,
            'read_duration_ms': None,
            'telemetry_source': 'Unknown',
            'controller_freshness': 'unknown',
        }

        outer = QVBoxLayout(self)
        outer.setContentsMargins(0, 0, 0, 0)
        outer.setSpacing(12)

        # 4 Compact Status Cards (no duplicate connection state here)
        cards = QHBoxLayout()
        cards.setSpacing(12)
        outer.addLayout(cards)
        self.cards = {}
        card_specs = [
            ('Robot state', 'cpu', 'Current controller motion/program state'),
            ('Servo / motion', 'check_circle', 'Drive enable and motion-done flags'),
            ('Controller fault', 'alert_triangle', 'Main / sub error codes reported by controller'),
            ('Active frame', 'axes', 'Active Tool ID / Workobject ID'),
        ]
        for title, icon_name, tip in card_specs:
            tile = QFrame()
            tile.setObjectName('statusCard')
            tile.setToolTip(tip)
            hl = QHBoxLayout(tile)
            hl.setContentsMargins(12, 8, 12, 8)
            hl.setSpacing(10)

            ico = QLabel()
            ico.setPixmap(svg_pixmap(icon_name, '#087FC1', 20))
            hl.addWidget(ico)

            tv = QVBoxLayout()
            tv.setSpacing(1)
            cap = QLabel(title)
            cap.setObjectName('metricCaption')
            tv.addWidget(cap)
            val = QLabel('Unknown')
            val.setObjectName('cardValue')
            tv.addWidget(val)
            hl.addLayout(tv, 1)

            self.cards[title] = val
            cards.addWidget(tile, 1)

        # Main Responsive Splitter (~62-65% 3D Viewport / ~35-38% Telemetry + Diagnostics)
        self.splitter = QSplitter(Qt.Orientation.Horizontal)
        outer.addWidget(self.splitter, 1)

        # Left: Live 3D Digital Twin Card
        left = QFrame()
        left.setObjectName('panel')
        left.setMinimumWidth(480)
        lv = QVBoxLayout(left)
        lv.setContentsMargins(12, 10, 12, 10)
        lv.setSpacing(8)

        vp_head = QHBoxLayout()
        title_lbl = QLabel('Live 3D Digital Twin')
        title_lbl.setObjectName('sectionTitle')
        vp_head.addWidget(title_lbl)
        vp_head.addStretch()
        self.trail_badge = QLabel('Trail: 0')
        self.trail_badge.setObjectName('muted')
        vp_head.addWidget(self.trail_badge)
        lv.addLayout(vp_head)

        self.robot_view = RobotView(
            render_hz=cfg.get('render_hz', 60),
            interpolation_enabled=cfg.get('interpolation_enabled', True),
            trail_max_samples=cfg.get('trail_max_samples', 300),
            stale_after_sec=max(3.5, float(cfg.get('stale_after_sec', 3.0)) + 0.5),
            enable_gl=enable_gl,
        )
        self.robot_view.render_stats_updated.connect(self._on_render_stats)
        self.robot_view.connect_requested.connect(self.connect_requested)
        self.robot_view.expand_toggled.connect(self._on_expand_toggled)
        lv.addWidget(self.robot_view, 1)
        self.splitter.addWidget(left)

        # Right: Telemetry + Collapsible Diagnostics Panel
        self.right_panel = QWidget()
        self.right_panel.setMinimumWidth(340)
        rv_layout = QVBoxLayout(self.right_panel)
        rv_layout.setContentsMargins(0, 0, 0, 0)
        rv_layout.setSpacing(10)

        # Telemetry Card
        tel_card = QFrame()
        tel_card.setObjectName('panel')
        tl = QVBoxLayout(tel_card)
        tl.setContentsMargins(12, 10, 12, 10)
        tl.setSpacing(8)

        tel_head = QHBoxLayout()
        tel_title = QLabel('Telemetry')
        tel_title.setObjectName('sectionTitle')
        tel_head.addWidget(tel_title)
        tel_head.addStretch()
        self.summary = QLabel('Disconnected — STALE / UNAVAILABLE')
        self.summary.setObjectName('muted')
        tel_head.addWidget(self.summary)
        tl.addLayout(tel_head)

        self.tel_tabs = QTabWidget()
        self.tel_tabs.setObjectName('telemetryTabs')
        tl.addWidget(self.tel_tabs, 1)

        # Tab 1: Joints (tabular rows with URDF limit bar + fixed-width degree numbers)
        self.joints = {}
        self._joint_bars = []
        joints_scroll = QScrollArea()
        joints_scroll.setWidgetResizable(True)
        joints_body = QWidget()
        jl = QVBoxLayout(joints_body)
        jl.setContentsMargins(0, 2, 0, 0)
        jl.setSpacing(4)

        for i in range(6):
            row_card = QFrame()
            row_card.setObjectName('metricTile')
            rl = QHBoxLayout(row_card)
            rl.setContentsMargins(10, 4, 10, 4)
            rl.setSpacing(8)

            j_lbl = QLabel(f'J{i + 1}')
            j_lbl.setObjectName('sectionTitle')
            j_lbl.setFixedWidth(26)
            rl.addWidget(j_lbl)

            lim = self._joint_limits_deg[i]
            bar_col = QVBoxLayout()
            bar_col.setSpacing(2)
            bar = QProgressBar()
            bar.setObjectName('jointLimitBar')
            bar.setTextVisible(False)
            if lim is not None:
                bar.setRange(int(round(lim[0] * 10)), int(round(lim[1] * 10)))
                bar.setValue(0)
                lim_txt = f'URDF [{lim[0]:+.0f}°, {lim[1]:+.0f}°]'
            else:
                bar.setRange(0, 100)
                bar.setValue(0)
                lim_txt = 'URDF limits unknown'
            bar_col.addWidget(bar)
            lim_lbl = QLabel(lim_txt)
            lim_lbl.setObjectName('muted')
            bar_col.addWidget(lim_lbl)
            rl.addLayout(bar_col, 1)
            self._joint_bars.append((bar, lim))

            val_lbl = QLabel('N/A')
            val_lbl.setObjectName('metricValue')
            val_lbl.setAlignment(Qt.AlignmentFlag.AlignRight | Qt.AlignmentFlag.AlignVCenter)
            val_lbl.setMinimumWidth(78)
            rl.addWidget(val_lbl)
            unit_lbl = QLabel('deg')
            unit_lbl.setObjectName('muted')
            unit_lbl.setFixedWidth(24)
            rl.addWidget(unit_lbl)

            self.joints[f'J{i + 1}'] = val_lbl
            jl.addWidget(row_card)

        joints_note = QLabel('Raw sample values (never interpolated) • URDF limits')
        joints_note.setObjectName('muted')
        joints_note.setWordWrap(True)
        jl.addWidget(joints_note)
        jl.addStretch()
        joints_scroll.setWidget(joints_body)
        self.tel_tabs.addTab(joints_scroll, 'Joints')

        # Tab 2: TCP Pose (X/Y/Z mm, Rx/Ry/Rz deg, Tool ID, Workobject ID)
        self.tcp = {}
        tcp_scroll = QScrollArea()
        tcp_scroll.setWidgetResizable(True)
        tcp_body = QWidget()
        tcp_v = QVBoxLayout(tcp_body)
        tcp_v.setContentsMargins(0, 4, 0, 0)
        tcp_v.setSpacing(8)
        tcp_grid = QGridLayout()
        tcp_grid.setSpacing(8)
        tcp_names = ['X (mm)', 'Y (mm)', 'Z (mm)', 'Rx (deg)', 'Ry (deg)', 'Rz (deg)']
        for idx, name in enumerate(tcp_names):
            tile = QFrame()
            tile.setObjectName('metricTile')
            il = QVBoxLayout(tile)
            il.setContentsMargins(10, 7, 10, 7)
            il.setSpacing(2)
            cap = QLabel(name)
            cap.setObjectName('metricCaption')
            il.addWidget(cap)
            val = QLabel('N/A')
            val.setObjectName('metricValue')
            val.setAlignment(Qt.AlignmentFlag.AlignRight | Qt.AlignmentFlag.AlignVCenter)
            il.addWidget(val)
            self.tcp[name] = val
            tcp_grid.addWidget(tile, idx // 2, idx % 2)
        tcp_v.addLayout(tcp_grid)

        frame_grid = QGridLayout()
        frame_grid.setSpacing(8)
        self.tcp_frame_labels = {}
        for idx, fname in enumerate(('Tool ID', 'Workobject ID')):
            tile = QFrame()
            tile.setObjectName('metricTile')
            il = QVBoxLayout(tile)
            il.setContentsMargins(10, 7, 10, 7)
            il.setSpacing(2)
            cap = QLabel(fname)
            cap.setObjectName('metricCaption')
            il.addWidget(cap)
            val = QLabel('Unknown')
            val.setObjectName('stateValue')
            il.addWidget(val)
            self.tcp_frame_labels[fname] = val
            frame_grid.addWidget(tile, 0, idx)
        tcp_v.addLayout(frame_grid)
        tcp_note = QLabel('TCP orientation Euler convention is not yet hardware-verified; 3D TCP marker shows position only.')
        tcp_note.setObjectName('muted')
        tcp_note.setWordWrap(True)
        tcp_v.addWidget(tcp_note)
        tcp_v.addStretch()
        tcp_scroll.setWidget(tcp_body)
        self.tel_tabs.addTab(tcp_scroll, 'TCP Pose')

        # Tab 3: System State (clean 2-column grid, no nested GroupBoxes)
        self.states = {}
        state_scroll = QScrollArea()
        state_scroll.setWidgetResizable(True)
        state_body = QWidget()
        sv = QVBoxLayout(state_body)
        sv.setContentsMargins(0, 4, 0, 0)
        s_grid = QGridLayout()
        s_grid.setSpacing(8)
        state_names = [
            'Robot mode',
            'Robot state',
            'Program state',
            'Enabled',
            'Motion complete',
            'Main / sub error',
            'Emergency stop',
            'Collision',
            'Safety stop SI0 / SI1',
            'Data age',
            'Host receipt (UTC)',
            'Controller freshness',
            'End-to-end latency',
            'Telemetry source',
        ]
        for idx, name in enumerate(state_names):
            tile = QFrame()
            tile.setObjectName('metricTile')
            il = QVBoxLayout(tile)
            il.setContentsMargins(10, 6, 10, 6)
            il.setSpacing(2)
            cap = QLabel(name)
            cap.setObjectName('metricCaption')
            il.addWidget(cap)
            val = QLabel('Unknown')
            val.setObjectName('stateValue')
            val.setWordWrap(True)
            il.addWidget(val)
            self.states[name] = val
            s_grid.addWidget(tile, idx // 2, idx % 2)
        s_grid.setColumnStretch(0, 1)
        s_grid.setColumnStretch(1, 1)
        sv.addLayout(s_grid)
        sv.addStretch()
        state_scroll.setWidget(state_body)
        self.tel_tabs.addTab(state_scroll, 'System State')

        rv_layout.addWidget(tel_card, 3)

        # Collapsible Compact Diagnostics & App Event Card
        self.diag_card = QFrame()
        self.diag_card.setObjectName('panel')
        dl = QVBoxLayout(self.diag_card)
        dl.setContentsMargins(12, 8, 12, 8)
        dl.setSpacing(6)

        dh = QHBoxLayout()
        self.diag_title = QLabel('Diagnostics & Events')
        self.diag_title.setObjectName('sectionTitle')
        dh.addWidget(self.diag_title)
        self.diag_badge = QLabel('0 controller notes')
        self.diag_badge.setObjectName('muted')
        dh.addWidget(self.diag_badge)
        dh.addStretch()
        self.diag_toggle_btn = QToolButton()
        self.diag_toggle_btn.setObjectName('vpToolBtn')
        self.diag_toggle_btn.setIcon(svg_icon('chevron_up', '#172B43', 15))
        self.diag_toggle_btn.setIconSize(icon_size(15))
        self.diag_toggle_btn.setText('Expand')
        self.diag_toggle_btn.setToolButtonStyle(Qt.ToolButtonStyle.ToolButtonTextBesideIcon)
        self.diag_toggle_btn.setToolTip('Expand or collapse diagnostics and host event log')
        self.diag_toggle_btn.clicked.connect(self._toggle_diag)
        dh.addWidget(self.diag_toggle_btn)
        dl.addLayout(dh)

        self.diagnostics = QLabel('No diagnostics')
        self.diagnostics.setObjectName('muted')
        self.diagnostics.setWordWrap(True)
        dl.addWidget(self.diagnostics)

        self.event_log = QPlainTextEdit()
        self.event_log.setObjectName('logView')
        self.event_log.setReadOnly(True)
        self.event_log.setMaximumHeight(74)
        dl.addWidget(self.event_log)

        rv_layout.addWidget(self.diag_card, 0)
        self.splitter.addWidget(self.right_panel)
        self.splitter.setStretchFactor(0, 13)
        self.splitter.setStretchFactor(1, 8)
        self.splitter.setSizes([760, 440])
        self.splitter.setChildrenCollapsible(False)

    def _toggle_diag(self):
        self._diag_expanded = not self._diag_expanded
        if self._diag_expanded:
            self.event_log.setMaximumHeight(220)
            self.diag_toggle_btn.setText('Collapse')
            self.diag_toggle_btn.setIcon(svg_icon('chevron_down', '#172B43', 15))
        else:
            self.event_log.setMaximumHeight(74)
            self.diag_toggle_btn.setText('Expand')
            self.diag_toggle_btn.setIcon(svg_icon('chevron_up', '#172B43', 15))

    def _on_expand_toggled(self, expanded):
        self.right_panel.setVisible(not expanded)

    def record_app_event(self, message):
        ts = datetime.now(timezone.utc).strftime('%H:%M:%S')
        self._app_events.appendleft(f'[APP {ts}] {message}')
        self._refresh_log_view()

    def _refresh_log_view(self, ctrl_lines=()):
        items = [f'[CTRL] {line}' for line in ctrl_lines]
        items.extend(self._app_events)
        self.event_log.setPlainText('\n'.join(items[:25]) if items else 'No host events recorded.')

    def _on_render_stats(self, stats):
        self._last_perf['render_rate_label'] = stats.get('render_rate_label', '—')
        trail_n = stats.get('trail_count', 0)
        trail_src = stats.get('trail_source', 'none')
        self.trail_badge.setText(f'Trail: {trail_n} ({trail_src})' if trail_n else 'Trail: 0')
        self.perf_updated.emit(dict(self._last_perf))

    @staticmethod
    def _set_card_severity(label, severity):
        if label.property('severity') != severity:
            label.setProperty('severity', severity)
            label.style().unpolish(label)
            label.style().polish(label)

    def render(self, status, perf=None, **_):
        connected = bool(status.get('connected', False))
        stale = bool(status.get('stale', True))
        if connected != self._last_conn_state:
            self.record_app_event('Connected' if connected else 'Disconnected')
            self._last_conn_state = connected
        if connected and stale != self._last_stale_state:
            if stale:
                self.record_app_event('Telemetry marked stale / unavailable')
            self._last_stale_state = stale

        state_txt = 'Connected' if connected else 'Disconnected'
        if stale:
            state_txt += ' — STALE / UNAVAILABLE'
        self.summary.setText(f"{status.get('driver', 'unknown')} | {state_txt}")
        self.robot_view.set_status(status)

        # Raw actual joint telemetry (never interpolated)
        joints = status.get('joints_deg')
        valid_pose = connected and not stale and joints is not None
        for i in range(6):
            bar, lim = self._joint_bars[i]
            if not valid_pose:
                self.joints[f'J{i + 1}'].setText('N/A')
                bar.setValue(0)
            else:
                deg = float(joints[i])
                self.joints[f'J{i + 1}'].setText(f'{deg:.3f}')
                if lim is not None:
                    clamped = max(lim[0], min(lim[1], deg))
                    bar.setValue(int(round(clamped * 10)))

        # TCP Pose & Frames
        tcp = status.get('tcp_mm_deg') if (connected and not stale) else None
        for i, key in enumerate(self.tcp):
            self.tcp[key].setText('N/A' if tcp is None else f'{tcp[i]:.3f}')
        self.tcp_frame_labels['Tool ID'].setText(_value(status.get('tool_id')))
        self.tcp_frame_labels['Workobject ID'].setText(_value(status.get('workobject_id')))

        main_err = status.get('main_error_code')
        sub_err = status.get('sub_error_code')
        err_text = None if main_err is None else f'{main_err} / {sub_err}'
        frame_text = None if status.get('tool_id') is None else f"T{status['tool_id']} / W{status.get('workobject_id')}"
        servo_text = (
            None
            if status.get('enabled') is None and status.get('motion_complete') is None
            else f"En: {_value(status.get('enabled'))} • Done: {_value(status.get('motion_complete'))}"
        )

        self.cards['Robot state'].setText(_value(status.get('robot_state')))
        self.cards['Servo / motion'].setText(_value(servo_text))
        self.cards['Controller fault'].setText(_value(err_text))
        self.cards['Active frame'].setText(_value(frame_text))

        if main_err not in (None, 0) or sub_err not in (None, 0):
            self._set_card_severity(self.cards['Controller fault'], 'error')
        elif main_err == 0 and sub_err == 0:
            self._set_card_severity(self.cards['Controller fault'], 'ok')
        else:
            self._set_card_severity(self.cards['Controller fault'], 'normal')

        state_values = {
            'Robot mode': status.get('robot_mode'),
            'Robot state': status.get('robot_state'),
            'Program state': status.get('program_state'),
            'Enabled': status.get('enabled'),
            'Motion complete': status.get('motion_complete'),
            'Main / sub error': err_text,
            'Emergency stop': status.get('emergency_stop'),
            'Collision': status.get('collision_detected'),
            'Safety stop SI0 / SI1': None if status.get('safety_stop0') is None else f"{_value(status['safety_stop0'])} / {_value(status['safety_stop1'])}",
            'Data age': None if status.get('data_age_sec') is None else f"{status['data_age_sec']:.3f} s",
            'Host receipt (UTC)': status.get('host_received_at_utc'),
            'Controller freshness': status.get('controller_freshness'),
            'End-to-end latency': status.get('end_to_end_latency'),
            'Telemetry source': status.get('telemetry_source'),
        }
        for key, value in state_values.items():
            self.states[key].setText(_value(value))

        # Performance updates pushed to MainWindow status bar
        if perf:
            self._last_perf.update(perf)
        if status.get('sample_rate_hz') is not None:
            self._last_perf['sample_rate_hz'] = status.get('sample_rate_hz')
        if status.get('read_duration_ms') is not None:
            self._last_perf['read_duration_ms'] = status.get('read_duration_ms')
        self._last_perf['telemetry_source'] = status.get('telemetry_source') or 'Unknown'
        self._last_perf['controller_freshness'] = status.get('controller_freshness') or 'unknown'
        self._last_perf['render_rate_label'] = self.robot_view.render_rate_label()
        self.perf_updated.emit(dict(self._last_perf))

        lines = list(status.get('diagnostics') or ())
        note = status.get('note')
        self.diagnostics.setText(note if note else ('Controller diagnostics available below.' if lines else 'No diagnostics'))
        self.diag_badge.setText(f'{len(lines)} controller notes')
        self._refresh_log_view(lines)

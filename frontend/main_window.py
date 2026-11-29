import time
from concurrent.futures import ThreadPoolExecutor

from PySide6.QtCore import Qt, QTimer
from PySide6.QtWidgets import (
    QFrame,
    QHBoxLayout,
    QLabel,
    QListWidget,
    QListWidgetItem,
    QMainWindow,
    QMessageBox,
    QPushButton,
    QSizePolicy,
    QTabWidget,
    QVBoxLayout,
    QWidget,
)

from frontend.dashboard_tab import DashboardTab
from frontend.gripper_tab import GripperTab
from frontend.icons import icon_size, svg_icon, svg_pixmap
from frontend.mcp_tab import McpTab
from frontend.motion_tab import MotionTab
from frontend.teach_tab import TeachTab


class MainWindow(QMainWindow):
    def __init__(self, service, driver_name, app_config=None, enable_gl=True):
        super().__init__()
        self.service = service
        self.driver_name = driver_name
        self.app_config = dict(app_config or {})
        self.telemetry_hz = max(1, min(20, int(self.app_config.get('telemetry_hz', 10))))
        self.slow_status_hz = max(0.5, min(2.0, float(self.app_config.get('slow_status_hz', 1.0))))
        self.effective_hz = float(self.telemetry_hz)

        self.executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix='robot-service')
        self.future = None
        self.future_kind = None
        self._queued_action = None
        self.pending = None
        self.last_status = None

        now = time.monotonic()
        self.next_poll = now
        self.next_slow_poll = now
        self.skipped_polls = 0
        self._consecutive_errors = 0
        self._consecutive_slow_reads = 0
        self._rate_degraded = False

        self.setWindowTitle('FR5 Control Center — Phase 2.3')
        self.resize(1380, 860)
        self.setMinimumSize(1020, 660)

        root = QWidget()
        root.setObjectName('appRoot')
        self.setCentralWidget(root)
        shell = QHBoxLayout(root)
        shell.setContentsMargins(0, 0, 0, 0)
        shell.setSpacing(0)

        # Sidebar with logo, SVG nav items, and version footer
        sidebar = QFrame()
        sidebar.setObjectName('sidebar')
        sidebar.setFixedWidth(196)
        nav_layout = QVBoxLayout(sidebar)
        nav_layout.setContentsMargins(12, 16, 12, 12)
        nav_layout.setSpacing(10)

        brand_row = QHBoxLayout()
        brand_row.setSpacing(8)
        logo_lbl = QLabel()
        logo_lbl.setPixmap(svg_pixmap('robot_logo', '#087FC1', 26))
        brand_row.addWidget(logo_lbl)
        brand_txt = QVBoxLayout()
        brand_txt.setSpacing(0)
        brand = QLabel('FR5 Control Center')
        brand.setObjectName('brand')
        sub = QLabel('Industrial Digital Twin')
        sub.setObjectName('eyebrow')
        brand_txt.addWidget(brand)
        brand_txt.addWidget(sub)
        brand_row.addLayout(brand_txt, 1)
        nav_layout.addLayout(brand_row)

        div_top = QFrame()
        div_top.setObjectName('sidebarDivider')
        div_top.setFixedHeight(1)
        nav_layout.addWidget(div_top)

        self.nav = QListWidget()
        self.nav.setObjectName('navigation')
        self.nav.setHorizontalScrollBarPolicy(Qt.ScrollBarPolicy.ScrollBarAlwaysOff)
        self.nav.setIconSize(icon_size(18))
        self.nav.setSpacing(2)
        nav_layout.addWidget(self.nav, 1)

        div_bot = QFrame()
        div_bot.setObjectName('sidebarDivider')
        div_bot.setFixedHeight(1)
        nav_layout.addWidget(div_bot)

        footer = QLabel('Version 2.3.0 • Phase 2.3\nFAIRINO FR5  •  SDK / MCP')
        footer.setObjectName('muted')
        nav_layout.addWidget(footer)
        shell.addWidget(sidebar)

        # Right Workspace Shell: Unified Header + Safety Strip + Tab Pages + Performance Status Bar
        workspace = QWidget()
        shell.addWidget(workspace, 1)
        w_layout = QVBoxLayout(workspace)
        w_layout.setContentsMargins(0, 0, 0, 0)
        w_layout.setSpacing(0)

        # Unified Top Header Bar (2 compact rows inside one white bar for 125%/150% DPI safety)
        top_header = QFrame()
        top_header.setObjectName('topHeader')
        hl_outer = QVBoxLayout(top_header)
        hl_outer.setContentsMargins(14, 8, 14, 8)
        hl_outer.setSpacing(6)

        hl = QHBoxLayout()
        hl.setSpacing(8)
        self.page_title = QLabel('Dashboard')
        self.page_title.setObjectName('pageTitle')
        hl.addWidget(self.page_title)

        robot_badge = QLabel('FR5')
        robot_badge.setObjectName('robotBadge')
        robot_badge.setToolTip('FAIRINO FR5 6-DOF Cobot')
        hl.addWidget(robot_badge)

        mode_txt = 'MOCK — NO PHYSICAL MOTION' if driver_name == 'mock' else 'FAIRINO — READ ONLY'
        self.mode_banner = QLabel(mode_txt)
        self.mode_banner.setObjectName('modeBanner')
        hl.addWidget(self.mode_banner)

        hl.addStretch()

        self.connect_btn = self._button(hl, 'Connect', lambda: self.submit(self.service.connect, kind='connect'), icon_name='power', primary=True)
        self.disconnect_btn = self._button(hl, 'Disconnect', lambda: self.submit(self.service.disconnect, kind='disconnect'), icon_name='link')
        self.refresh_btn = self._button(hl, 'Refresh', self.refresh, icon_name='refresh')
        hl_outer.addLayout(hl)

        sub_hl = QHBoxLayout()
        sub_hl.setSpacing(6)
        self.connection = QLabel('Disconnected')
        self.connection.setObjectName('statusPill')
        self.connection.setProperty('state', 'disconnected')
        sub_hl.addWidget(self.connection)

        self.ip_pill = QLabel('Mock Sim')
        self.ip_pill.setObjectName('infoPill')
        self.ip_pill.setToolTip('Controller IP address or local mock simulation')
        sub_hl.addWidget(self.ip_pill)

        self.mode_pill = QLabel('Mode: Unknown')
        self.mode_pill.setObjectName('infoPill')
        sub_hl.addWidget(self.mode_pill)
        sub_hl.addStretch()
        hl_outer.addLayout(sub_hl)
        w_layout.addWidget(top_header)

        # Compact Non-Intrusive Safety / Read-Only Notice Strip
        safety_bar = QFrame()
        safety_bar.setObjectName('safetyBar')
        sb_layout = QHBoxLayout(safety_bar)
        sb_layout.setContentsMargins(16, 5, 16, 5)
        sb_layout.setSpacing(8)
        s_ico = QLabel()
        s_ico.setPixmap(svg_pixmap('shield_alert', '#B45309', 15))
        sb_layout.addWidget(s_ico)
        safety = QLabel(
            'READ-ONLY HMI • Software diagnostics and 3D visualization are not safety-rated. Physical emergency stop and safety systems are independent.'
        )
        safety.setWordWrap(True)
        safety.setObjectName('safetyNote')
        sb_layout.addWidget(safety, 1)
        w_layout.addWidget(safety_bar)

        # Main Page Content
        content_wrap = QWidget()
        c_layout = QVBoxLayout(content_wrap)
        c_layout.setContentsMargins(16, 12, 16, 12)
        c_layout.setSpacing(0)

        self.tabs = QTabWidget()
        self.tabs.setObjectName('mainTabs')
        self.tabs.tabBar().hide()
        c_layout.addWidget(self.tabs, 1)

        self.dashboard_tab = DashboardTab(app_config=self.app_config, enable_gl=enable_gl)
        self.motion_tab = MotionTab()
        self.teach_tab = TeachTab()
        self.gripper_tab = GripperTab()
        self.mcp_tab = McpTab()

        nav_items = [
            ('Dashboard', 'dashboard', self.dashboard_tab),
            ('Motion', 'motion', self.motion_tab),
            ('Teach Point', 'teach', self.teach_tab),
            ('Gripper', 'gripper', self.gripper_tab),
            ('AI / MCP', 'mcp', self.mcp_tab),
        ]
        for title, ico_name, tab in nav_items:
            self.tabs.addTab(tab, title)
            item = QListWidgetItem(svg_icon(ico_name, '#475569', 18, active_color='#FFFFFF'), title)
            self.nav.addItem(item)

        self.nav.currentRowChanged.connect(self.tabs.setCurrentIndex)
        self.tabs.currentChanged.connect(self.nav.setCurrentRow)
        self.tabs.currentChanged.connect(lambda index: self.page_title.setText(self.tabs.tabText(index)))
        self.nav.setCurrentRow(0)
        w_layout.addWidget(content_wrap, 1)

        # Bottom Performance Status Bar
        perf_bar = QFrame()
        perf_bar.setObjectName('perfStatusBar')
        pl = QHBoxLayout(perf_bar)
        pl.setContentsMargins(16, 6, 16, 6)
        pl.setSpacing(10)

        self.message = QLabel('Ready')
        self.message.setObjectName('statusMessage')
        self.message.setSizePolicy(QSizePolicy.Policy.Ignored, QSizePolicy.Policy.Preferred)
        pl.addWidget(self.message, 1)

        self.perf_labels = {}
        for key, text, tip in [
            ('sample_rate', 'Sample: — Hz', 'Measured host telemetry sample rate'),
            ('render_rate', 'Render: —', 'Measured viewport swap rate or timer update rate'),
            ('read_dur', 'Read: — ms', 'Latest SDK/driver read duration'),
            ('skipped', 'Skipped: 0', 'Coalesced polls skipped while worker was busy'),
            ('source', 'Source: —', 'Active telemetry source (cnde_cache, xmlrpc, mock)'),
            ('freshness', 'Freshness: unknown', 'Controller packet freshness (not exposed by verified SDK API)'),
        ]:
            lbl = QLabel(text)
            lbl.setObjectName('perfMetric')
            lbl.setToolTip(tip)
            pl.addWidget(lbl)
            self.perf_labels[key] = lbl
        w_layout.addWidget(perf_bar)

        self.dashboard_tab.refresh_requested.connect(self.refresh)
        self.dashboard_tab.connect_requested.connect(lambda: self.submit(self.service.connect, kind='connect'))
        self.dashboard_tab.perf_updated.connect(self._on_perf_updated)
        self.motion_tab.request_command.connect(self.request_command)
        self.gripper_tab.request_command.connect(self.request_command)
        self.mcp_tab.decision_requested.connect(self.decide)
        self.mcp_tab.cancel_requested.connect(lambda: self.submit(self.service.cancel_pending, kind='request'))
        self.teach_tab.capture_requested.connect(
            lambda name, overwrite: self.submit(self.service.capture_position, name, overwrite, kind='position_change')
        )
        self.teach_tab.delete_requested.connect(lambda name: self.submit(self.service.delete_position, name, kind='position_change'))
        self.teach_tab.refresh_requested.connect(self.refresh_positions)

        self.timer = QTimer(self)
        self.timer.timeout.connect(self.tick)
        self.timer.start(20)

        self.render({'driver': driver_name, 'connected': False, 'stale': True})
        self.update_controls()

    @staticmethod
    def _button(row, text, callback, icon_name=None, primary=False):
        button = QPushButton(text)
        if icon_name:
            ico_color = '#FFFFFF' if primary else '#172B43'
            button.setIcon(svg_icon(icon_name, ico_color, 15))
            button.setIconSize(icon_size(15))
        if primary:
            button.setProperty('primary', True)
        button.clicked.connect(lambda _checked=False: callback())
        row.addWidget(button)
        return button

    def _is_ui_busy(self):
        """Routine background status polls must not disable/flicker header or tab buttons."""
        return (self.future is not None and self.future_kind != 'status') or (self._queued_action is not None)

    def submit(self, fn, *args, kind='operation'):
        if self.future is not None:
            # Queue a single user action if only a routine status poll is currently in flight.
            if kind != 'status' and self.future_kind == 'status' and self._queued_action is None:
                self._queued_action = (fn, args, kind)
                self.update_controls()
                return True
            return False
        self.future = self.executor.submit(fn, *args)
        self.future_kind = kind
        if kind != 'status':
            self.update_controls()
        return True

    def refresh(self):
        self._rate_degraded = False
        self._consecutive_errors = 0
        self._consecutive_slow_reads = 0
        self.effective_hz = float(self.telemetry_hz)
        return self.submit(self.service.get_status, False, kind='status')

    def poll_status(self):
        now = time.monotonic()
        use_fast = now < self.next_slow_poll
        if not use_fast:
            self.next_slow_poll = now + (1.0 / self.slow_status_hz)
        return self.submit(self.service.get_status, use_fast, kind='status')

    def refresh_positions(self):
        return self.submit(self.service.list_positions, self.driver_name, kind='positions')

    def request_command(self, command):
        return self.submit(self.service.request, command, 'Qt', kind='request')

    def decide(self, approved):
        if not self.pending:
            return
        request = self.pending.copy()
        if approved:
            answer = QMessageBox.question(
                self,
                'Confirm simulation command',
                f"Approve {request['command']} from {request['source']}? This is mock mode only.",
            )
            if answer != QMessageBox.StandardButton.Yes:
                return
        self.submit(self.service.decide, request['id'], approved, kind='request')

    def _on_perf_updated(self, perf):
        sr = perf.get('sample_rate_hz')
        sr_txt = f'{sr:.1f} Hz' if isinstance(sr, (int, float)) else '— Hz'
        rd = perf.get('read_duration_ms')
        rd_txt = f'{rd:.1f} ms' if isinstance(rd, (int, float)) else '— ms'
        self.perf_labels['sample_rate'].setText(f'Sample: {sr_txt}')
        self.perf_labels['render_rate'].setText(f"Render: {perf.get('render_rate_label', '—')}")
        self.perf_labels['read_dur'].setText(f'Read: {rd_txt}')
        self.perf_labels['skipped'].setText(f"Skipped: {perf.get('skipped_polls', self.skipped_polls)}")
        self.perf_labels['source'].setText(f"Source: {perf.get('telemetry_source', '—')}")
        self.perf_labels['freshness'].setText(f"Freshness: {perf.get('controller_freshness', 'unknown')}")

    def _set_connection_pill(self, connected, stale):
        if connected and not stale:
            state_key, text = 'connected', 'Connected'
        elif connected and stale:
            state_key, text = 'stale', 'Connected • Stale'
        else:
            state_key, text = 'disconnected', 'Disconnected'
        self.connection.setText(text)
        if self.connection.property('state') != state_key:
            self.connection.setProperty('state', state_key)
            self.connection.style().unpolish(self.connection)
            self.connection.style().polish(self.connection)

    def render(self, status):
        self.last_status = status
        self.pending = status.get('pending')
        connected = bool(status.get('connected', False))
        stale = bool(status.get('stale', True))
        self._set_connection_pill(connected, stale)

        ip = status.get('controller_ip') or ('Mock Sim' if status.get('driver', self.driver_name) == 'mock' else 'IP: N/A')
        self.ip_pill.setText(str(ip))
        self.mode_pill.setText(f"Mode: {status.get('robot_mode') or 'Unknown'}")

        idle = not self._is_ui_busy()
        self.connect_btn.setEnabled(idle and not connected)
        self.disconnect_btn.setEnabled(idle and connected)
        self.refresh_btn.setEnabled(idle)

        perf = {
            'skipped_polls': self.skipped_polls,
            'sample_rate_hz': status.get('sample_rate_hz'),
            'read_duration_ms': status.get('read_duration_ms'),
        }
        for tab in (self.dashboard_tab, self.motion_tab, self.teach_tab, self.gripper_tab, self.mcp_tab):
            tab.render(status, busy=not idle, perf=perf)

    def update_controls(self, render_tabs=True):
        idle = not self._is_ui_busy()
        status = self.last_status or {'driver': self.driver_name}
        connected = bool(status.get('connected', False))
        self.connect_btn.setEnabled(idle and not connected)
        self.disconnect_btn.setEnabled(idle and (connected or self.last_status is None))
        self.refresh_btn.setEnabled(idle)
        if render_tabs and self.last_status:
            self.render(self.last_status)

    def _poll_interval(self):
        connected = bool((self.last_status or {}).get('connected'))
        if not connected:
            return 1.0
        return 1.0 / max(1.0, self.effective_hz)

    def _evaluate_rate_health(self, status):
        if not status.get('connected'):
            self._consecutive_errors = 0
            self._consecutive_slow_reads = 0
            self._rate_degraded = False
            self.effective_hz = float(self.telemetry_hz)
            return
        if status.get('stale'):
            self._consecutive_errors += 1
        else:
            self._consecutive_errors = 0

        rd = status.get('read_duration_ms')
        if rd is not None and rd > 250.0:
            self._consecutive_slow_reads += 1
        else:
            self._consecutive_slow_reads = 0

        if not self._rate_degraded and (self._consecutive_errors >= 5 or self._consecutive_slow_reads >= 5):
            self._rate_degraded = True
            self.effective_hz = 1.0
            msg = 'Telemetry rate reverted to 1 Hz due to repeated slow/stale reads.'
            self.message.setText(msg)
            self.dashboard_tab.record_app_event(msg)

    def tick(self):
        now = time.monotonic()
        if self.future is not None and self.future.done():
            future, kind = self.future, self.future_kind
            self.future = None
            self.future_kind = None
            try:
                result = future.result()
                if kind == 'status':
                    self._evaluate_rate_health(result)
                    self.render(result)
                elif kind == 'positions':
                    self.teach_tab.set_positions(result)
                elif kind == 'position_change':
                    self.message.setText('Local position storage updated')
                    self.dashboard_tab.record_app_event('Local position storage updated')
                    self.refresh_positions()
                elif kind == 'request':
                    msg = f"Request: {(result or {}).get('state', 'updated')} {(result or {}).get('detail', '')}"
                    self.message.setText(msg)
                    self.dashboard_tab.record_app_event(msg)
                elif kind == 'connect':
                    self._consecutive_errors = 0
                    self._consecutive_slow_reads = 0
                    self._rate_degraded = False
                    self.effective_hz = float(self.telemetry_hz)
                    self.message.setText('Connected')
                    self.dashboard_tab.record_app_event('Connection opened')
                    self.next_poll = now
                    self.next_slow_poll = now
                elif kind == 'disconnect':
                    self.message.setText('Disconnected')
                    self.dashboard_tab.record_app_event('Connection closed')
                    self.next_poll = now
                else:
                    self.message.setText('Operation completed')
            except Exception as exc:
                self.message.setText(str(exc))
                self.dashboard_tab.record_app_event(f'Error ({kind}): {exc}')
                if kind == 'status':
                    self._consecutive_errors += 1
                    if not self._rate_degraded and self._consecutive_errors >= 5:
                        self._rate_degraded = True
                        self.effective_hz = 1.0
                    self._set_connection_pill(False, True)
            self.next_poll = now + self._poll_interval()
            if self._queued_action is not None:
                q_fn, q_args, q_kind = self._queued_action
                self._queued_action = None
                self.submit(q_fn, *q_args, kind=q_kind)
            else:
                self.update_controls(render_tabs=(kind != 'status'))
        elif self.future is not None and now >= self.next_poll:
            self.skipped_polls += 1
            self.next_poll = now + self._poll_interval()

        if self.future is None and now >= self.next_poll:
            self.poll_status()
            self.next_poll = now + self._poll_interval()

    def closeEvent(self, event):
        if self.future is not None and not self.future.done():
            self.message.setText('An SDK operation is pending. Wait for it to return before closing.')
            event.ignore()
            return
        self.timer.stop()
        rv = self.dashboard_tab.robot_view
        rv._age_timer.stop()
        rv._render_timer.stop()
        self.executor.shutdown(wait=True)
        event.accept()

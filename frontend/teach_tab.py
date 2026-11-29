import json
from pathlib import Path

from PySide6.QtCore import Signal
from PySide6.QtWidgets import (
    QAbstractItemView,
    QFrame,
    QHBoxLayout,
    QLabel,
    QLineEdit,
    QMessageBox,
    QPlainTextEdit,
    QPushButton,
    QSplitter,
    QTableWidget,
    QTableWidgetItem,
    QVBoxLayout,
    QWidget,
)

from frontend.fr5_kinematics import FR5Model, compare_fk_vs_sdk_pose
from frontend.icons import icon_size, svg_icon, svg_pixmap


class TeachTab(QWidget):
    capture_requested = Signal(str, bool)
    delete_requested = Signal(str)
    refresh_requested = Signal()

    def __init__(self):
        super().__init__()
        self.positions = []
        self._fk_model = None
        layout = QVBoxLayout(self)
        layout.setContentsMargins(0, 0, 0, 0)
        layout.setSpacing(12)

        # Capture Bar Card
        cap_card = QFrame()
        cap_card.setObjectName('panel')
        cl = QVBoxLayout(cap_card)
        cl.setContentsMargins(16, 12, 16, 12)
        cl.setSpacing(8)

        head = QHBoxLayout()
        ico = QLabel()
        ico.setPixmap(svg_pixmap('teach', '#087FC1', 18))
        head.addWidget(ico)
        heading = QLabel('Position Library & Snapshot Capture')
        heading.setObjectName('sectionTitle')
        head.addWidget(heading)
        head.addStretch()
        cl.addLayout(head)

        note = QLabel(
            'Captures raw joint and TCP samples (never interpolated values). '
            'Every point remains unverified and cannot trigger physical motion.'
        )
        note.setObjectName('muted')
        note.setWordWrap(True)
        cl.addWidget(note)

        row = QHBoxLayout()
        row.setSpacing(8)
        self.name = QLineEdit()
        self.name.setPlaceholderText('Enter unique snapshot name…')
        row.addWidget(self.name, 1)

        self.capture_btn = QPushButton('Capture Snapshot')
        self.capture_btn.setIcon(svg_icon('teach', '#FFFFFF', 15))
        self.capture_btn.setIconSize(icon_size(15))
        self.capture_btn.setProperty('primary', True)
        self.capture_btn.setToolTip('Save a fresh connected joint/TCP snapshot to local YAML')
        row.addWidget(self.capture_btn)

        self.refresh_btn = QPushButton('Refresh List')
        self.refresh_btn.setIcon(svg_icon('refresh', '#172B43', 15))
        self.refresh_btn.setIconSize(icon_size(15))
        self.refresh_btn.setToolTip('Reload saved local snapshots')
        row.addWidget(self.refresh_btn)
        cl.addLayout(row)
        layout.addWidget(cap_card)

        # Library + Inspector Splitter
        split = QSplitter()
        layout.addWidget(split, 1)

        list_card = QFrame()
        list_card.setObjectName('panel')
        ll = QVBoxLayout(list_card)
        ll.setContentsMargins(12, 12, 12, 12)
        ll.setSpacing(8)
        ll_title = QLabel('Saved Local Snapshots')
        ll_title.setObjectName('sectionTitle')
        ll.addWidget(ll_title)

        self.table = QTableWidget(0, 4)
        self.table.setAlternatingRowColors(True)
        self.table.setHorizontalHeaderLabels(['Name', 'Driver', 'Captured UTC', 'Validation'])
        self.table.setSelectionBehavior(QAbstractItemView.SelectionBehavior.SelectRows)
        self.table.setSelectionMode(QAbstractItemView.SelectionMode.SingleSelection)
        self.table.horizontalHeader().setStretchLastSection(True)
        ll.addWidget(self.table, 1)
        split.addWidget(list_card)

        insp_card = QFrame()
        insp_card.setObjectName('panel')
        il = QVBoxLayout(insp_card)
        il.setContentsMargins(12, 12, 12, 12)
        il.setSpacing(8)
        il_title = QLabel('Snapshot Inspector & Offline FK Verification')
        il_title.setObjectName('sectionTitle')
        il.addWidget(il_title)

        self.detail = QPlainTextEdit()
        self.detail.setObjectName('logView')
        self.detail.setReadOnly(True)
        self.detail.setPlaceholderText('Select a saved snapshot to inspect its metadata or run FK vs SDK comparison.')
        il.addWidget(self.detail, 1)

        actions = QHBoxLayout()
        actions.setSpacing(8)
        self.compare_btn = QPushButton('Compare FK vs SDK (offline)')
        self.compare_btn.setIcon(svg_icon('axes', '#172B43', 15))
        self.compare_btn.setIconSize(icon_size(15))
        self.compare_btn.setToolTip(
            'Run offline analytical comparison between URDF FK flange pose and recorded SDK TCP pose'
        )
        self.delete_btn = QPushButton('Delete Selected')
        self.delete_btn.setIcon(svg_icon('trash', '#B91C1C', 15))
        self.delete_btn.setIconSize(icon_size(15))
        self.delete_btn.setProperty('danger', True)
        self.delete_btn.setToolTip('Delete the selected local snapshot after confirmation')
        actions.addWidget(self.compare_btn, 1)
        actions.addWidget(self.delete_btn)
        il.addLayout(actions)
        split.addWidget(insp_card)
        split.setSizes([560, 480])
        split.setChildrenCollapsible(False)

        self.capture_btn.clicked.connect(self._capture)
        self.refresh_btn.clicked.connect(self.refresh_requested)
        self.compare_btn.clicked.connect(self._compare_selected)
        self.delete_btn.clicked.connect(self._delete)
        self.table.itemSelectionChanged.connect(self._inspect)

    def _capture(self):
        name = self.name.text().strip()
        existing = any(p['name'].casefold() == name.casefold() for p in self.positions)
        overwrite = False
        if existing:
            overwrite = (
                QMessageBox.question(self, 'Confirm overwrite', f'Overwrite local snapshot {name!r}?')
                == QMessageBox.StandardButton.Yes
            )
            if not overwrite:
                return
        self.capture_requested.emit(name, overwrite)

    def _delete(self):
        row = self.table.currentRow()
        if row < 0:
            return
        name = self.positions[row]['name']
        if QMessageBox.question(self, 'Confirm delete', f'Delete local snapshot {name!r}?') == QMessageBox.StandardButton.Yes:
            self.delete_requested.emit(name)

    def _get_fk_model(self):
        if self._fk_model is None:
            urdf = Path(__file__).resolve().parents[1] / 'assets/fairino_description/urdf/fairino5_v6.urdf'
            self._fk_model = FR5Model(urdf)
        return self._fk_model

    def _compare_selected(self):
        row = self.table.currentRow()
        if row < 0:
            self.detail.setPlainText('Select a saved snapshot first to run offline FK vs SDK comparison.')
            return
        item = self.positions[row]
        try:
            report = compare_fk_vs_sdk_pose(
                self._get_fk_model(),
                item.get('joints_deg'),
                item.get('tcp_mm_deg'),
                tool_id=item.get('tool_id'),
                workobject_id=item.get('workobject_id'),
                driver=item.get('driver'),
                controller_ip=item.get('controller_identity'),
                captured_at_utc=item.get('captured_at_utc'),
                host_received_at_utc=item.get('host_telemetry_received_at_utc'),
            )
            self.detail.setPlainText(json.dumps({'snapshot': item, 'fk_vs_sdk_comparison': report}, indent=2))
        except Exception as exc:
            self.detail.setPlainText(f'Comparison unavailable: {exc}')

    def _inspect(self):
        row = self.table.currentRow()
        self.detail.setPlainText('' if row < 0 else json.dumps(self.positions[row], indent=2))

    def set_positions(self, positions):
        self.positions = list(positions)
        self.table.setRowCount(len(self.positions))
        for row, item in enumerate(self.positions):
            for col, key in enumerate(('name', 'driver', 'captured_at_utc', 'validation_state')):
                self.table.setItem(row, col, QTableWidgetItem(str(item.get(key, ''))))
        self.table.resizeColumnsToContents()
        self._inspect()

    def render(self, status, busy=False, **_):
        fresh = status.get('connected') and not status.get('stale', True) and status.get('joints_deg') is not None
        self.capture_btn.setEnabled(bool(fresh and not busy))
        self.delete_btn.setEnabled(not busy)
        self.refresh_btn.setEnabled(not busy)
        self.compare_btn.setEnabled(not busy)
        if not fresh:
            self.capture_btn.setToolTip('Disabled until robot is connected with fresh joint telemetry')
        else:
            self.capture_btn.setToolTip('Save a fresh connected joint/TCP snapshot to local YAML')

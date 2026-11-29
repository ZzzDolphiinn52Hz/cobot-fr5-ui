from PySide6.QtCore import Signal
from PySide6.QtWidgets import QFrame, QHBoxLayout, QLabel, QPushButton, QVBoxLayout, QWidget

from frontend.icons import icon_size, svg_icon, svg_pixmap


class GripperTab(QWidget):
    request_command = Signal(str)

    def __init__(self):
        super().__init__()
        layout = QVBoxLayout(self)
        layout.setContentsMargins(0, 0, 0, 0)
        layout.setSpacing(12)

        card = QFrame()
        card.setObjectName('panel')
        cl = QVBoxLayout(card)
        cl.setContentsMargins(16, 14, 16, 14)
        cl.setSpacing(10)

        head = QHBoxLayout()
        ico = QLabel()
        ico.setPixmap(svg_pixmap('gripper', '#087FC1', 18))
        head.addWidget(ico)
        heading = QLabel('End Effector & Gripper Status')
        heading.setObjectName('sectionTitle')
        head.addWidget(heading)
        head.addStretch()
        cl.addLayout(head)

        state_tile = QFrame()
        state_tile.setObjectName('metricTile')
        st_l = QHBoxLayout(state_tile)
        st_l.setContentsMargins(12, 10, 12, 10)
        cap = QLabel('Gripper State')
        cap.setObjectName('metricCaption')
        st_l.addWidget(cap)
        st_l.addStretch()
        self.state = QLabel('State: unknown')
        self.state.setObjectName('cardValue')
        st_l.addWidget(self.state)
        cl.addWidget(state_tile)

        note = QLabel(
            'Open and Close requests execute in mock simulation mode only. '
            'Physical gripper I/O is disabled in Phase 2.3 read-only mode.'
        )
        note.setObjectName('muted')
        note.setWordWrap(True)
        cl.addWidget(note)

        row = QHBoxLayout()
        row.setSpacing(8)
        self.open_btn = QPushButton('Request Mock Open')
        self.open_btn.setIcon(svg_icon('gripper', '#FFFFFF', 15))
        self.open_btn.setIconSize(icon_size(15))
        self.open_btn.setProperty('primary', True)
        self.close_btn = QPushButton('Request Mock Close')
        self.close_btn.setIcon(svg_icon('gripper', '#172B43', 15))
        self.close_btn.setIconSize(icon_size(15))
        row.addWidget(self.open_btn)
        row.addWidget(self.close_btn)
        row.addStretch()
        cl.addLayout(row)

        self.open_btn.clicked.connect(lambda: self.request_command.emit('open_gripper'))
        self.close_btn.clicked.connect(lambda: self.request_command.emit('close_gripper'))
        layout.addWidget(card)
        layout.addStretch()

    def render(self, status, busy=False, **_):
        self.state.setText(f"State: {status.get('gripper') or 'unknown'}")
        allowed = (
            status.get('driver') == 'mock'
            and status.get('connected')
            and not status.get('stale', True)
            and status.get('motion_supported')
        )
        enabled = bool(allowed and not busy and not status.get('pending'))
        tip = (
            'Disabled in FAIRINO read-only mode (mock simulation only)'
            if status.get('driver') != 'mock'
            else 'Queue simulated gripper request (requires local approval)'
        )
        for button in (self.open_btn, self.close_btn):
            button.setEnabled(enabled)
            button.setToolTip(tip)

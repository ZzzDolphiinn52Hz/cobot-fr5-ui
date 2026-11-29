from PySide6.QtCore import Signal
from PySide6.QtWidgets import QFrame, QGridLayout, QHBoxLayout, QLabel, QPushButton, QVBoxLayout, QWidget

from frontend.icons import icon_size, svg_icon, svg_pixmap


class MotionTab(QWidget):
    request_command = Signal(str)

    def __init__(self):
        super().__init__()
        layout = QVBoxLayout(self)
        layout.setContentsMargins(0, 0, 0, 0)
        layout.setSpacing(12)

        # Simulation Control Card
        sim_card = QFrame()
        sim_card.setObjectName('panel')
        sl = QVBoxLayout(sim_card)
        sl.setContentsMargins(16, 14, 16, 14)
        sl.setSpacing(10)

        head = QHBoxLayout()
        ico = QLabel()
        ico.setPixmap(svg_pixmap('motion', '#087FC1', 18))
        head.addWidget(ico)
        heading = QLabel('Simulation Motion Control')
        heading.setObjectName('sectionTitle')
        head.addWidget(heading)
        head.addStretch()
        sl.addLayout(head)

        info = QLabel(
            'Phase 2.3 permits Home only as a mock request requiring local Qt approval. '
            'Physical motion remains disabled in FAIRINO read-only mode.'
        )
        info.setObjectName('muted')
        info.setWordWrap(True)
        sl.addWidget(info)

        btn_row = QHBoxLayout()
        self.home_btn = QPushButton('Request Mock Home')
        self.home_btn.setIcon(svg_icon('reset', '#FFFFFF', 15))
        self.home_btn.setIconSize(icon_size(15))
        self.home_btn.setProperty('primary', True)
        self.home_btn.setToolTip('Queue a simulated Home request (mock mode only; requires local approval)')
        self.home_btn.clicked.connect(lambda: self.request_command.emit('move_home'))
        btn_row.addWidget(self.home_btn)
        btn_row.addStretch()
        sl.addLayout(btn_row)
        layout.addWidget(sim_card)

        # Locked Physical Controls Card
        future_card = QFrame()
        future_card.setObjectName('panel')
        fl = QVBoxLayout(future_card)
        fl.setContentsMargins(16, 14, 16, 14)
        fl.setSpacing(10)

        fhead = QHBoxLayout()
        f_ico = QLabel()
        f_ico.setPixmap(svg_pixmap('shield_alert', '#B45309', 18))
        fhead.addWidget(f_ico)
        f_title = QLabel('Physical Controller Actions (Locked — Read-Only Safety Boundary)')
        f_title.setObjectName('sectionTitle')
        fhead.addWidget(f_title)
        fhead.addStretch()
        fl.addLayout(fhead)

        grid = QGridLayout()
        grid.setSpacing(8)
        self.future_buttons = []
        actions = [
            ('Enable robot', 'Servo enable is disabled in read-only Phase 2.3'),
            ('Disable robot', 'Servo disable is disabled in read-only Phase 2.3'),
            ('Jog joints / TCP', 'Manual jogging is out of scope prior to Phase 3 safety validation'),
            ('MoveJ', 'Joint motion commands are blocked in read-only mode'),
            ('MoveL', 'Linear Cartesian motion commands are blocked in read-only mode'),
            ('Set speed', 'Controller speed scaling cannot be modified in read-only mode'),
            ('Software stop', 'Software stop is disabled; use the physical E-stop for hardware safety'),
        ]
        for idx, (text, tip) in enumerate(actions):
            button = QPushButton(text)
            button.setEnabled(False)
            button.setToolTip(tip)
            self.future_buttons.append(button)
            grid.addWidget(button, idx // 3, idx % 3)
        fl.addLayout(grid)

        note = QLabel('A software stop is not an emergency stop. Physical emergency stop and safety relays remain independent.')
        note.setObjectName('muted')
        note.setWordWrap(True)
        fl.addWidget(note)
        layout.addWidget(future_card)
        layout.addStretch()

    def render(self, status, busy=False, **_):
        allowed = (
            status.get('driver') == 'mock'
            and status.get('connected')
            and not status.get('stale', True)
            and status.get('motion_supported')
        )
        enabled = bool(allowed and not busy and not status.get('pending'))
        self.home_btn.setEnabled(enabled)
        if status.get('driver') != 'mock':
            self.home_btn.setToolTip('Disabled in FAIRINO read-only mode (available in mock mode only)')
        elif not status.get('connected') or status.get('stale', True):
            self.home_btn.setToolTip('Connect in mock mode with fresh telemetry to request Mock Home')
        elif status.get('pending'):
            self.home_btn.setToolTip('Another request is awaiting operator decision in AI / MCP tab')
        else:
            self.home_btn.setToolTip('Queue a simulated Home request (mock mode only; requires local approval)')

from PySide6.QtCore import Signal
from PySide6.QtWidgets import (
    QFrame,
    QHBoxLayout,
    QLabel,
    QPlainTextEdit,
    QPushButton,
    QTableWidget,
    QTableWidgetItem,
    QVBoxLayout,
    QWidget,
)

from frontend.icons import icon_size, svg_icon, svg_pixmap


class McpTab(QWidget):
    decision_requested = Signal(bool)
    cancel_requested = Signal()

    def __init__(self):
        super().__init__()
        layout = QVBoxLayout(self)
        layout.setContentsMargins(0, 0, 0, 0)
        layout.setSpacing(12)

        # Pending Approval Card
        pend_card = QFrame()
        pend_card.setObjectName('panel')
        pl = QVBoxLayout(pend_card)
        pl.setContentsMargins(16, 14, 16, 14)
        pl.setSpacing(10)

        head = QHBoxLayout()
        ico = QLabel()
        ico.setPixmap(svg_pixmap('mcp', '#087FC1', 18))
        head.addWidget(ico)
        heading = QLabel('AI / MCP Local Approval Center')
        heading.setObjectName('sectionTitle')
        head.addWidget(heading)
        head.addStretch()
        pl.addLayout(head)

        note = QLabel(
            'Local bridge availability does not imply an AI host is connected. '
            'Command approval exists solely in this local Qt interface.'
        )
        note.setObjectName('muted')
        note.setWordWrap(True)
        pl.addWidget(note)

        self.pending = QPlainTextEdit()
        self.pending.setObjectName('logView')
        self.pending.setReadOnly(True)
        self.pending.setMaximumHeight(100)
        pl.addWidget(self.pending)

        row = QHBoxLayout()
        row.setSpacing(8)
        self.approve_btn = QPushButton('Approve mock request locally')
        self.approve_btn.setIcon(svg_icon('check_circle', '#FFFFFF', 15))
        self.approve_btn.setIconSize(icon_size(15))
        self.approve_btn.setProperty('primary', True)
        self.approve_btn.setToolTip('Approve and execute the pending simulated mock request')

        self.reject_btn = QPushButton('Reject request')
        self.reject_btn.setIcon(svg_icon('alert_triangle', '#B91C1C', 15))
        self.reject_btn.setIconSize(icon_size(15))
        self.reject_btn.setProperty('danger', True)
        self.reject_btn.setToolTip('Reject the pending request without executing it')

        self.cancel_btn = QPushButton('Cancel pending (not a stop)')
        self.cancel_btn.setToolTip('Cancel the queued software request; does not stop physical hardware')

        for button in (self.approve_btn, self.reject_btn, self.cancel_btn):
            row.addWidget(button)
        row.addStretch()
        pl.addLayout(row)
        layout.addWidget(pend_card)

        self.approve_btn.clicked.connect(lambda: self.decision_requested.emit(True))
        self.reject_btn.clicked.connect(lambda: self.decision_requested.emit(False))
        self.cancel_btn.clicked.connect(self.cancel_requested)

        # Bounded Request History Card
        hist_card = QFrame()
        hist_card.setObjectName('panel')
        hl = QVBoxLayout(hist_card)
        hl.setContentsMargins(16, 14, 16, 14)
        hl.setSpacing(8)
        hist_title = QLabel('Recent Request History (Bounded, Local Session)')
        hist_title.setObjectName('sectionTitle')
        hl.addWidget(hist_title)

        self.history = QTableWidget(0, 4)
        self.history.setAlternatingRowColors(True)
        self.history.setHorizontalHeaderLabels(['ID', 'Command', 'Source', 'State'])
        self.history.horizontalHeader().setStretchLastSection(True)
        hl.addWidget(self.history, 1)
        layout.addWidget(hist_card, 1)

    def render(self, status, busy=False, **_):
        pending = status.get('pending')
        self.pending.setPlainText(
            f"ID: {pending['id']}\nCommand: {pending['command']}\nSource: {pending['source']}\nState: pending"
            if pending
            else 'No pending request'
        )
        for button in (self.approve_btn, self.reject_btn, self.cancel_btn):
            button.setEnabled(bool(pending and not busy))
        history = status.get('request_history') or []
        self.history.setRowCount(len(history))
        for row, item in enumerate(history):
            for col, key in enumerate(('id', 'command', 'source', 'state')):
                self.history.setItem(row, col, QTableWidgetItem(str(item.get(key, ''))[:20]))

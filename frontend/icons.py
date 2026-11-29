"""Local SVG icon loader with color tinting and HiDPI pixmap rendering."""
from __future__ import annotations

from functools import lru_cache
from pathlib import Path

from PySide6.QtCore import QByteArray, QSize, Qt
from PySide6.QtGui import QIcon, QPainter, QPixmap
from PySide6.QtSvg import QSvgRenderer

ICONS_DIR = Path(__file__).resolve().parent / 'icons'


@lru_cache(maxsize=256)
def svg_pixmap(name: str, color: str = '#172B43', size: int = 18, scale: int = 2) -> QPixmap:
    """Render a local SVG icon to a crisp HiDPI QPixmap."""
    path = ICONS_DIR / f'{name}.svg'
    if not path.is_file():
        return QPixmap()
    raw = path.read_text(encoding='utf-8').replace('currentColor', color)
    renderer = QSvgRenderer(QByteArray(raw.encode('utf-8')))
    px_size = max(8, int(size) * max(1, int(scale)))
    pm = QPixmap(px_size, px_size)
    pm.fill(Qt.GlobalColor.transparent)
    painter = QPainter(pm)
    renderer.render(painter)
    painter.end()
    pm.setDevicePixelRatio(float(max(1, int(scale))))
    return pm


def svg_icon(
    name: str,
    color: str = '#172B43',
    size: int = 18,
    active_color: str | None = None,
    disabled_color: str = '#94A3B8',
) -> QIcon:
    """Build a QIcon from a local SVG, optionally with distinct selected/active/disabled tints."""
    icon = QIcon()
    normal = svg_pixmap(name, color=color, size=size)
    if not normal.isNull():
        icon.addPixmap(normal, QIcon.Mode.Normal, QIcon.State.Off)
        disabled = svg_pixmap(name, color=disabled_color, size=size)
        if not disabled.isNull():
            icon.addPixmap(disabled, QIcon.Mode.Disabled, QIcon.State.Off)
            icon.addPixmap(disabled, QIcon.Mode.Disabled, QIcon.State.On)
        if active_color:
            selected = svg_pixmap(name, color=active_color, size=size)
            icon.addPixmap(selected, QIcon.Mode.Selected, QIcon.State.Off)
            icon.addPixmap(selected, QIcon.Mode.Selected, QIcon.State.On)
            icon.addPixmap(selected, QIcon.Mode.Active, QIcon.State.On)
    return icon


def icon_size(size: int = 18) -> QSize:
    return QSize(int(size), int(size))

import argparse
import logging
from PySide6.QtWidgets import QApplication
from backend.config import ROOT, load_config, make_driver
from backend.robot_service import RobotService
from backend.position_manager import PositionManager
from backend.local_bridge import LocalBridge
from frontend.main_window import MainWindow

def parse_args(argv=None):
    parser = argparse.ArgumentParser(description='FAIRINO FR5 Control Center (Phase 2.3)')
    parser.add_argument('--config', help='Explicit YAML config; bypasses robot_config.local.yaml')
    return parser.parse_args(argv)

def main(argv=None):
    args = parse_args(argv)
    logging.basicConfig(level=logging.INFO, format='%(asctime)s %(levelname)s %(message)s')
    cfg = load_config(args.config)
    positions = PositionManager(ROOT / 'config/saved_positions.local.yaml')
    service = RobotService(
        make_driver(cfg),
        cfg['app']['request_ttl_sec'],
        positions,
        stale_after_sec=cfg['app'].get('stale_after_sec', 3.0),
    )
    app = QApplication([])
    style_path = ROOT / 'frontend/styles.qss'
    if style_path.exists(): app.setStyleSheet(style_path.read_text(encoding='utf-8'))
    window = MainWindow(service, cfg['driver'], app_config=cfg['app'])
    bridge = LocalBridge(service, cfg['app']['bridge_port'], ROOT / '.runtime/bridge.json')
    bridge.start()
    try:
        window.show()
        return app.exec()
    finally:
        bridge.close()
        service.disconnect()

if __name__ == '__main__': raise SystemExit(main())

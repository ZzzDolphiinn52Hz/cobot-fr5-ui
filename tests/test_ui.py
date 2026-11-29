import os
import time
import unittest

os.environ.setdefault('QT_QPA_PLATFORM', 'offscreen')

try:
    from PySide6.QtWidgets import QApplication
    from backend.robot_service import RobotService
    from drivers.mock_driver import MockDriver
    from drivers.fairino_sdk_driver import FairinoSDKDriver
    from frontend.main_window import MainWindow
except ImportError:
    QApplication = None

@unittest.skipIf(QApplication is None, 'PySide6 is not available to this interpreter')
class UITests(unittest.TestCase):
    @classmethod
    def setUpClass(cls): cls.app = QApplication.instance() or QApplication([])

    def make_window(self, driver, name):
        window = MainWindow(RobotService(driver), name); window.timer.stop(); return window

    def test_five_tabs_and_real_controls_disabled(self):
        driver = FairinoSDKDriver('192.0.2.1'); window = self.make_window(driver, 'fairino')
        try:
            self.assertEqual([window.tabs.tabText(i) for i in range(window.tabs.count())],
                             ['Dashboard', 'Motion', 'Teach Point', 'Gripper', 'AI / MCP'])
            window.render(window.service.get_status())
            self.assertFalse(window.motion_tab.home_btn.isEnabled())
            self.assertTrue(all(not button.isEnabled() for button in window.motion_tab.future_buttons))
            self.assertFalse(window.gripper_tab.open_btn.isEnabled())
            self.assertIn('FAIRINO — READ ONLY', window.mode_banner.text())
        finally: window.close()

    def test_mock_request_approval_without_dialog_and_stale_display(self):
        driver = MockDriver([1, 2, 3, 4, 5, 6]); driver.connect(); window = self.make_window(driver, 'mock')
        try:
            status = window.service.get_status(); window.render(status)
            pending = window.service.request('move_home', 'test'); window.render(window.service.get_status())
            window.service.decide(pending['id'], True); window.render(window.service.get_status())
            self.assertEqual(driver.joints, (1., 2., 3., 4., 5., 6.))
            stale = window.service.get_status(); stale['stale'] = True; window.render(stale)
            self.assertIn('STALE', window.dashboard_tab.summary.text())
            self.assertFalse(window.motion_tab.home_btn.isEnabled())
        finally: window.close()

    def test_submit_prevents_overlap_and_shutdown(self):
        driver = MockDriver([0] * 6); service = RobotService(driver); window = MainWindow(service, 'mock'); window.timer.stop()
        try:
            def slow(): time.sleep(0.05)
            self.assertTrue(window.submit(slow)); self.assertFalse(window.submit(slow))
            while not window.future.done(): self.app.processEvents(); time.sleep(0.005)
            window.tick(); self.assertIsNone(window.future)
        finally: window.close()

if __name__ == '__main__': unittest.main()

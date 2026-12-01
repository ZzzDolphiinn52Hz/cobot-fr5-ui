"""Integration tests for Phase 2.5 single-origin SPA serving & launcher config checks."""
from __future__ import annotations

import unittest

from fastapi.testclient import TestClient

from backend.config import ROOT, load_config
from scripts.run_web_dev import parse_args
from web_api.main import create_app


class WebFrontendServingTests(unittest.TestCase):
    def test_run_web_dev_config_resolution(self):
        args_default = parse_args([])
        self.assertIsNone(args_default.config)
        self.assertEqual(args_default.api_port, 8000)
        self.assertEqual(args_default.web_port, 5173)

        args_mock = parse_args(['--config', 'config/robot_config.yaml'])
        self.assertEqual(args_mock.config, 'config/robot_config.yaml')

    def test_dist_spa_routes_never_shadow_api_or_assets(self):
        dist_index = ROOT / 'web_frontend' / 'dist' / 'index.html'
        if not dist_index.is_file():
            self.skipTest('web_frontend/dist/index.html not built yet')

        cfg = load_config('config/robot_config.yaml')
        cfg['driver'] = 'mock'
        app = create_app(config=cfg, start_bridge=False)
        index_html = dist_index.read_bytes()
        with TestClient(app) as client:
            r_root = client.get('/')
            self.assertEqual(r_root.status_code, 200)
            self.assertEqual(r_root.content, index_html)

            r_route = client.get('/motion')
            self.assertEqual(r_route.status_code, 200)
            self.assertEqual(r_route.content, index_html)

            r_health = client.get('/api/v1/health')
            self.assertEqual(r_health.status_code, 200)
            self.assertEqual(r_health.json()['driver'], 'mock')

            r_urdf = client.get('/assets/fairino_description/urdf/fairino5_v6.urdf')
            self.assertEqual(r_urdf.status_code, 200)
            self.assertIn('fairino5_v6_robot', r_urdf.text)

            r_missing_api = client.get('/api/v1/does_not_exist')
            self.assertEqual(r_missing_api.status_code, 404)

            r_cfg = client.get('/config/robot_config.local.yaml')
            self.assertEqual(r_cfg.status_code, 404)


if __name__ == '__main__':
    unittest.main()

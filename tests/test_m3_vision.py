import unittest

from fastapi.testclient import TestClient

from web_api.main import create_app
from backend.config import load_config


class VisionApiTests(unittest.TestCase):
    def test_fake_snapshot_contract_and_marker_safety(self):
        config = load_config()
        config['driver'] = 'mock'
        app = create_app(config=config, start_bridge=False)
        with TestClient(app) as client:
            response = client.get('/api/v1/vision/objects')
            self.assertEqual(response.status_code, 200)
            payload = response.json()
            self.assertEqual(payload['schema_version'], '0.3')
            self.assertTrue(payload['simulation'])
            self.assertTrue(all(len(obj['position_m']) == 3 for obj in payload['objects']))
            self.assertTrue(any(obj['base_position_m'] is not None for obj in payload['objects']))
            self.assertTrue(any(obj['base_position_m'] is None for obj in payload['objects']))
            with client.websocket_connect('/ws/v1/vision') as socket:
                self.assertEqual(socket.receive_json()['schema_version'], '0.3')


if __name__ == '__main__':
    unittest.main()

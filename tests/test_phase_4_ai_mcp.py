"""Unit and API tests for Phase 4 AI / MCP Assistant (Config masking, Chat tool-calling, Plan execution)."""
from __future__ import annotations

import tempfile
import time
import unittest
from pathlib import Path

from fastapi.testclient import TestClient

from backend.ai_assistant import AIAssistantService
from backend.config import load_config
from web_api.main import create_app


class TestPhase4AIMCP(unittest.TestCase):
    def test_ai_config_masking_chat_proposal_and_plan_execution(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            ai_cfg_path = Path(tmpdir) / 'ai_settings.test.yaml'
            cfg = load_config()
            cfg['driver'] = 'mock'
            cfg['read_only'] = False
            app = create_app(config=cfg, start_bridge=False)

            with TestClient(app) as client:
                app.state.container.ai_assistant = AIAssistantService(ai_cfg_path)

                # Connect mock robot
                self.assertEqual(client.post('/api/v1/robot/connect').status_code, 200)

                # 1. Update Gemini config with fake key -> verify raw key is NEVER exposed
                r_upd = client.post(
                    '/api/v1/ai/config',
                    json={
                        'provider': 'gemini',
                        'model': 'gemini-2.5-flash',
                        'base_url': '',
                        'api_key': 'AIzaSyFakeTestSecretKey123456',
                    },
                )
                self.assertEqual(r_upd.status_code, 200, r_upd.text)
                pub = r_upd.json()['config']
                self.assertTrue(pub['has_api_key'])
                self.assertTrue(pub['ready'])
                self.assertEqual(pub['masked_api_key'], 'AIza...3456')
                self.assertNotIn('FakeTestSecretKey', r_upd.text)

                # 2. Switch to local_demo for deterministic offline chat verification
                r_demo = client.post(
                    '/api/v1/ai/config',
                    json={'provider': 'local_demo', 'model': 'offline-demo', 'base_url': ''},
                )
                self.assertEqual(r_demo.status_code, 200)

                # 3. Chat: status query calls read-only MCP tool
                r_st = client.post('/api/v1/ai/chat', json={'message': 'Kiểm tra trạng thái robot', 'history': []})
                self.assertEqual(r_st.status_code, 200, r_st.text)
                body_st = r_st.json()
                self.assertTrue(any(tc['tool'] == 'get_robot_status' for tc in body_st['tool_calls']))
                self.assertIsNone(body_st['proposed_plan'])

                # 3b. Chat: list teach points & actions works via service.position_manager
                r_pts = client.post('/api/v1/ai/chat', json={'message': 'Liệt kê Teach Points', 'history': []})
                self.assertEqual(r_pts.status_code, 200, r_pts.text)
                self.assertTrue(any(tc['tool'] == 'list_teach_points' for tc in r_pts.json()['tool_calls']))

                # 4. Chat: gripper command returns proposed_plan (does NOT auto-execute)
                r_grip = client.post('/api/v1/ai/chat', json={'message': 'Đóng kẹp gripper 100%', 'history': []})
                self.assertEqual(r_grip.status_code, 200, r_grip.text)
                plan = r_grip.json()['proposed_plan']
                self.assertIsNotNone(plan)
                self.assertEqual(plan['steps'][0]['type'], 'gripper')
                self.assertEqual(plan['steps'][0]['gripper_pos_pct'], 100.0)
                self.assertEqual(plan['steps'][0]['gripper_index'], 2)

                # 5. Operator explicitly approves & executes the proposed plan
                r_exec = client.post(
                    '/api/v1/ai/execute-plan',
                    json={'name': plan['name'], 'steps': plan['steps'], 'loop_count': plan['loop_count']},
                )
                self.assertEqual(r_exec.status_code, 200, r_exec.text)

                final_state = None
                for _ in range(30):
                    st = client.get('/api/v1/actions/runner/status').json()['runner']
                    if not st['running']:
                        final_state = st
                        break
                    time.sleep(0.1)
                self.assertIsNotNone(final_state)
                self.assertEqual(final_state['state'], 'completed', final_state)


if __name__ == '__main__':
    unittest.main()

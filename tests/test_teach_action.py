"""Unit and API tests for Teach Action (CRUD, Hand-Guide DragTeach, Sequential Runner)."""
from __future__ import annotations

import tempfile
import time
import unittest
from pathlib import Path

from fastapi.testclient import TestClient

from backend.action_manager import ActionManager
from backend.config import load_config
from web_api.main import create_app


class TestTeachActionAPI(unittest.TestCase):
    def test_teach_action_crud_drag_teach_and_runner_in_mock_mode(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            store_path = Path(tmpdir) / 'saved_actions.test.yaml'
            cfg = load_config()
            cfg['driver'] = 'mock'
            cfg['read_only'] = False
            app = create_app(config=cfg, start_bridge=False)
            with TestClient(app) as client:
                # Isolate store to temp directory
                app.state.container.action_manager = ActionManager(store_path)

                # Connect mock robot first
                r_conn = client.post('/api/v1/robot/connect')
                self.assertEqual(r_conn.status_code, 200)

                # 1. Initially empty list
                r_list = client.get('/api/v1/actions')
                self.assertEqual(r_list.status_code, 200)
                self.assertEqual(r_list.json()['count'], 0)

                # 2. Save a multi-step action (MoveJ + Gripper + Wait + MoveJ)
                steps = [
                    {
                        'id': 's1',
                        'type': 'move_j',
                        'label': 'Pick Hover',
                        'joints_deg': [10.0, -70.0, -90.0, -90.0, 90.0, 0.0],
                        'speed_pct': 40.0,
                    },
                    {
                        'id': 's2',
                        'type': 'gripper',
                        'label': 'Close (100%)',
                        'gripper_index': 2,
                        'gripper_pos_pct': 100,
                        'gripper_force_pct': 50,
                    },
                    {
                        'id': 's3',
                        'type': 'wait',
                        'label': 'Wait 0.1s',
                        'wait_sec': 0.1,
                    },
                ]
                r_save = client.post(
                    '/api/v1/actions',
                    json={'name': 'pick_test', 'steps': steps, 'overwrite': True},
                )
                self.assertEqual(r_save.status_code, 201, r_save.text)
                self.assertEqual(r_save.json()['action']['name'], 'pick_test')
                self.assertEqual(len(r_save.json()['action']['steps']), 3)

                # 3. Verify list returns saved action
                r_list2 = client.get('/api/v1/actions')
                self.assertEqual(r_list2.status_code, 200)
                self.assertEqual(r_list2.json()['count'], 1)

                # 4. Toggle Hand-Guide (Drag Teach) ON and OFF
                r_dt_on = client.post('/api/v1/actions/drag-teach', json={'enabled': True})
                self.assertEqual(r_dt_on.status_code, 200, r_dt_on.text)
                self.assertTrue(r_dt_on.json()['runner']['drag_teach'])

                r_dt_off = client.post('/api/v1/actions/drag-teach', json={'enabled': False})
                self.assertEqual(r_dt_off.status_code, 200, r_dt_off.text)
                self.assertFalse(r_dt_off.json()['runner']['drag_teach'])

                # 5. Run the action sequentially and wait for completion
                r_run = client.post(
                    '/api/v1/actions/runner/run',
                    json={'name': 'pick_test', 'steps': steps, 'loop_count': 1},
                )
                self.assertEqual(r_run.status_code, 200, r_run.text)

                final_state = None
                for _ in range(40):
                    st = client.get('/api/v1/actions/runner/status').json()['runner']
                    if not st['running']:
                        final_state = st
                        break
                    time.sleep(0.1)
                self.assertIsNotNone(final_state)
                self.assertEqual(final_state['state'], 'completed', final_state)

                # 6. Delete the saved action
                r_del = client.delete('/api/v1/actions/pick_test')
                self.assertEqual(r_del.status_code, 200)
                self.assertEqual(r_del.json()['deleted'], 'pick_test')
                self.assertEqual(client.get('/api/v1/actions').json()['count'], 0)


if __name__ == '__main__':
    unittest.main()

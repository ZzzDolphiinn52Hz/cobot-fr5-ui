"""M4.2b: planning a pick from a live camera detection (real source, schema 0.3), GenericSystem/fake Gateway only."""
import unittest

from tests.test_m4_2a_simulated_vision import GatewayHarness

PLACE = [0.35, -0.2, 0.2]
PICK = [0.30, 0.05, 0.04]


def live_snapshot(**changes):
    data = {'schema_version': '0.3', 'source': 'gateway/vision', 'sequence': 1, 'timestamp': 1.0, 'timestamp_clock': 'ros',
            'frame_id': 'camera_color_optical_frame', 'stale': False, 'calibration_valid': True,
            'calibration_id': 'cal-test-01',
            'objects': [{'object_id': 'red_01', 'class_name': 'red', 'position_m': [0.0, 0.1, 0.4],
                         'position_semantics': 'visible_surface_sample', 'base_position_m': list(PICK),
                         'depth_valid': True, 'grasp_candidate_valid': False}]}
    data.update(changes)
    return data


class LiveBase(GatewayHarness):
    def feed(self, **changes):
        vision = self.client.app.state.container.vision_service
        vision.sequence = -1
        vision.accept(live_snapshot(**changes))

    def plan(self, pick=PICK, object_id='red_01', color='red', **extra):
        return self.client.post('/api/v1/tasks/plans', json={'source': 'live', 'object_id': object_id, 'color': color,
                                                              'pick_position_m': pick, 'place_position_m': PLACE, **extra})


class LiveTaskApiTests(LiveBase, unittest.TestCase):
    def test_live_plan_accepts_fresh_calibrated_detection(self):
        self.feed()
        response = self.plan()
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(self.client.app.state.container.live_plans[response.json()['plan']['task_plan_id']], ('red', PICK))

    def test_live_plan_sends_ui_pick_and_place_to_gateway(self):
        self.feed()
        task = self.client.app.state.container.task_service
        sent, real = [], task.gateway
        task.gateway = type('G', (), {'plan': lambda s, b: (sent.append(b), real.plan(b))[1]})()
        self.assertEqual(self.plan().status_code, 200)
        self.assertEqual(sent, [{'object_id': 'red_01', 'pick_position_m': PICK, 'place_position_m': PLACE}])
        self.assertFalse(self.plan().json()['live_match']['rematched'])

    def test_rejected_when_calibration_invalid_or_missing_id(self):
        for changes in ({'calibration_valid': False}, {'calibration_id': None}, {'calibration_id': ''}):
            with self.subTest(changes=changes):
                self.feed(**changes)
                self.assertEqual(self.plan().status_code, 409)

    def test_rejected_when_snapshot_stale(self):
        self.feed(stale=True)
        self.assertEqual(self.plan().status_code, 409)

    def test_rejected_when_unavailable(self):
        self.client.app.state.container.vision_service.latest = None
        self.assertEqual(self.plan().status_code, 409)

    def test_rejected_for_other_colour_no_depth_or_no_base_position(self):
        self.feed()
        self.assertEqual(self.plan(color='blue').status_code, 409)
        for change in ({'depth_valid': False}, {'base_position_m': None}):
            with self.subTest(change=change):
                snap = live_snapshot()
                snap['objects'][0].update(change)
                self.feed(objects=snap['objects'])
                self.assertEqual(self.plan().status_code, 409)

    def test_pick_must_match_live_detection(self):
        self.feed()
        self.assertEqual(self.plan(pick=[0.309, 0.05, 0.04]).status_code, 200)  # 9 mm: inside tolerance
        self.assertEqual(self.plan(pick=[0.35, 0.05, 0.04]).status_code, 409)  # 50 mm off

    def test_live_requires_pick_and_colour_and_rejects_virtual_ids(self):
        self.feed()
        r = self.client.post('/api/v1/tasks/plans', json={'source': 'live', 'object_id': 'red_01', 'color': 'red', 'place_position_m': PLACE})
        self.assertEqual(r.status_code, 422)
        r = self.client.post('/api/v1/tasks/plans', json={'source': 'live', 'object_id': 'red_01', 'pick_position_m': PICK, 'place_position_m': PLACE})
        self.assertEqual(r.status_code, 422)
        self.assertEqual(self.plan(object_id='virtual_red_01').status_code, 422)

    def test_simulated_registry_ids_cannot_use_live_source(self):
        self.wait_for_sim()
        self.feed()
        self.assertEqual(self.plan(object_id='sim_red_01').status_code, 422)

    def test_execute_rechecks_calibration_and_keeps_plan(self):
        self.feed()
        plan_id = self.plan().json()['plan']['task_plan_id']
        self.feed(calibration_valid=False)
        blocked = self.client.post('/api/v1/tasks/execute', json={'task_plan_id': plan_id})
        self.assertEqual(blocked.status_code, 409)
        self.assertIn(plan_id, self.client.app.state.container.live_plans)
        self.feed()
        ok = self.client.post('/api/v1/tasks/execute', json={'task_plan_id': plan_id})
        self.assertEqual(ok.status_code, 200, ok.text)
        self.assertNotIn(plan_id, self.client.app.state.container.live_plans)
        self.assertEqual(self.client.post('/api/v1/tasks/cancel').json()['execution']['status'], 'cancelled')

    def test_execute_blocked_when_object_moved(self):
        self.feed()
        plan_id = self.plan().json()['plan']['task_plan_id']
        snap = live_snapshot()
        snap['objects'][0]['base_position_m'] = [0.40, 0.05, 0.04]
        self.feed(objects=snap['objects'])
        self.assertEqual(self.client.post('/api/v1/tasks/execute', json={'task_plan_id': plan_id}).status_code, 409)

    def test_manual_and_simulated_paths_unchanged(self):
        body = {'object_id': 'virtual_red_01', 'pick_position_m': [.1, .2, .3], 'place_position_m': [.2, .1, .3]}
        self.assertEqual(self.client.post('/api/v1/tasks/plans', json=body).status_code, 200)
        # Without source=live a camera object id never takes the manual path (same as M4.2a).
        self.assertEqual(self.client.post('/api/v1/tasks/plans', json={**body, 'object_id': 'red_01'}).status_code, 422)
        self.wait_for_sim()
        r = self.client.post('/api/v1/tasks/plans', json={'object_id': 'sim_red_01', 'place_position_m': PLACE})
        self.assertEqual(r.status_code, 200, r.text)


class LiveRematchTests(LiveBase, unittest.TestCase):
    """Live ids embed a frame counter, so matching is by colour + base position (M4.2b fix)."""

    def objects(self, *items):
        out = []
        for object_id, color, position in items:
            obj = live_snapshot()['objects'][0]
            obj.update(object_id=object_id, class_name=color, base_position_m=list(position))
            out.append(obj)
        return out

    def test_id_changes_between_snapshots_same_position_plans_ok(self):
        self.feed(objects=self.objects(('42c98e93:9760:1', 'red', PICK)))
        sent, task = [], self.client.app.state.container.task_service
        real = task.gateway
        task.gateway = type('G', (), {'plan': lambda s, b: (sent.append(b), real.plan(b))[1]})()
        self.feed(objects=self.objects(('42c98e93:9770:1', 'red', PICK)))
        response = self.plan(object_id='42c98e93:9760:1')
        self.assertEqual(response.status_code, 200, response.text)
        match = response.json()['live_match']
        self.assertTrue(match['rematched'])
        self.assertEqual((match['object_id'], match['requested_object_id']), ('42c98e93:9770:1', '42c98e93:9760:1'))
        self.assertEqual(sent[0]['object_id'], '42c98e93:9770:1')  # fresh id goes to the Gateway
        self.assertEqual(sent[0]['pick_position_m'], PICK)

    def test_plans_against_fresh_matched_position(self):
        self.feed(objects=self.objects(('a:1:1', 'red', [0.304, 0.05, 0.04])))
        match = self.plan().json()['live_match']
        self.assertEqual(match['base_position_m'], [0.304, 0.05, 0.04])
        self.assertAlmostEqual(match['distance_m'], 0.004)

    def test_position_moved_more_than_10mm_rejected(self):
        self.feed(objects=self.objects(('a:2:1', 'red', [0.312, 0.05, 0.04])))
        self.assertEqual(self.plan().status_code, 409)

    def test_ambiguous_match_rejected(self):
        self.feed(objects=self.objects(('a:3:1', 'red', [0.304, 0.05, 0.04]), ('a:3:2', 'red', [0.296, 0.05, 0.04])))
        r = self.plan()
        self.assertEqual(r.status_code, 409)
        self.assertIn('Ambiguous', r.json().get('detail', '') + str(r.json()))

    def test_other_colour_nearby_is_not_a_candidate(self):
        self.feed(objects=self.objects(('a:4:1', 'blue', PICK), ('a:4:2', 'red', PICK)))
        self.assertEqual(self.plan().json()['live_match']['object_id'], 'a:4:2')

    def test_execute_rematches_after_id_change_and_blocks_on_move(self):
        self.feed(objects=self.objects(('a:5:1', 'red', PICK)))
        plan_id = self.plan().json()['plan']['task_plan_id']
        self.feed(objects=self.objects(('a:5:9', 'red', PICK)))
        self.assertEqual(self.client.post('/api/v1/tasks/execute', json={'task_plan_id': plan_id}).status_code, 200)
        self.client.post('/api/v1/tasks/cancel')
        self.feed(objects=self.objects(('a:6:1', 'red', PICK)))
        second = self.plan().json()['plan']['task_plan_id']
        self.feed(objects=self.objects(('a:6:2', 'red', [0.33, 0.05, 0.04])))
        self.assertEqual(self.client.post('/api/v1/tasks/execute', json={'task_plan_id': second}).status_code, 409)


if __name__ == '__main__':
    unittest.main()

"""Transport for the v0.4 task endpoints, sharing the ROS 2 Gateway credentials."""
from urllib.parse import quote

import httpx
from backend.motion_manager import MotionConflictError


class TaskGatewayClient:
    def __init__(self, driver):
        self.driver = driver

    def request(self, method, path, body=None):
        try:
            with httpx.Client(base_url=self.driver.base_url, headers=self.driver._headers(),
                              timeout=5.0, trust_env=False) as client:
                response = client.request(method, path, json=body)
                response.raise_for_status()
                data = response.json()
            if not isinstance(data, dict):
                raise ValueError('Invalid response')
            return data
        except Exception as exc:
            if isinstance(exc, httpx.HTTPStatusError):
                raise MotionConflictError(f'Task Gateway rejected request (HTTP {exc.response.status_code}).') from None
            raise MotionConflictError(f'Task Gateway unavailable ({type(exc).__name__}).') from None

    def plan(self, body):
        return self.request('POST', '/api/v1/tasks/plans', body)

    def execute(self, body):
        return self.request('POST', '/api/v1/tasks/executions', body)

    def status(self, execution_id):
        return self.request('GET', '/api/v1/tasks/executions/' + quote(execution_id, safe=''))

    def cancel(self, execution_id):
        return self.request('POST', '/api/v1/tasks/executions/' + quote(execution_id, safe='') + '/cancel')

"""Synthetic Devmate and legacy AI provider regression coverage."""

import json
import ssl
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
from unittest.mock import patch

import httpx
from fastapi.testclient import TestClient

from backend.ai_assistant import AIAssistantService, AIChatRequest, AIConfigUpdate, DEVMATE_BASE_URL
from backend.ai_transport import AIProviderError, open_client, post_json
from backend.config import ROOT, load_config
from web_api.main import create_app

PAT = 'telekin-synthetic-pat-for-tests'


def completion(content=None, *, tool=None, arguments=None):
    message = {'role': 'assistant', 'content': content}
    if tool:
        message['tool_calls'] = [{
            'id': 'call_1', 'type': 'function',
            'function': {'name': tool, 'arguments': json.dumps(arguments)},
        }]
    return httpx.Response(200, json={'choices': [{'message': message}]})


class TestDevmate(unittest.TestCase):
    def setUp(self):
        folder = self.enterContext(TemporaryDirectory())
        self.path = Path(folder) / 'ai_settings.local.yaml'
        self.service = AIAssistantService(self.path)
        self.service.update_config(AIConfigUpdate(provider='devmate', api_key=PAT, use_os_trust=False))

    def use_transport(self, handler):
        return patch('backend.ai_assistant.open_client',
                     side_effect=lambda **_: httpx.Client(transport=httpx.MockTransport(handler)))

    def test_connection_and_mock_plan_use_the_same_tool_protocol(self):
        cfg = load_config(ROOT / 'config/robot_config.yaml')
        cfg['driver'] = 'mock'
        cfg['read_only'] = False
        app = create_app(config=cfg, start_bridge=False)

        requests = []

        def provider(req):
            self.assertEqual(str(req.url), f'{DEVMATE_BASE_URL}/chat/completions')
            self.assertEqual(req.headers['Authorization'], f'Bearer {PAT}')
            payload = json.loads(req.content)
            requests.append(payload)
            self.assertIs(payload['stream'], False)
            self.assertEqual(payload['model'], 'claude-haiku-5-5')
            call = len(requests)
            if call == 1:
                self.assertNotIn('tools', payload)
                return completion('OK')
            if call == 2:
                self.assertEqual(payload['tools'][0]['function']['name'], 'telekin_connection_probe')
                return completion(tool='telekin_connection_probe', arguments={'value': 'ping'})
            if call == 3:
                self.assertEqual(payload['messages'][-1], {
                    'role': 'tool', 'tool_call_id': 'call_1', 'content': 'TELEKIN_PONG',
                })
                return completion('TELEKIN_PONG')
            if call == 4:
                self.assertIn('propose_action_sequence', [t['function']['name'] for t in payload['tools']])
                return completion(tool='propose_action_sequence', arguments={
                    'name': 'Mock wait', 'steps': [{'type': 'wait', 'wait_sec': 0.1}],
                })
            self.assertTrue(json.loads(payload['messages'][-1]['content'])['proposed'])
            return completion(f'Please review the proposed wait. {PAT}')

        with TestClient(app) as client, self.use_transport(provider):
            app.state.container.ai_assistant = self.service
            self.assertEqual(client.post('/api/v1/robot/connect').status_code, 200)
            result = client.post('/api/v1/ai/test-connection')
            self.assertEqual(result.status_code, 200)
            connection = result.json()['config']['connection']
            self.assertTrue(connection['verified'])
            self.assertTrue(connection['tool_calls_verified'])
            self.assertNotIn(PAT, result.text)

            with patch.object(app.state.container.action_runner, 'start') as start:
                chat = client.post('/api/v1/ai/chat', json={'message': 'Propose a short wait.'})
                start.assert_not_called()
            self.assertEqual(chat.status_code, 200)
            self.assertEqual(chat.json()['proposed_plan']['steps'][0]['type'], 'wait')
            self.assertNotIn(PAT, chat.text)
            self.assertEqual(len(requests), 5)

            malformed_token = PAT * 300
            invalid = client.post('/api/v1/ai/config', json={'provider': 'devmate', 'api_key': malformed_token})
            self.assertEqual(invalid.status_code, 422)
            self.assertNotIn(PAT, invalid.text)

    def test_unverified_tool_calls_are_never_dispatched(self):
        def provider(req):
            self.assertNotIn('tools', json.loads(req.content))
            return completion('Text only', tool='stop_robot_immediately', arguments={})

        with self.use_transport(provider):
            result = self.service.chat(AIChatRequest(message='Say hello.'), None)
        self.assertEqual(result, {'reply': 'Text only', 'tool_calls': [], 'proposed_plan': None})

    def test_tool_rejection_does_not_invalidate_chat_connectivity(self):
        def provider(req):
            if 'tools' in json.loads(req.content):
                return httpx.Response(400, json={'error': PAT})
            return completion('OK')

        with self.use_transport(provider):
            connection = self.service.test_connection()['connection']
        self.assertTrue(connection['verified'])
        self.assertFalse(connection['tool_calls_verified'])
        self.assertEqual(connection['tool_error_category'], 'model')
        self.assertNotIn(PAT, str(connection))

    def test_connection_error_classification_and_redaction(self):
        cases = [
            ('invalid PAT', 401, 'authentication'),
            ('expired PAT', 401, 'authentication'),
            ('forbidden PAT', 403, 'authentication'),
            ('model', 404, 'model'),
            ('proxy response', 407, 'proxy_authentication'),
            ('proxy CONNECT', httpx.ProxyError(f'407 Proxy Authentication Required: {PAT}'), 'proxy_authentication'),
            ('unreachable proxy', httpx.ProxyError(PAT), 'proxy'),
            ('DNS', httpx.ConnectError(PAT), 'network'),
            ('timeout', httpx.ReadTimeout(PAT), 'network'),
        ]
        tls = httpx.ConnectError(PAT)
        tls.__cause__ = ssl.SSLCertVerificationError('CERTIFICATE_VERIFY_FAILED')
        cases.append(('TLS', tls, 'tls'))
        windows_tls = httpx.ConnectError('Native Windows SSL failure')
        windows_tls.__cause__ = RuntimeError(ssl.SSLCertVerificationError('Untrusted root'))
        cases.append(('Windows TLS', windows_tls, 'tls'))
        for label, outcome, category in cases:
            with self.subTest(case=label):
                def provider(req):
                    if isinstance(outcome, Exception):
                        raise outcome
                    return httpx.Response(outcome, json={'error': f'{label} {PAT}'})

                with self.use_transport(provider):
                    connection = self.service.test_connection()['connection']
                self.assertFalse(connection['verified'])
                self.assertEqual(connection['category'], category)
                self.assertNotIn(PAT, str(connection))

    def test_proxy_and_trust_are_forwarded_to_the_client(self):
        proxy_url = 'http://example.invalid:8888'
        self.service.update_config(AIConfigUpdate(provider='devmate', proxy_url=proxy_url))
        with self.use_transport(lambda req: completion('OK')) as make_client:
            self.service.test_connection()
            make_client.assert_called_once_with(proxy_url=proxy_url, use_os_trust=True)
        for kwargs in (
            {'base_url': 'http://devmate.bosch.com/api/v3'},
            {'base_url': f'{DEVMATE_BASE_URL}?pat={PAT}'},
            {'base_url': f'https://{PAT}@example.invalid/v1'},
            {'base_url': f'https://example.invalid/{PAT}/v1'},
            {'proxy_url': f'http://user:{PAT}@example.invalid:8080'},
        ):
            with self.subTest(field=next(iter(kwargs))):
                with self.assertRaises(AIProviderError) as error:
                    self.service.update_config(AIConfigUpdate(provider='devmate', **kwargs))
                self.assertNotIn(PAT, str(error.exception))

    def test_http_and_https_proxy_clients_accept_os_trust(self):
        for scheme in ('http', 'https'):
            with self.subTest(scheme=scheme):
                with open_client(proxy_url=f'{scheme}://proxy.example.invalid:8080', use_os_trust=True):
                    pass

    def test_settings_isolate_credentials_by_provider_and_base_url(self):
        self.service.update_config(AIConfigUpdate(provider='gemini', api_key='synthetic-gemini-key'))
        self.assertFalse(self.service.update_config(AIConfigUpdate(provider='openai_compatible'))['has_api_key'])
        restored = AIAssistantService(self.path)
        self.assertTrue(restored.update_config(AIConfigUpdate(provider='devmate'))['has_api_key'])
        self.assertFalse(restored.update_config(AIConfigUpdate(
            provider='devmate', base_url='https://alternate.example.invalid/api/v3',
        ))['has_api_key'])
        self.assertIsNone(restored.get_public_config()['connection'])
        self.assertTrue(restored.update_config(AIConfigUpdate(provider='gemini'))['has_api_key'])

    def test_legacy_config_key_loads_without_exposing_its_contents(self):
        self.path.write_text(
            'provider: gemini\nmodel: gemini-2.5-flash\napi_key: legacy-synthetic-key\n',
            encoding='utf-8',
        )
        config = AIAssistantService(self.path).get_public_config()
        self.assertTrue(config['has_api_key'])
        self.assertEqual(config['model'], 'gemini-2.5-flash')
        self.assertNotIn('legacy-synthetic-key', str(config))

    def test_httpx_cannot_log_reflected_credentials(self):
        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *_):
                pass

            def do_POST(self):
                self.send_response(401, PAT)
                self.send_header('X-Synthetic-Header', PAT)
                self.end_headers()
                self.wfile.write(PAT.encode('ascii'))

        with HTTPServer(('127.0.0.1', 0), Handler) as server:
            worker = Thread(target=server.serve_forever, daemon=True)
            worker.start()
            try:
                url = f'http://127.0.0.1:{server.server_port}/'
                with (
                    httpx.Client(trust_env=False) as client,
                    self.assertNoLogs('httpx', 'INFO'),
                    self.assertLogs('httpcore', 'DEBUG') as traces,
                    self.assertRaises(AIProviderError) as error,
                ):
                    post_json(client, url, {}, {'Authorization': f'Bearer {PAT}'})
                self.assertEqual(error.exception.category, 'authentication')
                self.assertNotIn(PAT, str(error.exception))
                self.assertNotIn(PAT, str(traces.output))
            finally:
                server.shutdown()
                worker.join()

    def test_existing_online_provider_wire_formats(self):
        for provider, base, key in (
            ('gemini', '', 'synthetic-gemini-key'),
            ('openai_compatible', 'https://api.openai.com/v1', 'synthetic-openai-key'),
            ('openai_compatible', 'http://localhost:11434/v1', ''),
        ):
            with self.subTest(provider=provider, endpoint=base):
                self.service.update_config(AIConfigUpdate(provider=provider, base_url=base, api_key=key or None))

                def handler(req):
                    self.assertFalse(req.url.query)
                    payload = json.loads(req.content)
                    self.assertIn('tools', payload)
                    if provider == 'gemini':
                        self.assertEqual(req.headers['x-goog-api-key'], key)
                        return httpx.Response(200, json={'candidates': [
                            {'content': {'parts': [{'text': f'OK {key}'}]}},
                        ]})
                    self.assertEqual(req.headers.get('Authorization'), f'Bearer {key}' if key else None)
                    self.assertEqual(str(req.url), f'{base}/chat/completions')
                    return completion(f'OK {key}')

                with self.use_transport(handler):
                    chat = self.service.chat(AIChatRequest(message='Say OK.'), None)
                self.assertTrue(chat['reply'].startswith('OK'))
                if key:
                    self.assertNotIn(key, chat['reply'])

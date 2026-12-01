"""Phase 4 AI / MCP Orchestrator (Gemini API, OpenAI/Ollama compatible, and Offline Demo).

Safety architecture:
- Read-only MCP tools (status, force sensor, teach points, teach actions) may execute during reasoning.
- Motion / Gripper tools NEVER execute hardware directly from the LLM. They produce a structured
  `proposed_plan` (list of ActionStep dicts) that the operator can 3D-Simulate and explicitly
  Approve & Run in the Web UI.
- `stop_robot_immediately` requests a software stop and reports the observed outcome.
"""
from __future__ import annotations

import json
import os
from pathlib import Path
import re
import tempfile
from threading import RLock
from typing import Any, Literal
from urllib.parse import quote, unquote, urlsplit

import httpx
import yaml
from pydantic import BaseModel, ConfigDict, Field, SecretStr

from backend.ai_transport import AIProviderError, checked_url, open_client, post_json, redact_secrets

DEVMATE_BASE_URL = 'https://devmate.bosch.com/api/v3'
DEVMATE_MODEL = 'claude-haiku-5-5'
OLLAMA_BASE_URL = 'http://localhost:11434/v1'
AIProvider = Literal['devmate', 'gemini', 'openai_compatible', 'local_demo']


DEFAULT_SYSTEM_PROMPT = """You are the FR5 Industrial Cobot AI Assistant inside FR5 Control Center.
You help operators monitor the FAIRINO FR5 robot, inspect Teach Points, Teach Actions, and 6-axis Force/Torque sensor telemetry, and compose proposed action plans.

CRITICAL SAFETY RULES:
1. NEVER invent raw joint angles from scratch. Always call `list_teach_points` or `list_teach_actions` first and reference saved point/action names.
2. Gripper ELGPS40-100 uses ID 2 with polarity: 0% = Open, 100% = Close.
3. Motion and gripper tools only PROPOSE a plan for the operator to inspect in 3D Simulation and manually Approve & Run. Always explain clearly what the proposed plan will do.
4. 3D playback is a visual preview. Do not claim it validates safety. Report a stop as confirmed only when the tool returns a confirmed outcome.
5. Reply concisely in the same language as the user (Vietnamese or English).
"""


class AIConfigUpdate(BaseModel):
    model_config = ConfigDict(extra='forbid')

    provider: AIProvider = 'gemini'
    model: str = Field(default='', max_length=120)
    base_url: str = Field(default='', max_length=300)
    api_key: SecretStr | None = Field(default=None, max_length=4096)
    proxy_url: str = Field(default='', max_length=300)
    use_os_trust: bool = True


class ChatMessage(BaseModel):
    model_config = ConfigDict(extra='forbid')

    role: Literal['user', 'assistant']
    content: str = Field(..., min_length=1, max_length=4000)


class AIChatRequest(BaseModel):
    model_config = ConfigDict(extra='forbid')

    message: str = Field(..., min_length=1, max_length=2000)
    history: list[ChatMessage] = Field(default_factory=list, max_length=20)


def _base_url(provider: str, value: str) -> str:
    if provider == 'devmate':
        return checked_url(value or DEVMATE_BASE_URL, https_only=True)
    if provider == 'openai_compatible':
        return checked_url(value or OLLAMA_BASE_URL)
    return ''


def _secrets(cfg: dict[str, Any]) -> tuple[str, ...]:
    return tuple(sorted({entry['key'] for entry in cfg['credentials'].values()}, key=len, reverse=True))


def _secret_in_url(url: str, secrets: tuple[str, ...]) -> bool:
    decoded = unquote(url)
    return any(key in url or key in decoded for key in secrets)


MCP_TOOL_SPECS: list[dict[str, Any]] = [
    {
        'name': 'get_robot_status',
        'description': 'Read live FR5 robot connection state, mode, joint angles (deg), TCP pose (mm/deg), and error codes.',
        'parameters': {'type': 'object', 'properties': {}},
    },
    {
        'name': 'get_force_sensor',
        'description': 'Read live 6-axis Force/Torque sensor values [Fx, Fy, Fz (N), Tx, Ty, Tz (Nm)].',
        'parameters': {'type': 'object', 'properties': {}},
    },
    {
        'name': 'list_teach_points',
        'description': 'List all saved Teach Points (names and joint angles) available for the active robot driver.',
        'parameters': {'type': 'object', 'properties': {}},
    },
    {
        'name': 'list_teach_actions',
        'description': 'List all saved Teach Action sequences (names and steps) available for the active robot driver.',
        'parameters': {'type': 'object', 'properties': {}},
    },
    {
        'name': 'propose_run_teach_action',
        'description': 'Propose running an existing saved Teach Action sequence by name (operator will simulate & approve).',
        'parameters': {
            'type': 'object',
            'properties': {
                'action_name': {'type': 'string', 'description': 'Exact name of a saved Teach Action.'},
                'loop_count': {'type': 'integer', 'description': 'Number of loops (1..20, or 0 for infinite loop).'},
            },
            'required': ['action_name'],
        },
    },
    {
        'name': 'propose_action_sequence',
        'description': (
            'Compose and propose a multi-step action sequence using saved Teach Point names (MoveJ), '
            'Gripper actions (ELGPS40-100 ID 2: 0=Open, 100=Close), and Wait pauses.'
        ),
        'parameters': {
            'type': 'object',
            'properties': {
                'name': {'type': 'string', 'description': 'Short descriptive name for this proposed sequence.'},
                'loop_count': {'type': 'integer', 'description': 'Number of repetitions (default 1, 0 for infinite).'},
                'steps': {
                    'type': 'array',
                    'items': {
                        'type': 'object',
                        'properties': {
                            'type': {'type': 'string', 'enum': ['move_j', 'gripper', 'wait']},
                            'teach_point_name': {'type': 'string', 'description': 'Required for move_j: saved Teach Point name.'},
                            'speed_pct': {'type': 'number', 'description': 'Speed 5..100 for move_j (default 30).'},
                            'gripper_pos_pct': {'type': 'number', 'description': '0=Open, 100=Close for gripper.'},
                            'gripper_force_pct': {'type': 'number', 'description': 'Gripper force 10..100 (default 50).'},
                            'gripper_index': {'type': 'integer', 'description': 'Gripper ID (default 2).'},
                            'wait_sec': {'type': 'number', 'description': 'Wait duration in seconds for wait step.'},
                        },
                        'required': ['type'],
                    },
                },
            },
            'required': ['name', 'steps'],
        },
    },
    {
        'name': 'propose_gripper_action',
        'description': 'Propose opening or closing the ELGPS40-100 gripper (ID 2: 0% = Open, 100% = Close).',
        'parameters': {
            'type': 'object',
            'properties': {
                'pos_pct': {'type': 'number', 'description': 'Target position: 0 for Open, 100 for Close.'},
                'force_pct': {'type': 'number', 'description': 'Force percentage 10..100 (default 50).'},
                'gripper_index': {'type': 'integer', 'description': 'Gripper ID (default 2).'},
            },
            'required': ['pos_pct'],
        },
    },
    {
        'name': 'stop_robot_immediately',
        'description': 'Request a software stop and cancel any running action sequence. Report the returned outcome.',
        'parameters': {'type': 'object', 'properties': {}},
    },
]


class AIAssistantService:
    """Manages local AI provider configuration and safe MCP tool-calling conversations."""

    def __init__(self, settings_path: str | Path):
        self._path = Path(settings_path)
        self._lock = RLock()
        self._config = self._load_settings()
        self._connection: dict[str, Any] | None = None

    def _load_settings(self) -> dict[str, Any]:
        gemini = os.environ.get('GEMINI_API_KEY', '').strip()
        openai = os.environ.get('OPENAI_API_KEY', '').strip()
        provider = 'openai_compatible' if openai and not gemini else 'gemini'
        defaults: dict[str, Any] = {
            'provider': provider,
            'model': 'gpt-4o-mini' if provider == 'openai_compatible' else 'gemini-3.5-flash-lite',
            'base_url': 'https://api.openai.com/v1' if provider == 'openai_compatible' else '',
            'proxy_url': '',
            'use_os_trust': True,
        }
        credentials = {}
        if gemini:
            credentials['gemini'] = {'key': gemini, 'base_url': '', 'environment': True}
        if openai:
            credentials['openai_compatible'] = {'key': openai, 'base_url': 'https://api.openai.com/v1', 'environment': True}

        try:
            raw = yaml.safe_load(self._path.read_text(encoding='utf-8'))
        except (OSError, ValueError, yaml.YAMLError):
            raw = None
        if isinstance(raw, dict):
            defaults.update({k: raw[k] for k in defaults if isinstance(raw.get(k), type(defaults[k]))})
            if defaults['provider'] not in ('gemini', 'openai_compatible', 'devmate', 'local_demo'):
                defaults['provider'] = provider
            stored = raw.get('credentials')
            if isinstance(stored, dict):
                for name, entry in stored.items():
                    if isinstance(entry, dict) and isinstance(entry.get('key'), str) and entry['key'].strip():
                        credentials[name] = {'key': entry['key'].strip(), 'base_url': str(entry.get('base_url') or '')}
            legacy_key = raw.get('api_key')
            if isinstance(legacy_key, str) and legacy_key.strip() and defaults['provider'] != 'local_demo':
                try:
                    endpoint = _base_url(defaults['provider'], str(defaults['base_url']))
                except AIProviderError:
                    endpoint = ''
                credentials[defaults['provider']] = {'key': legacy_key.strip(), 'base_url': endpoint}
        defaults['credentials'] = credentials
        return defaults

    @staticmethod
    def _endpoint_and_key(cfg: dict[str, Any]) -> tuple[str, str]:
        provider = cfg['provider']
        endpoint = _base_url(provider, str(cfg['base_url']))
        if _secret_in_url(endpoint, _secrets(cfg)):
            raise AIProviderError('configuration', 'Remove credentials from the AI base URL.')
        entry = cfg['credentials'].get(provider, {})
        key = entry.get('key', '') if entry.get('base_url') == endpoint else ''
        return endpoint, key

    @staticmethod
    def _client(cfg: dict[str, Any]) -> httpx.Client:
        if cfg['provider'] == 'devmate':
            proxy = str(cfg.get('proxy_url') or '')
            if _secret_in_url(proxy, _secrets(cfg)):
                raise AIProviderError('proxy', 'Remove credentials from the proxy URL.')
            return open_client(proxy_url=proxy, use_os_trust=cfg['use_os_trust'] is True)
        return open_client()

    def _save_settings(self, cfg: dict[str, Any]) -> None:
        self._path.parent.mkdir(parents=True, exist_ok=True)
        fd, tmp_name = tempfile.mkstemp(
            dir=str(self._path.parent),
            prefix=f'{self._path.name}.',
            suffix='.tmp',
        )
        try:
            with os.fdopen(fd, 'w', encoding='utf-8') as f:
                stored_credentials = {
                    name: entry for name, entry in cfg['credentials'].items() if not entry.get('environment')
                }
                yaml.safe_dump({**cfg, 'credentials': stored_credentials}, f, sort_keys=False, allow_unicode=True)
                f.flush()
                os.fsync(f.fileno())
            os.replace(tmp_name, self._path)
        except Exception:
            try:
                os.unlink(tmp_name)
            except OSError:
                pass
            raise

    def get_public_config(self) -> dict[str, Any]:
        with self._lock:
            cfg = self._config
            provider = cfg['provider']
            try:
                base_url, key = self._endpoint_and_key(cfg)
            except AIProviderError:
                base_url, key = '', ''
            proxy_url = ''
            try:
                if cfg['proxy_url'] and not _secret_in_url(str(cfg['proxy_url']), _secrets(cfg)):
                    proxy_url = checked_url(str(cfg['proxy_url']), proxy=True)
            except AIProviderError:
                pass
            return {
                'provider': provider,
                'model': redact_secrets(str(cfg['model']), _secrets(cfg)),
                'base_url': base_url,
                'proxy_url': proxy_url if provider == 'devmate' else '',
                'use_os_trust': cfg['use_os_trust'] is True,
                'has_api_key': bool(key),
                'masked_api_key': '********' if key else '',
                'ready': (
                    provider == 'local_demo'
                    or (provider == 'openai_compatible' and urlsplit(base_url).hostname in ('localhost', '127.0.0.1', '::1'))
                    or bool(key)
                ),
                'connection': self._connection,
                'tools': (
                    [t['name'] for t in MCP_TOOL_SPECS]
                    if provider != 'devmate' or (self._connection and self._connection['tool_calls_verified'])
                    else []
                ),
            }

    def update_config(self, body: AIConfigUpdate) -> dict[str, Any]:
        with self._lock:
            previous = self._config
            model = body.model.strip() or {
                'devmate': DEVMATE_MODEL, 'gemini': 'gemini-3.5-flash-lite',
                'openai_compatible': 'qwen2.5:7b', 'local_demo': 'offline-demo',
            }[body.provider]
            endpoint = _base_url(body.provider, body.base_url.strip())
            proxy = checked_url(body.proxy_url.strip(), proxy=True) if body.provider == 'devmate' and body.proxy_url.strip() else ''
            credentials = dict(previous['credentials'])
            key = body.api_key.get_secret_value().strip() if body.api_key is not None else ''
            if key and body.provider != 'local_demo':
                if not key.isascii() or not all(32 < ord(char) < 127 for char in key):
                    raise AIProviderError('authentication', 'Enter a valid API key or personal access token.')
                credentials[body.provider] = {'key': key, 'base_url': endpoint}
            next_cfg = {
                'provider': body.provider, 'model': model, 'base_url': endpoint, 'credentials': credentials,
                'proxy_url': proxy if body.provider == 'devmate' else previous['proxy_url'],
                'use_os_trust': body.use_os_trust if body.provider == 'devmate' else previous['use_os_trust'],
            }
            if _secret_in_url(endpoint, _secrets(next_cfg)) or _secret_in_url(proxy, _secrets(next_cfg)):
                raise AIProviderError('configuration', 'Remove credentials from the base and proxy URLs.')
            if any(secret in model for secret in _secrets(next_cfg)):
                raise AIProviderError('configuration', 'Remove credentials from the model name.')
            try:
                self._save_settings(next_cfg)
            except OSError:
                raise AIProviderError('configuration', 'The local AI settings could not be saved.') from None
            if next_cfg != previous:
                self._connection = None
                self._config = next_cfg
            return self.get_public_config()

    def test_connection(self) -> dict[str, Any]:
        with self._lock:
            cfg = self._config
        if cfg['provider'] != 'devmate':
            raise AIProviderError('configuration', 'Save the Bosch Devmate configuration before testing.')

        try:
            with self._client(cfg) as client:
                self._probe_devmate(client, cfg)
                connection = {'verified': True, 'category': 'verified', 'message': 'Chat completion verified.'}
                try:
                    self._probe_devmate(client, cfg, check_tools=True)
                except AIProviderError as exc:
                    connection.update(tool_calls_verified=False, tool_error_category=exc.category, tool_message=str(exc))
                else:
                    connection.update(tool_calls_verified=True, tool_message='Synthetic tool round trip verified.')
        except AIProviderError as exc:
            connection = {
                'verified': False, 'category': exc.category, 'message': str(exc), 'tool_calls_verified': False,
            }

        with self._lock:
            if self._config is not cfg:
                raise AIProviderError('configuration', 'The AI configuration changed during the test. Test it again.')
            self._connection = connection
            return self.get_public_config()

    # ------------------------------------------------------------------
    # MCP Tool Execution Bridge (Read-only + Safe Plan Proposals)
    # ------------------------------------------------------------------
    def _execute_tool(
        self,
        tool_name: str,
        args: dict[str, Any],
        container: Any,
        proposed_holder: dict[str, Any],
    ) -> dict[str, Any]:
        driver = container.config['driver']
        snap = container.state_cache.snapshot()

        if tool_name == 'get_robot_status':
            return {
                'driver': driver,
                'connected': snap.get('connected'),
                'robot_mode': snap.get('robot_mode'),
                'robot_state': snap.get('robot_state'),
                'joints_deg': snap.get('joints_deg'),
                'tcp_mm_deg': snap.get('tcp_mm_deg'),
                'main_code': snap.get('main_code'),
                'sub_code': snap.get('sub_code'),
                'estop': snap.get('estop'),
                'collision': snap.get('collision'),
            }

        if tool_name == 'get_force_sensor':
            return {
                'connected': snap.get('connected'),
                'ft_sensor_data': snap.get('ft_sensor_data'),
                'units': ['Fx(N)', 'Fy(N)', 'Fz(N)', 'Tx(Nm)', 'Ty(Nm)', 'Tz(Nm)'],
            }

        if tool_name == 'list_teach_points':
            pm = getattr(container.service, 'position_manager', None)
            pts = pm.list_positions(driver=driver) if pm is not None else []
            return {
                'driver': driver,
                'count': len(pts),
                'points': [{'name': p['name'], 'joints_deg': p['joints_deg']} for p in pts],
            }

        if tool_name == 'list_teach_actions':
            acts = container.action_manager.list_actions(driver=driver)
            return {
                'driver': driver,
                'count': len(acts),
                'actions': [{'name': a['name'], 'step_count': len(a.get('steps', [])), 'steps': a.get('steps', [])} for a in acts],
            }

        if tool_name == 'stop_robot_immediately':
            st = container.stop_control()
            return {'stopped': st['stop_outcome'] == 'confirmed', 'stop_outcome': st['stop_outcome'], 'runner': st}

        if tool_name == 'propose_run_teach_action':
            req_name = str(args.get('action_name') or '').strip()
            loop_count = max(0, min(50, int(args.get('loop_count', 1))))
            acts = container.action_manager.list_actions(driver=driver)
            match = next((a for a in acts if str(a['name']).casefold() == req_name.casefold()), None)
            if not match:
                return {'error': f'Teach Action "{req_name}" not found for driver={driver}.'}
            plan = {
                'name': match['name'],
                'loop_count': loop_count,
                'steps': match['steps'],
                'summary': f'Run saved Teach Action "{match["name"]}" ({len(match["steps"])} steps, loop={loop_count or "∞"}).',
            }
            proposed_holder['plan'] = plan
            return {'proposed': True, 'plan_summary': plan['summary']}

        if tool_name == 'propose_gripper_action':
            pos = max(0.0, min(100.0, float(args.get('pos_pct', 0))))
            force = max(10.0, min(100.0, float(args.get('force_pct', 50))))
            idx = max(1, min(8, int(args.get('gripper_index', 2))))
            label = f'Open ({int(pos)}%)' if pos <= 5 else (f'Close ({int(pos)}%)' if pos >= 95 else f'Grip {int(pos)}%')
            plan = {
                'name': f'gripper_{int(pos)}pct',
                'loop_count': 1,
                'steps': [
                    {
                        'id': 'ai_grip_1',
                        'type': 'gripper',
                        'label': label,
                        'gripper_index': idx,
                        'gripper_pos_pct': pos,
                        'gripper_force_pct': force,
                    }
                ],
                'summary': f'Gripper ID {idx} → {label} (Force {int(force)}%).',
            }
            proposed_holder['plan'] = plan
            return {'proposed': True, 'plan_summary': plan['summary']}

        if tool_name == 'propose_action_sequence':
            name = str(args.get('name') or 'ai_sequence').strip()[:60]
            loop_count = max(0, min(50, int(args.get('loop_count', 1))))
            raw_steps = args.get('steps') or []
            pm = getattr(container.service, 'position_manager', None)
            pts = pm.list_positions(driver=driver) if pm is not None else []
            pt_map = {str(p['name']).casefold(): p for p in pts}
            resolved_steps: list[dict[str, Any]] = []

            for i, s in enumerate(raw_steps):
                stype = s.get('type')
                if stype == 'move_j':
                    pname = str(s.get('teach_point_name') or '').strip()
                    pt = pt_map.get(pname.casefold())
                    if not pt:
                        return {'error': f'Step {i+1}: Teach Point "{pname}" not found. Available: {[p["name"] for p in pts]}'}
                    resolved_steps.append(
                        {
                            'id': f'ai_step_{i+1}',
                            'type': 'move_j',
                            'label': pt['name'],
                            'joints_deg': pt['joints_deg'],
                            'speed_pct': max(5.0, min(100.0, float(s.get('speed_pct', 30.0)))),
                        }
                    )
                elif stype == 'gripper':
                    pos = max(0.0, min(100.0, float(s.get('gripper_pos_pct', 0.0))))
                    force = max(10.0, min(100.0, float(s.get('gripper_force_pct', 50.0))))
                    idx = max(1, min(8, int(s.get('gripper_index', 2))))
                    lbl = f'Open ({int(pos)}%)' if pos <= 5 else (f'Close ({int(pos)}%)' if pos >= 95 else f'Grip {int(pos)}%')
                    resolved_steps.append(
                        {
                            'id': f'ai_step_{i+1}',
                            'type': 'gripper',
                            'label': lbl,
                            'gripper_index': idx,
                            'gripper_pos_pct': pos,
                            'gripper_force_pct': force,
                        }
                    )
                elif stype == 'wait':
                    w = max(0.1, min(60.0, float(s.get('wait_sec', 0.5))))
                    resolved_steps.append(
                        {
                            'id': f'ai_step_{i+1}',
                            'type': 'wait',
                            'label': f'Wait {w:.1f}s',
                            'wait_sec': w,
                        }
                    )
            if not resolved_steps:
                return {'error': 'No valid steps provided in propose_action_sequence.'}
            plan = {
                'name': name,
                'loop_count': loop_count,
                'steps': resolved_steps,
                'summary': f'Composed sequence "{name}" ({len(resolved_steps)} steps, loop={loop_count or "∞"}).',
            }
            proposed_holder['plan'] = plan
            return {'proposed': True, 'plan_summary': plan['summary']}

        return {'error': f'Unknown tool: {tool_name}'}

    # ------------------------------------------------------------------
    # Chat Entrypoint
    # ------------------------------------------------------------------
    @staticmethod
    def _completion_message(response: dict[str, Any]) -> dict[str, Any]:
        choices = response.get('choices')
        if isinstance(choices, list) and choices and isinstance(choices[0], dict):
            message = choices[0].get('message')
            if isinstance(message, dict) and message.get('role') == 'assistant':
                return message
        raise AIProviderError('protocol', 'The AI provider returned an invalid chat message.')

    @staticmethod
    def _tool_call(call: Any) -> tuple[str, str, dict[str, Any]]:
        try:
            if call['type'] != 'function' or not isinstance(call['id'], str) or not call['id']:
                raise ValueError
            fn = call['function']
            name = fn['name']
            args = json.loads(fn['arguments'])
            if not isinstance(name, str) or not name or not isinstance(args, dict):
                raise ValueError
            return call['id'], name, args
        except (KeyError, TypeError, ValueError):
            raise AIProviderError('tool_calls', 'The model returned an invalid tool call.') from None

    def _probe_devmate(self, client: httpx.Client, cfg: dict[str, Any], *, check_tools: bool = False) -> None:
        endpoint, key = self._endpoint_and_key(cfg)
        if not key:
            raise AIProviderError('authentication', 'Save a Devmate personal access token for this base URL.')
        url = f'{endpoint}/chat/completions'
        headers = {'Authorization': f'Bearer {key}'}
        messages: list[dict[str, Any]] = [{
            'role': 'user',
            'content': (
                'Call telekin_connection_probe with value "ping". After it returns, reply with its result.'
                if check_tools else 'Reply with the single word OK.'
            ),
        }]
        payload = {'model': cfg['model'], 'messages': messages, 'stream': False}
        if check_tools:
            payload['tools'] = [{
                'type': 'function',
                'function': {
                    'name': 'telekin_connection_probe',
                    'description': 'Return a synthetic result for testing chat tool compatibility.',
                    'parameters': {
                        'type': 'object', 'properties': {'value': {'type': 'string'}}, 'required': ['value'],
                    },
                },
            }]
        message = self._completion_message(post_json(client, url, payload, headers, timeout=8.0))
        if check_tools:
            calls = message.get('tool_calls')
            if not isinstance(calls, list) or len(calls) != 1:
                raise AIProviderError('tool_calls', 'The model did not return the synthetic tool call.')
            call_id, name, args = self._tool_call(calls[0])
            if name != 'telekin_connection_probe' or args != {'value': 'ping'}:
                raise AIProviderError('tool_calls', 'The model returned unexpected synthetic tool arguments.')
            messages.extend([
                {'role': 'assistant', 'content': message.get('content'), 'tool_calls': calls},
                {'role': 'tool', 'tool_call_id': call_id, 'content': 'TELEKIN_PONG'},
            ])
            message = self._completion_message(post_json(client, url, payload, headers, timeout=8.0))
            content = message.get('content')
            if message.get('tool_calls') or not isinstance(content, str) or 'TELEKIN_PONG' not in content:
                raise AIProviderError('tool_calls', 'The model did not acknowledge the synthetic tool result.')
        elif not isinstance(message.get('content'), str) or not message['content'].strip():
            raise AIProviderError('protocol', 'The AI provider returned an empty chat message.')

    def chat(self, req: AIChatRequest, container: Any) -> dict[str, Any]:
        with self._lock:
            cfg = self._config
            tools_verified = bool(self._connection and self._connection.get('tool_calls_verified'))

        provider = cfg['provider']
        tool_log: list[dict[str, Any]] = []
        proposed_holder: dict[str, Any] = {'plan': None}
        _, key = self._endpoint_and_key(cfg)

        if provider == 'local_demo':
            reply = self._run_local_demo(req.message, container, tool_log, proposed_holder)
        elif provider in ('gemini', 'openai_compatible', 'devmate'):
            if provider in ('gemini', 'devmate') and not key:
                raise AIProviderError('authentication', 'Save an API key or personal access token for this provider.')
            with self._client(cfg) as client:
                if provider == 'gemini':
                    reply = self._run_gemini(req, cfg, key, client, container, tool_log, proposed_holder)
                else:
                    reply = self._run_openai_compatible(
                        req, cfg, client, container, tool_log, proposed_holder,
                        enable_tools=provider != 'devmate' or tools_verified,
                    )
        else:
            raise AIProviderError('configuration', 'Unsupported AI provider.')

        return redact_secrets(
            {'reply': reply, 'tool_calls': tool_log, 'proposed_plan': proposed_holder['plan']}, _secrets(cfg)
        )

    # ------------------------------------------------------------------
    # Provider 1: Google Gemini REST API (Native Function Calling)
    # ------------------------------------------------------------------
    def _run_gemini(
        self,
        req: AIChatRequest,
        cfg: dict[str, Any],
        api_key: str,
        client: httpx.Client,
        container: Any,
        tool_log: list[dict[str, Any]],
        proposed_holder: dict[str, Any],
    ) -> str:
        model = cfg.get('model') or 'gemini-3.5-flash-lite'
        fallback_models = [model] + [
            m for m in ('gemini-3.5-flash-lite', 'gemini-3-flash-preview', 'gemini-3.8-flash') if m != model
        ]

        contents: list[dict[str, Any]] = []
        for msg in req.history[-10:]:
            contents.append(
                {
                    'role': 'user' if msg.role == 'user' else 'model',
                    'parts': [{'text': msg.content}],
                }
            )
        contents.append({'role': 'user', 'parts': [{'text': req.message}]})

        tools_payload = [{'functionDeclarations': MCP_TOOL_SPECS}]
        active_model = fallback_models[0]

        for _ in range(5):
            payload = {
                'systemInstruction': {'parts': [{'text': DEFAULT_SYSTEM_PROMPT}]},
                'contents': contents,
                'tools': tools_payload,
                'generationConfig': {'temperature': 0.2},
            }
            resp = None
            last_err: Exception | None = None
            for cand_model in [active_model] + [m for m in fallback_models if m != active_model]:
                model_path = quote(str(cand_model).removeprefix('models/'), safe='')
                if _secret_in_url(model_path, _secrets(cfg)):
                    raise AIProviderError('configuration', 'Remove credentials from the model name.')
                url = f'https://generativelanguage.googleapis.com/v1beta/models/{model_path}:generateContent'
                try:
                    resp = redact_secrets(
                        post_json(client, url, payload, {'x-goog-api-key': api_key}, timeout=20.0), _secrets(cfg)
                    )
                    active_model = cand_model
                    break
                except RuntimeError as exc:
                    last_err = exc
                    msg_l = str(exc).lower()
                    if any(code in msg_l for code in ('http 503', 'http 429', 'http 404', 'timed out')):
                        continue
                    raise
            if resp is None:
                raise last_err or RuntimeError('Không thể gọi Gemini API.')
            candidates = resp.get('candidates') or []
            if not candidates:
                return 'Gemini không trả về phản hồi hợp lệ.'
            content = candidates[0].get('content') or {}
            parts = content.get('parts') or []
            contents.append({'role': 'model', 'parts': parts})

            fn_calls = [p['functionCall'] for p in parts if 'functionCall' in p]
            if not fn_calls:
                texts = [p.get('text', '') for p in parts if 'text' in p]
                return '\n'.join(t for t in texts if t).strip() or 'Đã hoàn tất xử lý.'

            fn_response_parts = []
            for fc in fn_calls:
                tname = fc.get('name', '')
                targs = fc.get('args') or {}
                try:
                    result = self._execute_tool(tname, targs, container, proposed_holder)
                except Exception:
                    result = {'error': 'The tool could not complete its request.'}
                result = redact_secrets(result, _secrets(cfg))
                tool_log.append({'tool': tname, 'args': targs, 'result': result})
                fn_response_parts.append(
                    {
                        'functionResponse': {
                            'name': tname,
                            'response': {'result': result},
                        }
                    }
                )
            contents.append({'role': 'user', 'parts': fn_response_parts})

        return 'Đã hoàn tất phân tích công cụ MCP.'

    # ------------------------------------------------------------------
    # Provider 2: OpenAI-Compatible / Ollama Local REST API
    # ------------------------------------------------------------------
    def _run_openai_compatible(
        self,
        req: AIChatRequest,
        cfg: dict[str, Any],
        client: httpx.Client,
        container: Any,
        tool_log: list[dict[str, Any]],
        proposed_holder: dict[str, Any],
        *,
        enable_tools: bool,
    ) -> str:
        base_url, api_key = self._endpoint_and_key(cfg)
        model = cfg['model']
        strict_tools = cfg['provider'] == 'devmate'
        url = f'{base_url}/chat/completions'
        headers = {'Content-Type': 'application/json'}
        if api_key:
            headers['Authorization'] = f'Bearer {api_key}'

        messages: list[dict[str, Any]] = [{'role': 'system', 'content': DEFAULT_SYSTEM_PROMPT}]
        for msg in req.history[-10:]:
            messages.append({'role': msg.role, 'content': msg.content})
        messages.append({'role': 'user', 'content': req.message})

        tools_payload = [
            {
                'type': 'function',
                'function': {
                    'name': t['name'],
                    'description': t['description'],
                    'parameters': t['parameters'],
                },
            }
            for t in MCP_TOOL_SPECS
        ]

        for _ in range(5):
            payload = {
                'model': model,
                'messages': messages,
                'stream': False,
            }
            if not strict_tools:
                payload['temperature'] = 0.2
            if enable_tools:
                payload['tools'] = tools_payload
            resp = redact_secrets(post_json(client, url, payload, headers), _secrets(cfg))
            choices = resp.get('choices') or []
            if not choices and not strict_tools:
                return 'Model không trả về phản hồi.'
            msg_obj = self._completion_message(resp) if strict_tools else choices[0].get('message') or {}
            tcalls = msg_obj.get('tool_calls') or []
            if not enable_tools or not tcalls:
                return str(msg_obj.get('content') or 'Đã hoàn tất xử lý.').strip()

            if strict_tools:
                if not isinstance(tcalls, list):
                    raise AIProviderError('tool_calls', 'The model returned invalid tool calls.')
                parsed_calls = [self._tool_call(call) for call in tcalls]
                messages.append({'role': 'assistant', 'content': msg_obj.get('content'), 'tool_calls': tcalls})
            else:
                messages.append(msg_obj)
                parsed_calls = []
                for call in tcalls:
                    fn = call.get('function') or {}
                    name = fn.get('name', '')
                    raw = fn.get('arguments') or '{}'
                    try:
                        args = json.loads(raw) if isinstance(raw, str) else dict(raw)
                    except (ValueError, TypeError):
                        args = {}
                    parsed_calls.append((call.get('id', name), name, args))

            for call_id, tname, targs in parsed_calls:
                result = redact_secrets(self._execute_tool(tname, targs, container, proposed_holder), _secrets(cfg))
                tool_log.append({'tool': tname, 'args': targs, 'result': result})
                messages.append(
                    {
                        'role': 'tool',
                        'tool_call_id': call_id,
                        'content': json.dumps(result, ensure_ascii=False),
                    }
                )

        return 'Đã hoàn tất phân tích công cụ MCP.'

    # ------------------------------------------------------------------
    # Provider 3: Deterministic Offline Demo (Zero API Key)
    # ------------------------------------------------------------------
    def _run_local_demo(
        self,
        text: str,
        container: Any,
        tool_log: list[dict[str, Any]],
        proposed_holder: dict[str, Any],
    ) -> str:
        low = text.lower()
        if any(k in low for k in ['dừng', 'stop', 'khẩn cấp', 'halt']):
            res = self._execute_tool('stop_robot_immediately', {}, container, proposed_holder)
            tool_log.append({'tool': 'stop_robot_immediately', 'args': {}, 'result': res})
            return 'Kết quả yêu cầu dừng phần mềm: ' + res['stop_outcome'] + '. Kiểm tra phản hồi robot và bộ điều khiển.'

        if any(k in low for k in ['lực', 'force', 'cảm biến']):
            res = self._execute_tool('get_force_sensor', {}, container, proposed_holder)
            tool_log.append({'tool': 'get_force_sensor', 'args': {}, 'result': res})
            ft = res.get('ft_sensor_data')
            if ft and len(ft) == 6:
                return f'Cảm biến lực 6 trục hiện tại: Fx={ft[0]:.2f}N, Fy={ft[1]:.2f}N, Fz={ft[2]:.2f}N | Tx={ft[3]:.2f}Nm, Ty={ft[4]:.2f}Nm, Tz={ft[5]:.2f}Nm.'
            return 'Chưa có dữ liệu cảm biến lực (hãy kiểm tra kết nối robot).'

        if any(k in low for k in ['gripper', 'kẹp', 'mở kẹp', 'đóng kẹp', 'gắp', 'nhả']):
            is_open = any(k in low for k in ['mở', 'open', 'nhả', '0%'])
            pos = 0 if is_open else 100
            m = re.search(r'(\d+)\s*%', low)
            if m:
                pos = max(0, min(100, int(m.group(1))))
            res = self._execute_tool('propose_gripper_action', {'pos_pct': pos, 'force_pct': 50, 'gripper_index': 2}, container, proposed_holder)
            tool_log.append({'tool': 'propose_gripper_action', 'args': {'pos_pct': pos}, 'result': res})
            return f'Tôi đã tạo kế hoạch điều khiển Gripper ELGPS40-100 (ID 2) tới **{pos}%** (0%=Mở, 100%=Đóng). Bạn hãy bấm **Approve & Run** bên dưới để thực thi.'

        if any(k in low for k in ['teach action', 'chuỗi', 'chạy', 'run']):
            acts = self._execute_tool('list_teach_actions', {}, container, proposed_holder)
            tool_log.append({'tool': 'list_teach_actions', 'args': {}, 'result': acts})
            for a in acts.get('actions', []):
                if a['name'].lower() in low:
                    res = self._execute_tool('propose_run_teach_action', {'action_name': a['name'], 'loop_count': 1}, container, proposed_holder)
                    tool_log.append({'tool': 'propose_run_teach_action', 'args': {'action_name': a['name']}, 'result': res})
                    return f'Tôi đã chuẩn bị chuỗi hành động **{a["name"]}** ({a["step_count"]} bước). Dùng **Simulate 3D** để xem trước rồi quyết định có chạy hay không.'
            names = [a['name'] for a in acts.get('actions', [])]
            return f'Hiện có {len(names)} Teach Actions đã lưu: {", ".join(names) if names else "(chưa có)"}.'

        if any(k in low for k in ['teach point', 'điểm', 'list', 'liệt kê']):
            pts = self._execute_tool('list_teach_points', {}, container, proposed_holder)
            acts = self._execute_tool('list_teach_actions', {}, container, proposed_holder)
            tool_log.append({'tool': 'list_teach_points', 'args': {}, 'result': pts})
            tool_log.append({'tool': 'list_teach_actions', 'args': {}, 'result': acts})
            pnames = [p['name'] for p in pts.get('points', [])]
            anames = [a['name'] for a in acts.get('actions', [])]
            return (
                f'Danh sách đã lưu cho driver `{pts["driver"]}`:\n'
                f'- **Teach Points ({len(pnames)}):** {", ".join(pnames) if pnames else "chưa có"}\n'
                f'- **Teach Actions ({len(anames)}):** {", ".join(anames) if anames else "chưa có"}'
            )

        # Default: report live robot status
        st = self._execute_tool('get_robot_status', {}, container, proposed_holder)
        tool_log.append({'tool': 'get_robot_status', 'args': {}, 'result': st})
        j = st.get('joints_deg')
        j_txt = ', '.join(f'{v:.1f}°' for v in j) if isinstance(j, list) and len(j) == 6 else 'N/A'
        return (
            f'Trạng thái FR5 (`{st["driver"]}`): **{"Connected" if st["connected"] else "Disconnected"}**, '
            f'Mode: `{st["robot_mode"]}`, State: `{st["robot_state"]}`.\n'
            f'Góc khớp hiện tại: `[{j_txt}]`.'
        )

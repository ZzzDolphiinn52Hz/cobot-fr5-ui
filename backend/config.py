from pathlib import Path
import os
import yaml
from drivers.mock_driver import MockDriver
from drivers.ros2_driver import ROS2Driver
from drivers.fairino_sdk_driver import FairinoSDKDriver

ROOT = Path(__file__).resolve().parents[1]

APP_DEFAULTS = {
    'request_ttl_sec': 60,
    'bridge_port': 8765,
    'telemetry_hz': 10,
    'slow_status_hz': 1,
    'render_hz': 60,
    'interpolation_enabled': True,
    'trail_max_samples': 300,
    'stale_after_sec': 3.0,
}

WEB_DEFAULTS = {
    'host': '127.0.0.1',
    'port': 8000,
    'ws_heartbeat_sec': 15.0,
    'cors_origins': [
        'http://127.0.0.1:5173',
        'http://localhost:5173',
        'http://127.0.0.1:3000',
        'http://localhost:3000',
    ],
}

MOTION_DEFAULTS = {
    'physical_movej_enabled': False,
    'physical_jog_enabled': False,
    'physical_movel_enabled': False,
    'physical_service_controls_enabled': False,
    'unrestricted_limits': False,
    'require_stationary_check': True,
    'max_step_deg': 5.0,
    'max_teach_step_deg': 15.0,
    'max_jog_step_deg': 5.0,
    'max_speed_pct': 10.0,
    'command_timeout_sec': 12.0,
    'blend_t_ms': 0.0,
    'rpc_timeout_sec': 2.5,
}


def load_config(path=None):
    if path is None:
        local = ROOT / 'config/robot_config.local.yaml'
        path = local if local.exists() else ROOT / 'config/robot_config.yaml'
    path = Path(path) if path is not None else path
    with open(path, encoding='utf-8') as f:
        cfg = yaml.safe_load(f)
    if os.environ.get('TELEKIN_DRIVER') == 'ros2':
        cfg['driver'] = 'ros2'
    if cfg['driver'] not in ('mock', 'fairino', 'ros2'):
        raise ValueError('Only mock, fairino and ros2 are supported')

    app_cfg = dict(APP_DEFAULTS)
    app_cfg.update(cfg.get('app') or {})
    app_cfg['telemetry_hz'] = max(1, min(30, int(app_cfg['telemetry_hz'])))
    app_cfg['slow_status_hz'] = max(0.5, min(2.0, float(app_cfg['slow_status_hz'])))
    app_cfg['render_hz'] = max(15, min(60, int(app_cfg['render_hz'])))
    app_cfg['trail_max_samples'] = max(10, min(1000, int(app_cfg['trail_max_samples'])))
    app_cfg['stale_after_sec'] = max(0.5, min(30.0, float(app_cfg['stale_after_sec'])))
    app_cfg['interpolation_enabled'] = bool(app_cfg['interpolation_enabled'])
    cfg['app'] = app_cfg

    web_cfg = dict(WEB_DEFAULTS)
    web_cfg.update(cfg.get('web') or {})
    web_cfg['host'] = str(web_cfg.get('host') or '127.0.0.1')
    web_cfg['port'] = max(1, min(65535, int(web_cfg['port'])))
    web_cfg['ws_heartbeat_sec'] = max(1.0, min(120.0, float(web_cfg['ws_heartbeat_sec'])))
    origins = [str(o) for o in (web_cfg.get('cors_origins') or []) if str(o) != '*']
    web_cfg['cors_origins'] = origins
    cfg['web'] = web_cfg

    motion_cfg = dict(MOTION_DEFAULTS)
    motion_cfg.update(cfg.get('motion') or {})
    motion_cfg['physical_movej_enabled'] = bool(motion_cfg.get('physical_movej_enabled', False))
    motion_cfg['physical_jog_enabled'] = bool(motion_cfg.get('physical_jog_enabled', False))
    motion_cfg['physical_movel_enabled'] = bool(motion_cfg.get('physical_movel_enabled', False))
    motion_cfg['physical_service_controls_enabled'] = bool(motion_cfg.get('physical_service_controls_enabled', False))
    unrestricted = bool(motion_cfg.get('unrestricted_limits', False))
    motion_cfg['unrestricted_limits'] = unrestricted
    motion_cfg['require_stationary_check'] = bool(motion_cfg.get('require_stationary_check', True))
    motion_cfg['max_step_deg'] = max(0.5, min(360.0 if unrestricted else 15.0, float(motion_cfg['max_step_deg'])))
    motion_cfg['max_teach_step_deg'] = max(1.0, min(360.0 if unrestricted else 30.0, float(motion_cfg['max_teach_step_deg'])))
    motion_cfg['max_jog_step_deg'] = max(0.2, min(30.0 if unrestricted else 5.0, float(motion_cfg['max_jog_step_deg'])))
    motion_cfg['max_speed_pct'] = max(1.0, min(100.0 if unrestricted else 20.0, float(motion_cfg['max_speed_pct'])))
    motion_cfg['command_timeout_sec'] = max(3.0, min(120.0 if unrestricted else 30.0, float(motion_cfg['command_timeout_sec'])))
    motion_cfg['blend_t_ms'] = max(0.0, min(500.0, float(motion_cfg['blend_t_ms'])))
    motion_cfg['rpc_timeout_sec'] = max(0.5, min(10.0, float(motion_cfg['rpc_timeout_sec'])))
    cfg['motion'] = motion_cfg

    fairino_ro = (cfg.get('fairino') or {}).get('read_only')
    root_ro = cfg.get('read_only')
    if fairino_ro is not None:
        cfg['read_only'] = bool(fairino_ro)
    elif root_ro is not None:
        cfg['read_only'] = bool(root_ro)
    else:
        cfg['read_only'] = True
    if cfg['driver'] == 'ros2':
        cfg['read_only'] = True
    return cfg


def is_physical_movej_unlocked(cfg) -> bool:
    return (
        cfg.get('driver') == 'fairino'
        and not bool(cfg.get('read_only', True))
        and bool((cfg.get('motion') or {}).get('physical_movej_enabled', False))
    )


def is_physical_jog_unlocked(cfg) -> bool:
    return (
        cfg.get('driver') == 'fairino'
        and not bool(cfg.get('read_only', True))
        and bool((cfg.get('motion') or {}).get('physical_jog_enabled', False))
    )


def is_physical_movel_unlocked(cfg) -> bool:
    return (
        cfg.get('driver') == 'fairino'
        and not bool(cfg.get('read_only', True))
        and bool((cfg.get('motion') or {}).get('physical_movel_enabled', False))
    )


def is_physical_service_controls_unlocked(cfg) -> bool:
    return (
        cfg.get('driver') == 'fairino'
        and not bool(cfg.get('read_only', True))
        and bool((cfg.get('motion') or {}).get('physical_service_controls_enabled', False))
    )


def make_driver(cfg):
    if cfg['driver'] == 'ros2':
        opts = cfg.get('ros2') or {}
        return ROS2Driver(os.environ.get('TELEKIN_GATEWAY_URL') or opts.get('gateway_url', 'http://127.0.0.1:8081'), robot_id=opts.get('robot_id', 'fr5_primary'), stale_after_sec=(cfg.get('app') or {}).get('stale_after_sec', 3.0))
    if cfg['driver'] == 'mock':
        return MockDriver(cfg['mock']['home_joints_deg'])
    if cfg['driver'] == 'fairino':
        fairino_opts = dict(cfg['fairino'])
        fairino_opts.pop('read_only', None)
        return FairinoSDKDriver(
            **fairino_opts,
            motion_config=cfg.get('motion'),
            read_only=bool(cfg.get('read_only', True)),
        )
    raise ValueError('Unsupported driver')

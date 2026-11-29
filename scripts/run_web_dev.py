"""Single-command local dev launcher for Phase 2.5 Web Backend + Vite Web Frontend."""
from __future__ import annotations

import argparse
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parent.parent


def _resolve_node_tools(web_dir: Path) -> tuple[str | None, str | None]:
    node_exe = shutil.which('node.exe') or shutil.which('node')
    if not node_exe and Path(r'C:\Program Files\nodejs\node.exe').is_file():
        node_exe = r'C:\Program Files\nodejs\node.exe'
    vite_js = web_dir / 'node_modules' / 'vite' / 'bin' / 'vite.js'
    if node_exe and vite_js.is_file():
        return node_exe, str(vite_js)

    npm = shutil.which('npm.cmd') or shutil.which('npm')
    if not npm and Path(r'C:\Program Files\nodejs\npm.cmd').is_file():
        npm = r'C:\Program Files\nodejs\npm.cmd'
    return npm, None


def _ensure_port_free(host: str, port: int, label: str) -> None:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        if sock.connect_ex((host, port)) == 0:
            raise SystemExit(
                f'{label} port {host}:{port} is already in use by another process. '
                'Close the existing server terminal (or stop the process holding the port) and retry.'
            )


def _terminate_tree(proc: subprocess.Popen[bytes] | subprocess.Popen[str]) -> None:
    if proc.poll() is not None:
        return
    if os.name == 'nt':
        subprocess.run(
            ['taskkill', '/F', '/T', '/PID', str(proc.pid)],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            check=False,
        )
    else:
        proc.terminate()
    try:
        proc.wait(timeout=5)
    except subprocess.TimeoutExpired:
        proc.kill()


def parse_args(argv=None):
    parser = argparse.ArgumentParser(description='Run FR5 Headless Web Backend + Vite Web Frontend locally.')
    parser.add_argument(
        '--config',
        default=None,
        help='Explicit YAML config; omits to load robot_config.yaml + robot_config.local.yaml (same as run_web_server).',
    )
    parser.add_argument('--api-port', type=int, default=8000, help='FastAPI port on 127.0.0.1 (default: 8000)')
    parser.add_argument('--web-port', type=int, default=5173, help='Vite port on 127.0.0.1 (default: 5173)')
    return parser.parse_args(argv)


def main(argv=None) -> int:
    args = parse_args(argv)
    web_dir = ROOT / 'web_frontend'
    if not (web_dir / 'node_modules').is_dir():
        raise SystemExit('web_frontend/node_modules is missing. Run "npm install" inside web_frontend first.')

    _ensure_port_free('127.0.0.1', args.api_port, 'FastAPI backend')
    _ensure_port_free('127.0.0.1', args.web_port, 'Vite frontend')

    launcher, vite_js = _resolve_node_tools(web_dir)
    if not launcher:
        raise SystemExit('Node.js / npm was not found on PATH or at C:\\Program Files\\nodejs')

    env = os.environ.copy()
    node_dir = str(Path(launcher).parent)
    if node_dir not in env.get('PATH', ''):
        env['PATH'] = node_dir + os.pathsep + env.get('PATH', '')

    backend_cmd = [
        sys.executable,
        '-m',
        'scripts.run_web_server',
        '--host',
        '127.0.0.1',
        '--port',
        str(args.api_port),
    ]
    if args.config:
        backend_cmd.extend(['--config', args.config])
    if vite_js:
        frontend_cmd = [
            launcher,
            vite_js,
            '--host',
            '127.0.0.1',
            '--port',
            str(args.web_port),
            '--strictPort',
        ]
    else:
        frontend_cmd = [
            launcher,
            'run',
            'dev',
            '--',
            '--strictPort',
        ]

    cfg_label = args.config or 'default (robot_config.yaml + robot_config.local.yaml)'
    print(f'[dev] Starting FastAPI backend on http://127.0.0.1:{args.api_port} (config={cfg_label})')
    backend_proc = subprocess.Popen(backend_cmd, cwd=str(ROOT), env=env)
    print(f'[dev] Starting Vite frontend on http://127.0.0.1:{args.web_port}')
    frontend_proc = subprocess.Popen(frontend_cmd, cwd=str(web_dir), env=env)

    try:
        while True:
            b_rc = backend_proc.poll()
            f_rc = frontend_proc.poll()
            if b_rc is not None:
                print(f'[dev] Backend exited with code {b_rc}')
                return b_rc
            if f_rc is not None:
                print(f'[dev] Frontend exited with code {f_rc}')
                return f_rc
            time.sleep(0.5)
    except KeyboardInterrupt:
        print('\n[dev] Stopping backend and frontend...')
        return 0
    finally:
        _terminate_tree(frontend_proc)
        _terminate_tree(backend_proc)


if __name__ == '__main__':
    raise SystemExit(main())

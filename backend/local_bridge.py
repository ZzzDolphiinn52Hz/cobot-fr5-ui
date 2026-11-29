"""Local development bridge. No approval or physical control endpoints."""
import json
import secrets
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.request import Request, urlopen
from urllib.error import HTTPError

class LocalBridge:
    def __init__(self, service, port, descriptor):
        self.descriptor = Path(descriptor)
        self.token = secrets.token_urlsafe(32)
        token = self.token
        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *_): pass
            def reply(self, code, data):
                payload = json.dumps(data, allow_nan=False).encode()
                self.send_response(code)
                self.send_header('Content-Type', 'application/json')
                self.send_header('Content-Length', str(len(payload)))
                self.end_headers()
                self.wfile.write(payload)
            def authorized(self):
                expected = f'127.0.0.1:{self.server.server_port}'
                supplied = self.headers.get('Authorization', '')
                if self.headers.get('Host') != expected or not secrets.compare_digest(supplied, 'Bearer ' + token):
                    self.reply(403, {'error': 'Forbidden'}); return False
                return True
            def do_GET(self):
                if not self.authorized(): return
                if self.path != '/status': return self.reply(404, {'error': 'Not found'})
                try: self.reply(200, service.get_status())
                except Exception as exc: self.reply(409, {'error': str(exc)})
            def do_POST(self):
                if not self.authorized(): return
                if self.path != '/request': return self.reply(404, {'error': 'Not found'})
                try:
                    size = int(self.headers.get('Content-Length', 0))
                    if not 0 < size <= 1024: raise ValueError('Invalid request size')
                    data = json.loads(self.rfile.read(size))
                    self.reply(200, service.request(data['command'], 'MCP'))
                except Exception as exc: self.reply(409, {'error': str(exc)})
        self.server = ThreadingHTTPServer(('127.0.0.1', int(port)), Handler)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)

    def start(self):
        self.descriptor.parent.mkdir(parents=True, exist_ok=True)
        info = {'port': self.server.server_port, 'token': self.token}
        try:
            self.descriptor.write_text(json.dumps(info), encoding='utf-8')
            self.descriptor.chmod(0o600)  # Best effort on Windows; not an ACL.
            self.thread.start()
        except Exception:
            self.server.server_close()
            raise

    def close(self):
        self.server.shutdown(); self.server.server_close(); self.thread.join()
        try:
            if json.loads(self.descriptor.read_text())['token'] == self.token:
                self.descriptor.unlink()
        except (OSError, ValueError, KeyError): pass

class BridgeClient:
    def __init__(self, descriptor): self.descriptor = Path(descriptor)
    def _call(self, path, data=None):
        try: info = json.loads(self.descriptor.read_text(encoding='utf-8'))
        except OSError as exc: raise RuntimeError('Start the Qt application first') from exc
        port = int(info['port'])
        request = Request(f'http://127.0.0.1:{port}{path}',
                          data=None if data is None else json.dumps(data).encode(),
                          headers={'Authorization': 'Bearer ' + info['token'], 'Content-Type': 'application/json'})
        try:
            with urlopen(request, timeout=5) as response: return json.load(response)
        except HTTPError as exc:
            raise RuntimeError(json.load(exc).get('error', str(exc))) from exc
    def status(self): return self._call('/status')
    def request(self, command): return self._call('/request', {'command': command})

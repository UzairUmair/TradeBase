"""Loopback-only audit sink. DPAPI encrypts every capture for the current Windows user.

Serves only reviewed SQL files and accepts opaque JSON snapshots. Never logs payloads.
This is an audit/recovery preparation artifact, not a replacement for pg_dump or
Storage byte exports. It exposes no endpoint to read/decrypt captured data.
"""
import argparse
import ctypes
from ctypes import wintypes
import hashlib
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
from pathlib import Path
import sys
import uuid


class Blob(ctypes.Structure):
    _fields_ = [("size", wintypes.DWORD), ("data", ctypes.POINTER(ctypes.c_ubyte))]


def protect(data, decrypt=False):
    backing = (ctypes.c_ubyte * len(data)).from_buffer_copy(data)
    source = Blob(len(data), backing)
    target = Blob()
    api = ctypes.windll.crypt32.CryptUnprotectData if decrypt else ctypes.windll.crypt32.CryptProtectData
    if not api(ctypes.byref(source), None, None, None, None, 1, ctypes.byref(target)):
        raise ctypes.WinError()
    try:
        return ctypes.string_at(target.data, target.size)
    finally:
        ctypes.windll.kernel32.LocalFree(target.data)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--private-root', type=Path)
    parser.add_argument('--port', type=int, default=8873)
    parser.add_argument('--self-test', action='store_true')
    args = parser.parse_args()
    if sys.platform != 'win32':
        raise RuntimeError('This capture sink requires Windows DPAPI.')
    if args.self_test:
        sample = b'TradeBase isolated recovery encryption check'
        assert protect(protect(sample), decrypt=True) == sample
        print('PASS: DPAPI round trip; no plaintext backup written')
        return
    root = args.private_root.resolve()
    repo = Path(__file__).resolve().parents[2]
    if root == repo or repo in root.parents:
        raise RuntimeError('Private root must be outside Git.')
    root.mkdir(parents=True, exist_ok=True)
    queries = {p.stem: p for p in Path(__file__).parent.glob('*.sql')}

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def reply(self, status, body, content_type='application/json'):
            encoded = body if isinstance(body, bytes) else json.dumps(body).encode()
            self.send_response(status)
            self.send_header('Content-Type', content_type)
            self.send_header('Cache-Control', 'no-store')
            self.send_header('Content-Length', str(len(encoded)))
            self.end_headers()
            self.wfile.write(encoded)

        def do_GET(self):
            if self.path.startswith('/query/') and self.path[7:] in queries:
                self.reply(200, queries[self.path[7:]].read_bytes(), 'text/plain')
            else:
                self.reply(404, {'error': 'not_found'})

        def do_POST(self):
            if not self.path.startswith('/capture/'):
                self.reply(404, {'error': 'not_found'})
                return
            label = self.path[9:]
            if not label or any(c not in 'abcdefghijklmnopqrstuvwxyz0123456789-' for c in label):
                self.reply(400, {'error': 'invalid_label'})
                return
            length = int(self.headers.get('Content-Length', '0'))
            if length < 2 or length > 16 * 1024 * 1024:
                self.reply(413, {'error': 'capture_size'})
                return
            data = self.rfile.read(length)
            json.loads(data)
            encrypted = protect(data)
            # Verify every capture decrypts exactly before acknowledging it.
            if protect(encrypted, decrypt=True) != data:
                raise RuntimeError('Capture verification failed')
            path = root / (label + '-' + uuid.uuid4().hex[:12] + '.dpapi')
            with path.open('xb') as stream:
                stream.write(encrypted)
            self.reply(201, {'file': str(path), 'plaintext_bytes': len(data), 'sha256': hashlib.sha256(data).hexdigest(), 'encrypted': True, 'round_trip_verified': True})

    print(json.dumps({'listening': f'http://127.0.0.1:{args.port}', 'private_root': str(root)}), flush=True)
    HTTPServer(('127.0.0.1', args.port), Handler).serve_forever()


if __name__ == '__main__':
    main()

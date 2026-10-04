"""Local Tor controller. Never accepts arbitrary commands, URLs or credentials."""
import hmac
import ipaddress
import json
import os
from pathlib import Path
import secrets
import signal
import socket
import subprocess
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.request import ProxyHandler, build_opener

STATE = Path('/state')
rotation_lock = threading.Lock()


def control(command):
    cookie = (STATE / 'tor/control_auth_cookie').read_bytes().hex()
    with socket.create_connection(('127.0.0.1', 9051), timeout=5) as connection:
        stream = connection.makefile('rwb')
        replies = []
        for line in [f'AUTHENTICATE {cookie}', command]:
            stream.write((line + '\r\n').encode())
            stream.flush()
            replies = []
            for _ in range(100):
                reply = stream.readline(8192).decode().rstrip()
                if not reply.startswith('250'):
                    raise RuntimeError('tor_control_failed')
                replies.append(reply)
                if reply.startswith('250 '):
                    break
            else:
                raise RuntimeError('tor_control_incomplete')
        return '\n'.join(replies)


def exit_ip():
    # Explicit proxy: no direct fallback if Tor is down. No account cookies sent.
    opener = build_opener(ProxyHandler({'https': 'http://127.0.0.1:9080'}))
    with opener.open('https://check.torproject.org/api/ip', timeout=20) as response:
        data = json.loads(response.read(4096))
    if data.get('IsTor') is not True:
        raise RuntimeError('egress_is_not_tor')
    return str(ipaddress.ip_address(data['IP']))


def rotate():
    # Persistent cooldown also survives container restarts.
    stamp = STATE / 'last-rotation'
    last = float(stamp.read_text()) if stamp.exists() else 0
    remaining = max(0, 60 - (time.time() - last))
    if remaining:
        return 429, {'error': 'rotation_cooldown', 'retryAfterSeconds': int(remaining) + 1}
    before = exit_ip()
    stamp.write_text(str(time.time()))
    control('SIGNAL NEWNYM')
    time.sleep(3)
    after = exit_ip()
    result = {'changed': before != after, 'previousIp': before, 'exitIp': after, 'isTor': True}
    print(json.dumps({'event': 'tor_rotation', **result}), flush=True)
    return (200 if result['changed'] else 409), result


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass  # Authorization headers and incoming requests never enter logs.

    def reply(self, status, payload):
        body = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def authenticated(self):
        expected = 'Bearer ' + (STATE / 'gateway.token').read_text().strip()
        return hmac.compare_digest(self.headers.get('Authorization', ''), expected)

    def do_GET(self):
        try:
            if self.path == '/health':
                ready = 'PROGRESS=100' in control('GETINFO status/bootstrap-phase')
                return self.reply(200 if ready else 503, {'ready': ready})
            if not self.authenticated():
                return self.reply(401, {'error': 'unauthorized'})
            if self.path == '/egress':
                return self.reply(200, {'exitIp': exit_ip(), 'isTor': True})
            self.reply(404, {'error': 'not_found'})
        except Exception:
            self.reply(503, {'error': 'tor_unavailable'})

    def do_POST(self):
        if not self.authenticated():
            return self.reply(401, {'error': 'unauthorized'})
        if self.path != '/rotate':
            return self.reply(404, {'error': 'not_found'})
        if not rotation_lock.acquire(blocking=False):
            return self.reply(409, {'error': 'rotation_in_progress'})
        try:
            status, result = rotate()
            self.reply(status, result)
        except Exception:
            self.reply(503, {'error': 'tor_rotation_failed'})
        finally:
            rotation_lock.release()


def main():
    os.umask(0o077)
    STATE.mkdir(parents=True, exist_ok=True)
    token = STATE / 'gateway.token'
    if not token.exists():
        token.write_text(secrets.token_hex(32))
    tor = subprocess.Popen(['tor', '-f', '/app/torrc'])
    def stop(*_):
        tor.terminate()
        raise SystemExit(0)
    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    try:
        ThreadingHTTPServer(('0.0.0.0', 9081), Handler).serve_forever()
    finally:
        tor.terminate()
        tor.wait(timeout=10)


if __name__ == '__main__':
    main()

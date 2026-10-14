"""Local Tor controller. Never accepts arbitrary commands, URLs or credentials."""
import hmac
import ipaddress
import json
import logging
from logging.handlers import RotatingFileHandler
from datetime import datetime, timezone
import re
import uuid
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
shutdown = threading.Event()
log = logging.getLogger('instagram-tor')
log.setLevel(logging.INFO)
log.addHandler(logging.StreamHandler())
log.propagate = False


def emit(event, level='info', component='gateway', **fields):
    # Only explicit fields are logged: never raw requests or control replies.
    record = {'time': datetime.now(timezone.utc).isoformat(timespec='milliseconds'),
              'service': 'instagram-tor', 'level': level, 'component': component,
              'event': event, **fields}
    log.log({'info': logging.INFO, 'warn': logging.WARNING, 'error': logging.ERROR}[level],
            json.dumps(record, separators=(',', ':')))


def stream_event(line, streams):
    parts = ('650 ' + line[4:] if line.startswith('650-') else line).split()
    if len(parts) < 6:
        return
    if parts[0] != '650' or parts[1] != 'STREAM':
        return
    stream_id, status, circuit_id, destination = parts[2:6]
    if not stream_id.isdigit() or not circuit_id.isdigit():
        return
    events = {'NEW': 'tor_connection_received', 'NEWRESOLVE': 'tor_resolution_received',
              'SUCCEEDED': 'tor_connection_succeeded', 'FAILED': 'tor_connection_failed',
              'CLOSED': 'tor_connection_closed', 'DETACHED': 'tor_connection_retry'}
    if status not in events:
        return
    now = time.monotonic()
    started, original = streams.get(stream_id, (now, destination))
    if status in ('NEW', 'NEWRESOLVE'):
        # Bounded state, even if a controller reconnect loses CLOSED events.
        if len(streams) >= 10000:
            streams.pop(next(iter(streams)))
        streams[stream_id] = (now, destination)
    if status == 'CLOSED':
        streams.pop(stream_id, None)
    fields = {'streamId': stream_id, 'circuitId': circuit_id, 'status': status,
              'durationMs': round((now - started) * 1000)}
    # Preserve the requested hostname across REMAP; exclude credentials/URLs.
    if re.fullmatch(r'[A-Za-z0-9_.:\[\]()-]{1,300}', original):
        fields['destination'] = original
    for part in parts[6:]:
        key, _, value = part.partition('=')
        if key in ('REASON', 'REMOTE_REASON', 'CLIENT_PROTOCOL') and re.fullmatch(r'[A-Z0-9_]{1,80}', value):
            fields[{'REASON': 'reason', 'REMOTE_REASON': 'remoteReason', 'CLIENT_PROTOCOL': 'protocol'}[key]] = value
    emit(events[status], level='error' if status == 'FAILED' else 'warn' if status == 'DETACHED' else 'info',
         component='transport', **fields)


def observe_streams():
    failed = False
    while not shutdown.is_set():
        try:
            cookie = (STATE / 'tor/control_auth_cookie').read_bytes().hex()
            with socket.create_connection(('127.0.0.1', 9051), timeout=5) as connection:
                with connection.makefile('rwb') as stream:
                    for command in (f'AUTHENTICATE {cookie}', 'SETEVENTS STREAM'):
                        stream.write((command + '\r\n').encode())
                        stream.flush()
                        reply = stream.readline(8192)
                        if not reply.startswith(b'250 '):
                            raise RuntimeError('observer_subscription_failed')
                    connection.settimeout(None)
                    emit('tor_stream_observer_connected', component='transport')
                    failed = False
                    streams = {}
                    while not shutdown.is_set():
                        line = stream.readline(8192)
                        if not line:
                            raise RuntimeError('observer_disconnected')
                        stream_event(line.decode('utf-8', errors='replace').rstrip(), streams)
        except Exception:
            if not shutdown.is_set() and not failed:
                emit('tor_stream_observer_unavailable', level='warn', component='transport')
                failed = True
            shutdown.wait(3)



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
    emit('tor_rotation', level='info' if result['changed'] else 'warn', **result)
    return (200 if result['changed'] else 409), result


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass  # Authorization headers and incoming requests never enter logs.

    def handle_one_request(self):
        self.request_started = time.monotonic()
        self.request_id = uuid.uuid4().hex
        super().handle_one_request()

    def reply(self, status, payload):
        route = self.path if self.path in ('/health', '/egress', '/rotate') else 'unknown'
        emit('tor_control_request', level='error' if status >= 500 else 'warn' if status >= 400 else 'info',
             requestId=self.request_id, method=self.command, route=route, statusCode=status,
             durationMs=round((time.monotonic() - self.request_started) * 1000),
             outcome='success' if status < 400 else 'error',
             reason=payload.get('error', 'rotation_unchanged' if status == 409 else None))
        body = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def received(self):
        emit('tor_control_request_received', requestId=self.request_id, method=self.command,
             route=self.path if self.path in ('/health', '/egress', '/rotate') else 'unknown')

    def authenticated(self):
        expected = 'Bearer ' + (STATE / 'gateway.token').read_text().strip()
        return hmac.compare_digest(self.headers.get('Authorization', ''), expected)

    def do_GET(self):
        self.received()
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
        self.received()
        acquired = False
        try:
            if not self.authenticated():
                return self.reply(401, {'error': 'unauthorized'})
            if self.path != '/rotate':
                return self.reply(404, {'error': 'not_found'})
            acquired = rotation_lock.acquire(blocking=False)
            if not acquired:
                return self.reply(409, {'error': 'rotation_in_progress'})
            status, result = rotate()
            self.reply(status, result)
        except Exception:
            self.reply(503, {'error': 'tor_rotation_failed'})
        finally:
            if acquired:
                rotation_lock.release()


def observe_process(output):
    for line in output:
        # Tor SafeLogging scrubs sensitive destinations from daemon messages.
        message = line.strip()[:2000]
        level = 'error' if '[err]' in message else 'warn' if '[warn]' in message else 'info'
        emit('tor_daemon_message', level=level, component='tor', message=message)


def main():
    os.umask(0o077)
    STATE.mkdir(parents=True, exist_ok=True)
    directory = STATE / 'logs'
    directory.mkdir(parents=True, exist_ok=True)
    log.addHandler(RotatingFileHandler(directory / 'tor.log', maxBytes=10 * 1024 * 1024,
                                      backupCount=14, encoding='utf-8'))
    emit('tor_gateway_started')
    token = STATE / 'gateway.token'
    if not token.exists():
        token.write_text(secrets.token_hex(32))
    tor = subprocess.Popen(['tor', '-f', '/app/torrc'], stdout=subprocess.PIPE,
                           stderr=subprocess.STDOUT, text=True)
    threading.Thread(target=observe_process, args=(tor.stdout,), daemon=True).start()
    threading.Thread(target=observe_streams, daemon=True).start()
    def stop(*_):
        shutdown.set()
        emit('tor_gateway_stopping')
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

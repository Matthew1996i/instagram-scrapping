"""Remove legacy browser Basic Auth; Lince sessions protect application data."""
import datetime
import json
import os
import pathlib
import shutil
import subprocess

os.umask(0o077)
root = pathlib.Path('/opt/instagram-api')
record = json.loads((root / 'deployment.json').read_text())
backup = root / 'backups' / ('browser-auth-' + datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%S%fZ'))
backup.mkdir(mode=0o700)
config = pathlib.Path('/etc/dokploy/traefik/dynamic/instametrics.yml')
shutil.copy2(config, backup / 'traefik-before.json')
postgres = next(name for name in subprocess.check_output(['docker', 'ps', '--format', '{{.Names}}'], text=True).splitlines() if name.startswith('dokploy-postgres.'))
with (backup / 'dokploy-before.sql').open('wb') as output:
    subprocess.run(['docker', 'exec', postgres, 'pg_dump', '-U', 'dokploy', '-d', 'dokploy', '--no-owner'], stdout=output, stderr=subprocess.DEVNULL, check=True)
identifier = record['composeId'].replace("'", "''")
sql = "update domain set middlewares=array_remove(array_remove(middlewares,'instametrics-auth@file'),'instametrics-auth') where \"composeId\"='" + identifier + "';"
result = subprocess.run(['docker', 'exec', '-i', postgres, 'psql', '-U', 'dokploy', '-d', 'dokploy', '-v', 'ON_ERROR_STOP=1'], input=sql, text=True, capture_output=True)
if result.returncode:
    raise RuntimeError('Dokploy middleware update failed; private details omitted')
routing = json.loads(config.read_text())
http = routing['http']
for router in http['routers'].values():
    router['middlewares'] = [name for name in router.get('middlewares', []) if name not in ('instametrics-auth', 'instametrics-auth@file')]
# Media is served by the session-aware Next.js proxy, not a public API shortcut.
http['routers'].pop('instametrics-assets', None)
http.get('services', {}).pop('instametrics-assets', None)
http.get('middlewares', {}).pop('instametrics-auth', None)
temporary = config.with_suffix('.tmp')
temporary.write_text(json.dumps(routing, indent=2))
temporary.replace(config)
print('Browser Basic Auth removed; application login and HTTPS redirect preserved.')

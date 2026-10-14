"""Keep the existing Dokploy stack definition aligned with an SSH release."""
import json
import os
import pathlib
import subprocess

root = pathlib.Path('/opt/instagram-api')
record = json.loads((root / 'deployment.json').read_text())
names = subprocess.check_output(['docker', 'ps', '--format', '{{.Names}}'], text=True).splitlines()
postgres = next(name for name in names if name.startswith('dokploy-postgres.'))
environment = {**os.environ, 'DEPLOY_ROOT': str(root)}
command = ['docker', 'compose', '-p', 'instagram-production', '--env-file', str(root / '.env')]
for filename in ['compose.vps.yaml', 'compose.tor.yaml', 'compose.tor-production.yaml', 'compose.auth.yaml']:
    command += ['-f', str(root / filename)]
config = subprocess.check_output(command + ['config', '--format', 'json'], env=environment, text=True)
# JSON is valid YAML; resolved paths keep the shared database/session mounts intact.
config = json.loads(config)
config.pop('name', None)
config = json.dumps(config, indent=2)
env = (root / '.env').read_text()


def query(sql):
    result = subprocess.run(['docker', 'exec', '-i', postgres, 'psql', '-U', 'dokploy', '-d', 'dokploy',
                             '-At', '-v', 'ON_ERROR_STOP=1'], input=sql, text=True, capture_output=True)
    if result.returncode:
        raise RuntimeError('Dokploy update failed; credentials omitted')
    return result.stdout.strip()


def literal(value):
    return "'" + str(value).replace("'", "''") + "'"


assert query('select count(*) from compose where "composeId"=' + literal(record['composeId']) +
             ' and "appName"=' + literal(record['appName'])) == '1'
backup = root / 'backups' / (root / 'release.txt').read_text().strip() / 'dokploy-before.sql'
with backup.open('wb') as output:
    subprocess.run(['docker', 'exec', postgres, 'pg_dump', '-U', 'dokploy', '-d', 'dokploy', '--no-owner'],
                   stdout=output, stderr=subprocess.DEVNULL, check=True)
backup.chmod(0o600)
query('update compose set "composeFile"=' + literal(config) + ', env=' + literal(env) +
      ', name=\'Lince\', "composeStatus"=\'done\' where "composeId"=' + literal(record['composeId']))
code = pathlib.Path('/etc/dokploy/compose') / record['appName'] / 'code'
code.mkdir(parents=True, exist_ok=True)
for filename, content in [('docker-compose.yml', config), ('.env', env)]:
    destination = code / filename
    destination.write_text(content)
    destination.chmod(0o600)
print('Lince stack updated; persistent appName and access middleware preserved.')

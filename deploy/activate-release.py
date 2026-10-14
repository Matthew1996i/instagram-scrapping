"""Deploy a staged source release without replacing production data or secrets."""
import datetime
import json
import os
import pathlib
import shutil
import subprocess
import sys
os.umask(0o077)

ROOT = pathlib.Path('/opt/instagram-api')
STAGE = pathlib.Path(sys.argv[2]).resolve()
assert STAGE.parent == pathlib.Path('/opt/instagram-releases')
BACKUP = ROOT / 'backups' / STAGE.name
FILES = ['compose.vps.yaml', 'compose.tor.yaml', 'compose.tor-production.yaml', 'compose.auth.yaml']


def run(args, cwd=ROOT, **kwargs):
    environment = {**os.environ, 'DEPLOY_ROOT': str(cwd)}
    return subprocess.run(args, cwd=cwd, env=environment, check=True, **kwargs)


def compose(cwd):
    return ['docker', 'compose', '-p', 'instagram-production', '--env-file', str(ROOT / '.env')] + [
        part for name in FILES for part in ['-f', str(cwd / name)]]


def counts():
    script = """const d=db.getSiblingDB('instagram'); print(JSON.stringify(
      Object.fromEntries(['profiles','posts','comments','profile_metric_history','registered_profiles']
        .map(n=>[n,d.getCollection(n).countDocuments({})]))));"""
    command = 'mongosh --quiet --username "$MONGO_INITDB_ROOT_USERNAME" --password "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin --eval "$1"'
    result = run(['docker', 'exec', 'instagram-production-mongo-1', 'sh', '-c', command, 'sh', script], capture_output=True, text=True)
    return json.loads(result.stdout.strip().splitlines()[-1])


def prepare():
    BACKUP.mkdir(parents=True, mode=0o700, exist_ok=False)
    os.chmod(BACKUP, 0o700)
    run(['tar', '-czf', str(BACKUP / 'source-before.tgz'),
         '--exclude=./backups', '--exclude=./data', '--exclude=./.env', '--exclude=./.git',
         '--exclude=*/node_modules', '--exclude=*/.next*', '-C', str(ROOT), '.'])
    shutil.copy2(ROOT / '.env', BACKUP / 'production.env')
    images = {}
    for service in ['instagram-iam', 'instagram-api', 'metrics-web', 'instagram-scraper', 'tor-gateway']:
        existing = subprocess.run(['docker', 'inspect', f'instagram-production-{service}-1', '--format', '{{.Image}}'], capture_output=True, text=True)
        if existing.returncode and service == 'instagram-iam':
            continue  # First account-service deployment.
        existing.check_returncode()
        image = existing.stdout.strip()
        tag = f'instagram-rollback-{service}:{STAGE.name}'
        run(['docker', 'tag', image, tag])
        images[service] = tag
    (BACKUP / 'images.json').write_text(json.dumps(images))
    (STAGE / '.env').symlink_to(ROOT / '.env')
    (STAGE / 'data').symlink_to(ROOT / 'data')
    run(compose(STAGE) + ['config', '--quiet'], cwd=STAGE)
    print(json.dumps({'backup': str(BACKUP), 'baseline': counts()}), flush=True)


def build():
    with (BACKUP / 'build.log').open('w') as log:
        for service in ['instagram-iam', 'instagram-api', 'metrics-web', 'instagram-scraper', 'tor-gateway']:
            print('Building ' + service, flush=True)
            run(compose(STAGE) + ['build', service], cwd=STAGE, stdout=log, stderr=subprocess.STDOUT)
        run(compose(STAGE) + ['pull', 'kafka'], cwd=STAGE, stdout=log, stderr=subprocess.STDOUT)
    print('Images prepared; running production has not been stopped.', flush=True)


def activate():
    old = compose(ROOT)
    run(old + ['stop', 'metrics-web', 'instagram-api', 'instagram-scraper'])
    # Keep a consistent database/session snapshot after the legacy collector stops.
    with (BACKUP / 'mongodb.archive.gz').open('wb') as dump:
        command = 'exec mongodump --username "$MONGO_INITDB_ROOT_USERNAME" --password "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin --archive --gzip'
        run(['docker', 'exec', 'instagram-production-mongo-1', 'sh', '-c', command], stdout=dump, stderr=subprocess.DEVNULL)
    run(['tar', '-czf', str(BACKUP / 'sessions-before.tgz'), '-C', str(ROOT), 'data'])
    before = counts()
    (BACKUP / 'counts-before.json').write_text(json.dumps(before))
    for name in ['iam', 'api', 'scraper', 'web', 'tor-gateway', 'observability', 'deploy', 'docs', 'scripts']:
        destination = ROOT / name
        if destination.exists():
            shutil.move(str(destination), str(BACKUP / ('directory-' + name)))
        shutil.copytree(STAGE / name, destination)
    for name in FILES + ['README.md']:
        if (ROOT / name).exists():
            shutil.copy2(ROOT / name, BACKUP / name)
        shutil.copy2(STAGE / name, ROOT / name)
    logs = ROOT / 'data' / 'logs'
    logs.mkdir(exist_ok=True)
    os.chown(logs, 1000, 1000)
    os.chmod(logs, 0o2775)
    # Separate service directories avoid cross-UID rotation conflicts.
    for service, uid in [('api', 1000), ('scraper', 1001)]:
        path = ROOT / service / 'data' / 'logs'
        path.mkdir(parents=True, exist_ok=True)
        os.chown(path, uid, uid)
    config = pathlib.Path('/etc/dokploy/traefik/dynamic/instametrics.yml')
    shutil.copy2(config, BACKUP / 'traefik-before.json')
    routing = json.loads(config.read_text())
    routing['http']['routers']['instametrics-assets'] = {
        'rule': 'Host(`instametrics.stellavia.com.br`) && (Path(`/images`) || PathRegexp(`^/profiles/[A-Za-z0-9._]+/avatar$`))',
        'entryPoints': ['websecure'], 'middlewares': ['instametrics-auth'],
        'service': 'instametrics-assets', 'priority': 100,
        'tls': {'certResolver': 'letsencrypt'}}
    routing['http']['services']['instametrics-assets'] = {'loadBalancer': {'servers': [{'url': 'http://instagram-api:3000'}]}}
    temporary = config.with_suffix('.tmp')
    temporary.write_text(json.dumps(routing, indent=2))
    temporary.replace(config)
    finish()


def finish():
    # Alloy's bind mount must not create this directory as root before Tor starts.
    tor_logs = ROOT / 'data' / 'tor' / 'logs'
    tor_logs.mkdir(parents=True, exist_ok=True)
    os.chown(tor_logs, 1001, 1001)
    before = json.loads((BACKUP / 'counts-before.json').read_text())
    current = compose(ROOT)
    run(current + ['config', '--quiet'])
    run(current + ['up', '-d', '--no-build', '--wait', '--wait-timeout', '180',
                   'kafka', 'instagram-iam', 'instagram-api', 'metrics-web', 'tor-gateway', 'instagram-alloy'])
    after = counts()
    assert all(after[name] >= value for name, value in before.items()), (before, after)
    (ROOT / 'release.txt').write_text(STAGE.name + '\n')
    (BACKUP / 'counts-after.json').write_text(json.dumps(after))
    print(json.dumps({'deployed': STAGE.name, 'before': before, 'after': after}), flush=True)
    print('Collector remains stopped until account association and data checks complete. Run resume afterward.', flush=True)


def resume():
    marker = BACKUP / 'account-association-verified.json'
    assert marker.is_file(), 'Verify the account association before resuming collection.'
    run(compose(ROOT) + ['up', '-d', '--no-build', '--no-deps', 'instagram-scraper'])
    print('Collector resumed with the existing sessions and checkpoints.', flush=True)


{'prepare': prepare, 'build': build, 'activate': activate, 'finish': finish, 'resume': resume}[sys.argv[1]]()

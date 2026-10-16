const { mkdirSync, existsSync, chmodSync } = require('node:fs');
const { spawnSync } = require('node:child_process');
const { resolve } = require('node:path');
const directory = resolve(__dirname, '../data/local-https');
mkdirSync(directory, { recursive: true, mode: 0o700 });
const key = resolve(directory, 'localhost.key'), certificate = resolve(directory, 'localhost.pem');
if (existsSync(key) !== existsSync(certificate)) throw new Error('Incomplete local TLS configuration');
if (!existsSync(key)) {
  const result = spawnSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-sha256', '-nodes',
    '-keyout', key, '-out', certificate, '-days', '30', '-subj', '/CN=localhost',
    '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1,IP:::1',
    '-addext', 'extendedKeyUsage=serverAuth'], { stdio: 'ignore' });
  if (result.status !== 0) throw new Error('Unable to create local TLS certificate');
  chmodSync(key, 0o600); chmodSync(certificate, 0o600);
}
console.log('Local HTTPS certificate ready. Browser trust requires a manual decision; no trust store was changed.');

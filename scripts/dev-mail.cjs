const { spawn } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { parse } = require('../api/node_modules/dotenv');

const root = resolve(__dirname, '..');
const config = { ...parse(readFileSync(resolve(root, '.env'))), ...process.env };
const port = Number(config.SMTP_PORT || 12525);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid SMTP_PORT');
if (!config.SMTP_SSH_HOST || !config.SMTP_SSH_KEY) throw new Error('Set SMTP_SSH_HOST and SMTP_SSH_KEY in the local .env');
if (config.SMTP_HOST !== '127.0.0.1') throw new Error('The development mail tunnel must use SMTP_HOST=127.0.0.1');
const child = spawn('ssh', ['-N', '-o', 'BatchMode=yes', '-o', 'IdentitiesOnly=yes', '-o', 'ExitOnForwardFailure=yes',
  '-o', 'ServerAliveInterval=30', '-o', 'ServerAliveCountMax=3', '-i', config.SMTP_SSH_KEY,
  '-L', `127.0.0.1:${port}:127.0.0.1:2525`, config.SMTP_SSH_HOST], { stdio: 'inherit' });
console.log(`Lince development SMTP tunnel: 127.0.0.1:${port}. Keep this process running while testing local emails.`);
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
child.on('error', error => { console.error(error.message); process.exitCode = 1; });
child.on('exit', code => { process.exitCode = code ?? 1; });

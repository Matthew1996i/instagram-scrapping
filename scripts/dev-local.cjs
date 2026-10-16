const { spawn } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { parse } = require('../api/node_modules/dotenv');

const root = resolve(__dirname, '..');
const mode = process.argv[2];
if (!['api', 'web', 'scraper', 'iam', 'official'].includes(mode)) throw new Error('Usage: node scripts/dev-local.cjs api|web|scraper|iam|official');
const config = parse(readFileSync(resolve(root, '.env')));
const env = { ...process.env, ...config };
if (mode !== 'web') env.KAFKA_BROKERS = process.env.KAFKA_BROKERS || '127.0.0.1:9094';
if (mode !== 'web') {
  // Allow a visible local collector without changing the saved production settings.
  if (process.env.HEADLESS !== undefined) env.HEADLESS = process.env.HEADLESS;
  for (const key of ['TOR_ENABLED', 'TOR_MODE', 'TOR_LOGIN_INDEX', 'TOR_PROXY_URL', 'TOR_CONTROL_URL', 'TOR_TOKEN_FILE', 'COLLECTION_ENABLED']) {
    if (process.env[key] !== undefined) env[key] = process.env[key];
  }
  if (!config.MONGO_PASSWORD) throw new Error('Set MONGO_PASSWORD in .env');
  env.MONGODB_URI = `mongodb://instagram:${encodeURIComponent(config.MONGO_PASSWORD)}@127.0.0.1:27017/instagram?authSource=admin`;
  env.MONGODB_DATABASE = 'instagram';
  env.IAM_SERVICE_KEY = env.IAM_SERVICE_KEY || env.API_KEY;
  if (mode === 'official') {
    env.OFFICIAL_MONGODB_URI = `mongodb://instagram:${encodeURIComponent(config.MONGO_PASSWORD)}@127.0.0.1:27017/instagram_official?authSource=admin`;
    env.OFFICIAL_CAPTURE_DATABASE = 'instagram';
    env.OFFICIAL_HOST = '127.0.0.1'; env.OFFICIAL_PORT = '3006'; env.IAM_URL = 'http://127.0.0.1:3005';
  }
  if (mode === 'iam') {
    env.IAM_MONGODB_URI = `mongodb://instagram:${encodeURIComponent(config.MONGO_PASSWORD)}@127.0.0.1:27017/instagram_iam?authSource=admin`;
    env.IAM_MONGODB_DATABASE = 'instagram_iam';
    env.IAM_HOST = '127.0.0.1';
    env.IAM_PORT = '3005';
    if (env.SMTP_TLS_CA_FILE) env.SMTP_TLS_CA_FILE = resolve(root, env.SMTP_TLS_CA_FILE);
  }
  env.REDIS_HOST = '127.0.0.1';
  env.REDIS_PORT = '6379';
  env.PORT = process.env.INSTAGRAM_LOCAL_API_PORT || '3000';
  env.CAPTCHA_AUDIO_URL = 'http://127.0.0.1:8080';
  if (mode === 'scraper') {
    env.OTEL_SERVICE_NAME = 'instagram-scraper';
    env.LOG_DIR = resolve(root, 'scraper/data/logs');
    const localPath = (value, fallback) => resolve(root,
      value && !value.startsWith('/app/') ? value : fallback);
    env.SESSION_FILE = localPath(config.SESSION_FILE, 'data/instagram-auth.json');
    env.DATA_FILE = localPath(config.DATA_FILE, 'data/collections.json');
    env.CAPTURE_SPOOL_DIR = localPath(config.CAPTURE_SPOOL_DIR, 'data/capture-spool');
    env.AUTOMATION_PROFILE_DIR = localPath(config.AUTOMATION_PROFILE_DIR, 'data/automation-profile');
    env.TOR_TOKEN_FILE = localPath(env.TOR_TOKEN_FILE, 'data/tor/gateway.token');
    for (const key of ['TOR_PROXY_URL', 'TOR_CONTROL_URL']) {
      if (!env[key]) continue;
      const url = new URL(env[key]);
      if (url.hostname === 'tor-gateway') url.hostname = '127.0.0.1';
      env[key] = url.toString();
    }
  }
  if (mode === 'api') {
    env.OTEL_SERVICE_NAME = 'instagram-api';
    env.LOG_DIR = resolve(root, 'api/data/logs');
    // Local development must never retain the production read or registration URI.
    env.API_MONGODB_URI = env.MONGODB_URI;
    env.REGISTRATION_MONGODB_URI = env.MONGODB_URI;
    env.IAM_URL = 'http://127.0.0.1:3005';
  }
} else {
  env.INSTAGRAM_API_URL = `http://127.0.0.1:${process.env.INSTAGRAM_LOCAL_API_PORT || '3000'}`;
  env.IAM_URL = 'http://127.0.0.1:3005';
  env.NEXT_PUBLIC_INSTAGRAM_API_URL = env.INSTAGRAM_API_URL;
  // The UI receives only its API configuration, never database, broker or scraper credentials.
  for (const key of Object.keys(env)) {
    if (/^(?:MONGO|REGISTRATION_MONGO|API_MONGO|REDIS|KAFKA|EMAIL|SMTP_|SENHA|TOR_|SESSION_|CAPTURE_|JEV_KEY_ENCRYPTION_SECRET|TYPESAFE_API_KEY|META_|OFFICIAL_)/.test(key)) delete env[key];
  }
}
if (mode !== 'official') for (const key of Object.keys(env)) if (/^(?:META_|OFFICIAL_TOKEN_|OFFICIAL_MONGODB|OFFICIAL_CAPTURE_)/.test(key)) delete env[key];
const commandArguments = ['run', mode === 'web' ? 'dev:turbopack' : 'dev'];
if (mode === 'web' && env.LINCE_LOCAL_HTTPS === 'true') commandArguments.push('--', '--experimental-https',
  '--experimental-https-key', resolve(root, 'data/local-https/localhost.key'),
  '--experimental-https-cert', resolve(root, 'data/local-https/localhost.pem'), '--hostname', 'localhost');
const child = spawn('npm',
  commandArguments, { cwd: resolve(root, mode === 'official' ? 'instagram-official' : mode),
  env, stdio: 'inherit' });
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
child.on('exit', code => { process.exitCode = code ?? 1; });

const { spawn } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { parse } = require('../api/node_modules/dotenv');

const root = resolve(__dirname, '..');
const mode = process.argv[2];
if (!['api', 'web', 'scraper'].includes(mode)) throw new Error('Usage: node scripts/dev-local.cjs api|web|scraper');
const config = parse(readFileSync(resolve(root, '.env')));
const env = { ...process.env, ...config };
if (mode !== 'web') {
  // Allow a visible local collector without changing the saved production settings.
  if (process.env.HEADLESS !== undefined) env.HEADLESS = process.env.HEADLESS;
  for (const key of ['TOR_ENABLED', 'TOR_MODE', 'TOR_LOGIN_INDEX', 'TOR_PROXY_URL', 'TOR_CONTROL_URL', 'TOR_TOKEN_FILE', 'COLLECTION_ENABLED']) {
    if (process.env[key] !== undefined) env[key] = process.env[key];
  }
  if (!config.MONGO_PASSWORD) throw new Error('Set MONGO_PASSWORD in .env');
  env.MONGODB_URI = `mongodb://instagram:${encodeURIComponent(config.MONGO_PASSWORD)}@127.0.0.1:27017/instagram?authSource=admin`;
  env.MONGODB_DATABASE = 'instagram';
  env.REDIS_HOST = '127.0.0.1';
  env.REDIS_PORT = '6379';
  env.PORT = process.env.INSTAGRAM_LOCAL_API_PORT || '3000';
  env.CAPTCHA_AUDIO_URL = 'http://127.0.0.1:8080';
} else {
  env.INSTAGRAM_API_URL = `http://127.0.0.1:${process.env.INSTAGRAM_LOCAL_API_PORT || '3000'}`;
}
const child = spawn('npm',
  ['run', mode === 'web' ? 'dev:turbopack' : 'dev'], { cwd: resolve(root, mode),
  env, stdio: 'inherit' });
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
child.on('exit', code => { process.exitCode = code ?? 1; });

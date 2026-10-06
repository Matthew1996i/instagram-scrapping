const { spawn, spawnSync } = require('node:child_process');
const { resolve } = require('node:path');

const root = resolve(__dirname, '..');
const compiler = require.resolve('typescript/bin/tsc');
const build = spawnSync(process.execPath, [compiler, '-p', 'tsconfig.build.json'],
  { cwd: root, env: process.env, stdio: 'inherit' });
if (build.status !== 0) process.exit(build.status || 1);

const server = spawn(process.execPath, ['--watch', '--watch-preserve-output', 'dist/scraper.js'],
  { cwd: root, env: process.env, stdio: 'inherit' });
const watcher = spawn(process.execPath, [compiler, '-w', '-p', 'tsconfig.build.json', '--preserveWatchOutput'],
  { cwd: root, env: process.env, stdio: 'inherit' });
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => {
  server.kill(signal);
  watcher.kill(signal);
});
server.on('exit', code => {
  watcher.kill();
  process.exitCode = code ?? 1;
});

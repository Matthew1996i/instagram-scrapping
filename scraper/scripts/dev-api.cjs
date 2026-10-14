const { spawn } = require('node:child_process');
const { resolve } = require('node:path');

const root = resolve(__dirname, '..');
const compiler = require.resolve('typescript/bin/tsc');
let server;
let stopping = false;
let output = '';
const watcher = spawn(process.execPath, [compiler, '-w', '-p', 'tsconfig.build.json', '--preserveWatchOutput'],
  { cwd: root, env: process.env, stdio: ['inherit', 'pipe', 'inherit'] });
// Starting Node before the watcher's initial emit used to immediately restart an active browser.
watcher.stdout.on('data', chunk => {
  process.stdout.write(chunk);
  output = (output + chunk.toString()).slice(-8192);
  if (server || stopping || !output.includes('Found 0 errors. Watching for file changes.')) return;
  server = spawn(process.execPath, ['--watch', '--watch-preserve-output', 'dist/scraper.js'],
    { cwd: root, env: process.env, stdio: 'inherit' });
  server.on('exit', code => {
    watcher.kill();
    process.exitCode = code ?? 1;
  });
});
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => {
  stopping = true;
  server?.kill(signal);
  watcher.kill(signal);
});
watcher.on('exit', code => {
  if (!stopping && !server) process.exitCode = code ?? 1;
});

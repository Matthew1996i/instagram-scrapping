import 'dotenv/config';
import { execFileSync } from 'node:child_process';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { parseInstagramDevtoolsCookies } from '../src/session-import';

async function main(): Promise<void> {
  if (process.platform !== 'darwin') throw new Error('Clipboard import currently supports macOS only');
  const table = execFileSync('pbpaste', { encoding: 'utf8', maxBuffer: 1024 * 1024 });
  const cookies = parseInstagramDevtoolsCookies(table);
  const file = resolve(process.env.SESSION_FILE || './data/instagram-auth.json');
  await mkdir(dirname(file), { recursive: true });
  const temporary = `${file}.tmp`;
  await writeFile(temporary, JSON.stringify({ cookies, origins: [] }), { mode: 0o600 });
  await rename(temporary, file);
  console.log(`Imported ${cookies.length} Instagram cookies into ${file}`);
}

void main().catch((error) => { console.error(error instanceof Error ? error.message : 'Import failed'); process.exitCode = 1; });

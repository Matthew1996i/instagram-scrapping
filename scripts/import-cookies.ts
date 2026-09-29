import 'dotenv/config';
import { createInterface } from 'node:readline';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

async function main(): Promise<void> {
  const input = createInterface({ input: process.stdin, terminal: false });
  const line = await new Promise<string>((done, reject) => {
    input.once('line', done);
    input.once('close', () => reject(new Error('No Cookie header received')));
  });
  input.close();
  const header = line.replace(/^cookie\s*:\s*/i, '').trim();
  const cookies = header.split(';').map((part) => {
    const separator = part.indexOf('=');
    if (separator < 1) return null;
    const name = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();
    if (!/^[A-Za-z0-9_.-]+$/.test(name) || !value) return null;
    return {
      name,
      value,
      domain: '.instagram.com',
      path: '/',
      expires: -1,
      httpOnly: ['sessionid', 'csrftoken', 'ds_user_id', 'rur'].includes(name),
      secure: true,
      sameSite: 'Lax' as const,
    };
  }).filter((cookie): cookie is NonNullable<typeof cookie> => cookie !== null);
  if (!cookies.some((cookie) => cookie.name === 'sessionid')) {
    throw new Error('Cookie header does not contain sessionid');
  }
  const state = { cookies, origins: [] };
  const file = resolve(process.env.SESSION_FILE || './data/instagram-auth.json');
  await mkdir(dirname(file), { recursive: true });
  const temporary = `${file}.tmp`;
  await writeFile(temporary, JSON.stringify(state), { mode: 0o600 });
  await rename(temporary, file);
  console.log(`Imported ${cookies.length} Instagram cookies into ${file}`);
}

void main().catch((error) => { console.error(error instanceof Error ? error.message : 'Import failed'); process.exitCode = 1; });

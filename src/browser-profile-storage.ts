import { cp, lstat, mkdir, rename, rm } from 'node:fs/promises';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { AuthFailure } from './auth-errors';

async function exists(path: string): Promise<boolean> {
  try { await lstat(path); return true; }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false; throw error; }
}

// Copy only a closed legacy profile. Keep the original as a rollback backup.
// Copy + atomic rename also works when the destination is a Docker volume.
export async function migrateBrowserProfile(target: string, legacy?: string): Promise<void> {
  if (!legacy || target === legacy || await exists(target) || !(await exists(legacy))) return;
  if (await exists(`${legacy}/SingletonLock`)) throw new AuthFailure('browser_profile_in_use');
  await mkdir(dirname(target), { recursive: true, mode: 0o700 });
  const temporary = `${target}.migrating-${randomUUID()}`;
  try {
    await cp(legacy, temporary, { recursive: true, verbatimSymlinks: true });
    await rename(temporary, target);
  } finally { await rm(temporary, { recursive: true, force: true }); }
}

'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { removeProfile, saveProfile } from '@/services/profiles/profiles.service';
import { clearJevKey, getJevSettings, saveJevKey } from '@/services/settings/settings.service';

export async function register(form: FormData) {
  const username = String(form.get('username') || '').trim().replace(/^@/, '').toLowerCase();
  if (!/^[a-z0-9._]{1,30}$/.test(username)) throw new Error('Informe um @ válido');
  await saveProfile({ username, enabled: true });
  revalidatePath('/');
  return { username };
}

export async function updateProfile(form: FormData) {
  const username = String(form.get('username') || '');
  if (!/^[a-z0-9._]{1,30}$/.test(username))
    throw new Error('Configuração inválida');
  await saveProfile({ username, enabled: form.get('enabled') === 'on' });
  revalidatePath(`/profiles/${username}`);
}

export async function deleteProfile(form: FormData) {
  const username = String(form.get('username') || '');
  await deleteProfileFromCard(username);
  redirect('/');
}

export async function deleteProfileFromCard(username: string) {
  if (!/^[a-z0-9._]{1,30}$/.test(username)) throw new Error('Perfil inválido');
  await removeProfile(username);
  revalidatePath('/');
}

export async function configureJev(form: FormData) {
  const key = String(form.get('key') || '').trim();
  if (key.length < 12 || key.length > 512 || /\s/.test(key)) throw new Error('Chave JEV inválida');
  await saveJevKey(key);
  revalidatePath('/settings');
  redirect('/settings');
}

export async function removeJev() {
  await clearJevKey();
  revalidatePath('/settings');
  redirect('/settings');
}

export async function readJevSettings() { return getJevSettings(); }

export async function saveJevFromDrawer(key: string) {
  const value = key.trim();
  if (value.length < 12 || value.length > 512 || /\s/.test(value)) throw new Error('Chave JEV inválida');
  const settings = await saveJevKey(value);
  revalidatePath('/settings');
  return settings;
}

export async function deleteJevFromDrawer() {
  const settings = await clearJevKey();
  revalidatePath('/settings');
  return settings;
}

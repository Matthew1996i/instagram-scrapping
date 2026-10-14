import { AsyncLocalStorage } from 'node:async_hooks';
import { NotFoundException } from '@nestjs/common';
const profileWork = new AsyncLocalStorage<{ username: string; generation: number; registration?: string }>();
const generations = new Map<string, number>();
const removed = new Set<string>();
type ActiveProfile = { enabled: boolean; registration?: string };
let enabled: ((username: string) => Promise<ActiveProfile>) | undefined;
export function configureProfileWork(check: (username: string) => Promise<ActiveProfile>) { enabled = check; }
export function profileAdded(username: string) { removed.delete(username); }
export function profileRemoved(username: string) { removed.add(username); generations.set(username, (generations.get(username) ?? 0) + 1); }
export async function runProfileWork<T>(username: string, run: () => Promise<T>) {
  const status = await enabled?.(username);
  if (status && !status.enabled) throw new NotFoundException({ reason: 'profile_removed' });
  return profileWork.run({ username, generation: generations.get(username) ?? 0,
    registration: status?.registration }, run);
}
export async function assertProfileActive() {
  const scope = profileWork.getStore();
  const status = scope && await enabled?.(scope.username);
  if (scope && (scope.generation !== (generations.get(scope.username) ?? 0) || removed.has(scope.username) ||
    status && (!status.enabled || status.registration !== scope.registration)))
    throw new NotFoundException({ reason: 'profile_removed' });
}

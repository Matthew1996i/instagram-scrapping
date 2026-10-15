'use client';
import { App } from 'antd';
import { useRouter } from 'next/navigation';
import { z } from 'zod';
import { mutateWorkspace } from '@/services/workspaces/workspaces.actions';
import type { Management } from '@/services/workspaces/workspaces.types';
import { RoleManager } from './role-manager';
import { GroupManager } from './group-manager';
import { MemberManager } from './member-manager';
import { useAppMutation, useAppQuery } from '@/core/query/use-app-query';
import { readWorkspaceManagement } from '@/services/workspaces/workspaces.actions';
import { readProfiles } from '@/services/profiles/profiles.actions';
const name = z.string().trim().min(1, 'Informe o nome.').max(100);
const scopes = z.array(z.string().regex(/^[a-z0-9._]{1,30}$/)).nullable();
const schemas = { roles: z.object({ name, permissions: z.array(z.string()) }),
  groups: z.object({ name, roleIds: z.array(z.string().uuid()), profiles: scopes, userIds: z.array(z.string().uuid()).optional() }),
  invitations: z.object({ email: z.email('Informe um e-mail válido.').trim().toLowerCase(), groupIds: z.array(z.string().uuid()) }),
  members: z.object({ groupIds: z.array(z.string().uuid()) }) };
export function WorkspaceManager({ data: initialData, names: initialNames, section }: { data: Management; names: string[]; section: 'roles' | 'groups' | 'members' }) {
  const { message } = App.useApp(); const router = useRouter();
  const query = useAppQuery('workspaces', ['management', section], () => readWorkspaceManagement(section), { initialData });
  const data = query.data ?? initialData;
  const profilesQuery = useAppQuery('profiles', ['list'], readProfiles, { enabled: section === 'groups' });
  const names = profilesQuery.data?.map(profile => profile.username) ?? initialNames;
  const mutation = useAppMutation('workspaces', (value: { resource: string; method: string; id?: string; input: unknown }) => mutateWorkspace(value.resource, value.method, value.id, value.input), ['workspaces', 'profiles', 'brand']);
  const busy = mutation.isPending;
  async function save(resource: string, method: string, id: string | undefined, input: unknown) {
    if (method !== 'DELETE') { const parsed = schemas[resource as keyof typeof schemas].safeParse(input);
      if (!parsed.success) { message.error(parsed.error.issues[0].message); return false; } input = parsed.data; }
    try { const result = await mutation.mutateAsync({ resource, method, id, input });
      if ('error' in result) { message.error(result.error); return false; }
      message.success(result.message); router.refresh(); return true;
    } catch (error) { message.error(error instanceof Error ? error.message : 'Não foi possível concluir a operação.'); return false; }
  }
  const props = { data, names, save, busy };
  return <section className="shell profilesShell workspace-settings">
    {section === 'roles' ? <RoleManager {...props} /> : section === 'groups' ? <GroupManager {...props} /> : <MemberManager {...props} />}</section>;
}

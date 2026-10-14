'use client';
import { useState } from 'react';
import { App } from 'antd';
import { useRouter } from 'next/navigation';
import { z } from 'zod';
import { mutateWorkspace } from '@/services/workspaces/workspaces.actions';
import type { Management } from '@/services/workspaces/workspaces.types';
import { RoleManager } from './role-manager';
import { GroupManager } from './group-manager';
import { MemberManager } from './member-manager';
const name = z.string().trim().min(1, 'Informe o nome.').max(100);
const scopes = z.array(z.string().regex(/^[a-z0-9._]{1,30}$/)).nullable();
const schemas = { roles: z.object({ name, permissions: z.array(z.string()) }),
  groups: z.object({ name, roleIds: z.array(z.string().uuid()), profiles: scopes }),
  invitations: z.object({ email: z.email('Informe um e-mail válido.').trim().toLowerCase(), groupIds: z.array(z.string().uuid()), profiles: scopes }),
  members: z.object({ groupIds: z.array(z.string().uuid()), profiles: scopes }) };
export function WorkspaceManager({ data, names, section }: { data: Management; names: string[]; section: 'roles' | 'groups' | 'members' }) {
  const { message } = App.useApp(); const router = useRouter(); const [busy, setBusy] = useState(false);
  async function save(resource: string, method: string, id: string | undefined, input: unknown) {
    if (method !== 'DELETE') { const parsed = schemas[resource as keyof typeof schemas].safeParse(input);
      if (!parsed.success) { message.error(parsed.error.issues[0].message); return false; } input = parsed.data; }
    setBusy(true);
    try { const result = await mutateWorkspace(resource, method, id, input);
      if ('error' in result) { message.error(result.error); return false; }
      message.success(result.message); router.refresh(); return true;
    } catch { message.error('Não foi possível concluir a operação.'); return false; } finally { setBusy(false); }
  }
  const props = { data, names, save, busy };
  return <section className="shell profilesShell workspace-settings">
    {section === 'roles' ? <RoleManager {...props} /> : section === 'groups' ? <GroupManager {...props} /> : <MemberManager {...props} />}</section>;
}

'use client';
import { App } from 'antd';
import { usePermission } from '@/components/layout/workspace-provider';
import { useOperationError } from '@/components/layout/use-operation-error';

import { useAppMutation } from '@/core/query/use-app-query';
import { useRouter } from 'next/navigation';
import { deleteProfileFromCard } from '@/app/actions';
import { Button } from '@/components/ui/button';
import { TableAction } from '@/components/table/table-action';
import { Trash2 } from 'lucide-react';

export function DeleteProfileButton({ username, iconOnly = false }: { username: string; iconOnly?: boolean }) {
  const { message } = App.useApp();
  const allowed = usePermission('profiles:delete', username);
  const router = useRouter();
  const mutation = useAppMutation('profiles', deleteProfileFromCard, ['profiles', 'brand', 'posts']);
  const pending = mutation.isPending;
  useOperationError(mutation.error?.message);
  const remove = async () => {
    try { await mutation.mutateAsync(username); message.success('Perfil excluído.'); router.refresh(); }
    catch { /* The mutation error is displayed by useOperationError. */ }
  };
  if (!allowed) return null;
  if (iconOnly) return <TableAction label="Excluir perfil" aria-label={`Excluir perfil @${username}`} icon={<Trash2 size={15} />} danger disabled={pending} loading={pending} onClick={remove} />;
  return <div className={`profile-delete-action relative z-20 ${iconOnly ? 'profile-delete-icon' : 'w-full'}`}>
    <Button type="button" variant="ghost" disabled={pending} onClick={remove}
      aria-label={`Excluir perfil @${username}`}
      title={`Excluir perfil @${username}`}
      className="w-full">
      {pending ? 'Excluindo…' : 'Excluir'}
    </Button>
    
  </div>;
}

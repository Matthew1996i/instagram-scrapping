'use client';
import { App } from 'antd';
import { usePermission } from '@/components/layout/workspace-provider';
import { useOperationError } from '@/components/layout/use-operation-error';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { deleteProfileFromCard } from '@/app/actions';
import { Button } from '@/components/ui/button';
import { TableAction } from '@/components/table/table-action';
import { Trash2 } from 'lucide-react';

export function DeleteProfileButton({ username, iconOnly = false }: { username: string; iconOnly?: boolean }) {
  const { message } = App.useApp();
  const allowed = usePermission('profiles:delete', username);
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState('');
  useOperationError(error);
  function remove() {
    setError('');
    startTransition(async () => {
      try {
        await deleteProfileFromCard(username); message.success("Perfil excluído.");
        router.refresh();
      } catch {
        setError('Não foi possível excluir. Tente novamente.');
      }
    });
  }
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
